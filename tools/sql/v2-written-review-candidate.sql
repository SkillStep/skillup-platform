-- Candidate only: explicit human review grant and append-only settlement evidence.
-- No grants are created by migration. No live endpoint or worker can call this.
-- Future deployment must authenticate reviewer identity and restrict DB roles.
create table v2_written_reviewer_grants (
  assessment_version_id uuid not null references v2_assessment_pilot_releases(assessment_version_id) on delete restrict,
  reviewer_id uuid not null references users(id) on delete restrict,
  granted_by uuid not null references users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (assessment_version_id, reviewer_id),
  check (reviewer_id <> granted_by),
  check (expires_at > granted_at),
  check (revoked_at is null or revoked_at >= granted_at)
);

create table v2_written_human_reviews (
  attempt_id uuid primary key references v2_assessment_attempts(id) on delete cascade,
  reviewer_id uuid not null references users(id) on delete restrict,
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  accuracy integer not null check (accuracy between 0 and 5),
  reasoning integer not null check (reasoning between 0 and 5),
  completeness integer not null check (completeness between 0 and 5),
  practical_relevance integer not null check (practical_relevance between 0 and 5),
  clarity integer not null check (clarity between 0 and 5),
  awarded_points integer generated always as
    (accuracy + reasoning + completeness + practical_relevance + clarity) stored,
  review_mode text not null check (review_mode in ('advisory_review', 'manual_fallback')),
  reviewed_at timestamptz not null default clock_timestamp()
);
create trigger v2_written_human_review_immutable before update on v2_written_human_reviews
for each row execute function v2_reject_evidence_update();
revoke all on v2_written_reviewer_grants, v2_written_human_reviews from public;

create function v2_settle_written_review(target_attempt uuid, authenticated_reviewer uuid,
  expected_version text, scores integer[])
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target record;
  previous v2_written_human_reviews%rowtype;
  job v2_written_grade_jobs%rowtype;
  total integer;
  mode text;
begin
  if target_attempt is null or authenticated_reviewer is null or expected_version is null
    or scores is null or array_ndims(scores) is distinct from 1
    or array_lower(scores, 1) is distinct from 1 or cardinality(scores) <> 5
    or exists (select 1 from unnest(scores) as score where score is null or score not between 0 and 5) then
    raise exception 'Invalid human review' using errcode = '22023';
  end if;
  -- Same attempt-then-job lock order as worker completion.
  select a.id, a.assessment_version_id, a.max_points, s.user_id,
    i.response_type, e.evaluator_version into target
    from v2_assessment_attempts a join v2_assessment_sessions s on s.id = a.session_id
    join v2_assessment_items i on i.id = a.item_id
    join v2_assessment_item_evaluators e on e.item_id = i.id
    where a.id = target_attempt for update of a;
  if not found or target.response_type <> 'written' or target.max_points <> 25
    or target.evaluator_version <> expected_version
    or target.user_id = authenticated_reviewer
    or not v2_has_pilot_access(target.user_id, target.assessment_version_id)
    or not exists (
      select 1 from v2_written_reviewer_grants g
      join v2_assessment_pilot_releases r on r.assessment_version_id = g.assessment_version_id
      join users u on u.id = g.reviewer_id
      join users issuer on issuer.id = g.granted_by
      where g.assessment_version_id = target.assessment_version_id
        and g.reviewer_id = authenticated_reviewer and g.granted_by = r.publisher_id
        and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
        and g.revoked_at is null and u.status = 'active' and issuer.status = 'active'
    ) then
    raise exception 'Human review unavailable' using errcode = '42501';
  end if;
  select * into previous from v2_written_human_reviews where attempt_id = target_attempt;
  if found then
    if previous.reviewer_id <> authenticated_reviewer or previous.evaluator_version <> expected_version
      or array[previous.accuracy, previous.reasoning, previous.completeness,
        previous.practical_relevance, previous.clarity] <> scores then
      raise exception 'Human review conflict' using errcode = '23505';
    end if;
    if not exists (select 1 from v2_assessment_settlements z where z.attempt_id = target_attempt
      and z.awarded_points = previous.awarded_points and z.evaluator_version = expected_version) then
      raise exception 'Review evidence inconsistent' using errcode = '55000';
    end if;
    return target_attempt;
  end if;
  select * into job from v2_written_grade_jobs where attempt_id = target_attempt for update;
  if not found or job.evaluator_version <> expected_version
    or job.state not in ('review', 'exhausted') then
    raise exception 'Human review not ready' using errcode = '55000';
  end if;
  if job.state = 'review' then
    if not exists (select 1 from v2_written_grade_candidates c
      where c.attempt_id = target_attempt and c.evaluator_version = expected_version
      and c.model_revision = job.model_revision) then
      raise exception 'Advisory evidence missing' using errcode = '55000';
    end if;
    mode := 'advisory_review';
  else
    mode := 'manual_fallback';
  end if;
  if exists (select 1 from v2_assessment_settlements where attempt_id = target_attempt) then
    raise exception 'Attempt already settled' using errcode = '55000';
  end if;
  insert into v2_written_human_reviews(attempt_id, reviewer_id, evaluator_version,
    accuracy, reasoning, completeness, practical_relevance, clarity, review_mode)
    values (target_attempt, authenticated_reviewer, expected_version,
      scores[1], scores[2], scores[3], scores[4], scores[5], mode)
    returning awarded_points into total;
  insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
    values (target_attempt, 25, total, expected_version);
  return target_attempt;
