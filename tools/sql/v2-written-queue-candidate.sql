-- Candidate only: no live worker registration, privileges or provider calls.
-- Store only attempt references, pinned revisions and lease metadata.
create table v2_written_grade_jobs (
  attempt_id uuid primary key references v2_assessment_attempts(id) on delete cascade,
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  model_revision text not null check (char_length(model_revision) between 1 and 128),
  state text not null default 'queued' check (state in ('queued', 'leased', 'review', 'exhausted')),
  claim_count integer not null default 0 check (claim_count between 0 and 3),
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((state = 'leased' and lease_token is not null and lease_until is not null)
    or (state <> 'leased' and lease_token is null and lease_until is null))
);
revoke all on v2_written_grade_jobs from public;

create function v2_enqueue_written_job(target_attempt uuid, model_revision_value text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target record;
  existing v2_written_grade_jobs%rowtype;
begin
  if target_attempt is null or model_revision_value is null
    or model_revision_value !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$' then
    raise exception 'Invalid written job' using errcode = '22023';
  end if;
  select a.id, a.assessment_version_id, s.user_id, i.response_type, e.evaluator_version
    into target from v2_assessment_attempts a
    join v2_assessment_sessions s on s.id = a.session_id
    join v2_assessment_items i on i.id = a.item_id
    join v2_assessment_item_evaluators e on e.item_id = i.id
    where a.id = target_attempt for update of a;
  if not found or target.response_type <> 'written'
    or not v2_has_pilot_access(target.user_id, target.assessment_version_id) then
    raise exception 'Written job unavailable' using errcode = '42501';
  end if;
  select * into existing from v2_written_grade_jobs where attempt_id = target_attempt;
  if found then
    if existing.model_revision <> model_revision_value
      or existing.evaluator_version <> target.evaluator_version then
      raise exception 'Written job conflict' using errcode = '23505';
    end if;
    return target_attempt;
  end if;
  if exists (select 1 from v2_assessment_settlements where attempt_id = target_attempt)
    or exists (select 1 from v2_written_grade_candidates where attempt_id = target_attempt) then
    raise exception 'Written job already evaluated' using errcode = '55000';
  end if;
  -- Manual-only staging UAT never leases or sends learner data to a provider.
  insert into v2_written_grade_jobs(attempt_id, evaluator_version, model_revision, state)
    values (target_attempt, target.evaluator_version, model_revision_value,
      case when model_revision_value = 'manual-review-only' then 'exhausted' else 'queued' end);
  return target_attempt;
end;
$$;

-- Claim returns identifiers only, not learner answers, prompts or rubric material.
create function v2_claim_written_job(lease_seconds integer)
returns table(attempt_id uuid, evaluator_version text, model_revision text, lease_token uuid)
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target uuid;
begin
  if lease_seconds is null or lease_seconds not between 10 and 300 then
    raise exception 'Invalid lease duration' using errcode = '22023';
  end if;
  -- An expired final lease cannot be retried indefinitely.
  update v2_written_grade_jobs q set state = 'exhausted', lease_token = null, lease_until = null
    where q.state = 'leased' and q.lease_until <= clock_timestamp() and q.claim_count >= 3;
  select q.attempt_id into target from v2_written_grade_jobs q
    join v2_assessment_attempts a on a.id = q.attempt_id
    join v2_assessment_sessions s on s.id = a.session_id
    where (q.state = 'queued' or (q.state = 'leased' and q.lease_until <= clock_timestamp()))
      and q.claim_count < 3 and v2_has_pilot_access(s.user_id, a.assessment_version_id)
      and not exists (select 1 from v2_assessment_settlements z where z.attempt_id = q.attempt_id)
      and not exists (select 1 from v2_written_grade_candidates c where c.attempt_id = q.attempt_id)
    order by q.created_at, q.attempt_id limit 1 for update of q skip locked;
  if not found then return; end if;
  return query update v2_written_grade_jobs q
    set state = 'leased', claim_count = q.claim_count + 1,
      lease_token = gen_random_uuid(), lease_until = clock_timestamp() + make_interval(secs => lease_seconds)
    where q.attempt_id = target
    returning q.attempt_id, q.evaluator_version, q.model_revision, q.lease_token;
end;
$$;

-- A stale or revoked lease cannot record evidence. Completion is advisory only.
create function v2_complete_written_job(target_attempt uuid, token uuid, scores integer[])
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  job v2_written_grade_jobs%rowtype;
  allowed boolean;
begin
  -- Lock attempt first, consistent with enqueue and candidate recording.
  select v2_has_pilot_access(s.user_id, a.assessment_version_id) into allowed
    from v2_assessment_attempts a join v2_assessment_sessions s on s.id = a.session_id
    where a.id = target_attempt for update of a;
  if allowed is distinct from true then
    raise exception 'Written job unavailable' using errcode = '42501';
  end if;
  select * into job from v2_written_grade_jobs where attempt_id = target_attempt for update;
  if not found or job.state <> 'leased' or token is null
    or job.lease_token <> token or job.lease_until <= clock_timestamp() then
    raise exception 'Written lease unavailable' using errcode = '42501';
  end if;
  perform v2_record_written_candidate(target_attempt, job.evaluator_version, job.model_revision, scores);
  update v2_written_grade_jobs set state = 'review', lease_token = null, lease_until = null
    where attempt_id = target_attempt;
  return target_attempt;
end;
$$;
revoke all on function v2_enqueue_written_job(uuid, text) from public;
revoke all on function v2_claim_written_job(integer) from public;
revoke all on function v2_complete_written_job(uuid, uuid, integer[]) from public;

-- Only the current lease holder may fail a job. No error body or learner text stored.
create function v2_fail_written_job(target_attempt uuid, token uuid, retryable boolean)
returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  job v2_written_grade_jobs%rowtype;
  allowed boolean;
  next_state text;
begin
  select v2_has_pilot_access(s.user_id, a.assessment_version_id) into allowed
    from v2_assessment_attempts a join v2_assessment_sessions s on s.id = a.session_id
    where a.id = target_attempt for update of a;
  if allowed is distinct from true then
    raise exception 'Written job unavailable' using errcode = '42501';
  end if;
  select * into job from v2_written_grade_jobs where attempt_id = target_attempt for update;
  if not found or job.state <> 'leased' or token is null or retryable is null
    or job.lease_token <> token or job.lease_until <= clock_timestamp() then
    raise exception 'Written lease unavailable' using errcode = '42501';
  end if;
  next_state := case when retryable and job.claim_count < 3 then 'queued' else 'exhausted' end;
  update v2_written_grade_jobs set state = next_state, lease_token = null, lease_until = null
    where attempt_id = target_attempt;
  return next_state;
end;
$$;
revoke all on function v2_fail_written_job(uuid, uuid, boolean) from public;

-- Restricted dispatch facade. Candidate only; no role assignments at migration.
-- Production ownership requires a dedicated non-login, non-superuser owner and
-- verified non-writable schemas. Worker gets EXECUTE only, never raw tables.
create function v2_worker_claim(lease_seconds integer)
returns table(attempt_id uuid, evaluator_version text, model_revision text, lease_token uuid)
language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  select * from public.v2_claim_written_job(lease_seconds);
$$;
create function v2_worker_complete(target_attempt uuid, token uuid, scores integer[])
returns uuid language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  select public.v2_complete_written_job(target_attempt, token, scores);
$$;
create function v2_worker_fail(target_attempt uuid, token uuid, retryable boolean)
returns text language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  select public.v2_fail_written_job(target_attempt, token, retryable);
$$;
revoke all on function v2_worker_claim(integer) from public;
revoke all on function v2_worker_complete(uuid, uuid, integer[]) from public;
revoke all on function v2_worker_fail(uuid, uuid, boolean) from public;