end;
$$;
revoke all on function v2_settle_written_review(uuid, uuid, text, integer[]) from public;

create function v2_require_reviewer_issuer() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if new.revoked_at is not null or not exists (
    select 1 from v2_assessment_pilot_releases r
      join users issuer on issuer.id = r.publisher_id
      join users reviewer on reviewer.id = new.reviewer_id
    where r.assessment_version_id = new.assessment_version_id
      and r.publisher_id = new.granted_by and r.withdrawn_at is null
      and r.published_at <= statement_timestamp()
      and issuer.status = 'active' and reviewer.status = 'active'
  ) then
    raise exception 'Reviewer grant issuer unavailable' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger v2_reviewer_grant_issuer_guard before insert on v2_written_reviewer_grants
for each row execute function v2_require_reviewer_issuer();
create trigger v2_reviewer_grant_revocation_guard before update on v2_written_reviewer_grants
for each row execute function v2_protect_grant_revocation();
revoke all on function v2_require_reviewer_issuer() from public;

-- Internal operational aggregate only: no learner identity, answer, rubric, model
-- transcript or item-level score. No production role is granted access here.
create function v2_pilot_operational_snapshot()
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'activeReleases', (select count(*) from v2_assessment_pilot_releases
      where withdrawn_at is null and published_at <= statement_timestamp()),
    'activeCohortGrants', (select count(*) from v2_assessment_pilot_grants g
      where v2_has_pilot_access(g.user_id, g.assessment_version_id)),
    'sessions', (select count(*) from v2_assessment_sessions),
    'completedSessions', (select count(*) from v2_assessment_session_scores where complete),
    'passedSessions', (select count(*) from v2_assessment_session_scores where passed),
    'pendingWritten', (select count(*) from v2_written_grade_jobs j
      where not exists (select 1 from v2_assessment_settlements s where s.attempt_id = j.attempt_id)),
    'manualFallback', (select count(*) from v2_written_grade_jobs j where j.state = 'exhausted'
      and not exists (select 1 from v2_assessment_settlements s where s.attempt_id = j.attempt_id)),
    'oldestPendingSeconds', (select coalesce(greatest(0,
      floor(extract(epoch from statement_timestamp() - min(j.created_at))))::bigint, 0)
      from v2_written_grade_jobs j
      where not exists (select 1 from v2_assessment_settlements s where s.attempt_id = j.attempt_id)),
    'orphanWrittenAttempts', (select count(*) from v2_assessment_attempts a
      join v2_assessment_items i on i.id = a.item_id
      where i.response_type = 'written'
      and not exists (select 1 from v2_written_grade_jobs j where j.attempt_id = a.id)
      and not exists (select 1 from v2_assessment_settlements s where s.attempt_id = a.id))
  );
$$;
revoke all on function v2_pilot_operational_snapshot() from public;
