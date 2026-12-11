-- Candidate only: canonical module selection, version-pinned session and guarded resume.
-- Restrictive pilot lifetime is 60 minutes; final expiry/retry policy requires approval.
create function v2_start_or_resume_pilot(actor_id uuid, canonical_module_id uuid, requested_locale text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  existing_id uuid;
  existing_version uuid;
  selected_version uuid;
begin
  if actor_id is null or canonical_module_id is null
    or requested_locale is null or requested_locale not in ('en', 'ur') then
    raise exception 'Assessment unavailable' using errcode = '42501';
  end if;
  -- Serialize starts for this learner. Call at READ COMMITTED, or retry a
  -- serialization failure; API never trusts client-provided version IDs.
  perform 1 from users where id = actor_id and status = 'active' for update;
  if not found then raise exception 'Assessment unavailable' using errcode = '42501'; end if;
  select s.id, s.assessment_version_id into existing_id, existing_version
    from v2_assessment_sessions s
    join v2_module_assessment_versions a on a.id = s.assessment_version_id
    join learning_module_versions mv on mv.id = a.module_version_id
    where s.user_id = actor_id and mv.module_id = canonical_module_id
      and mv.locale = requested_locale and s.expires_at > clock_timestamp()
    order by s.started_at desc, s.id desc limit 1;
  if found then
    if not v2_has_pilot_access(actor_id, existing_version) then
      raise exception 'Assessment unavailable' using errcode = '42501';
    end if;
    return existing_id;
  end if;
  select a.id into selected_version
    from v2_module_assessment_versions a
    join learning_module_versions mv on mv.id = a.module_version_id
    where mv.module_id = canonical_module_id and mv.locale = requested_locale
      and v2_has_pilot_access(actor_id, a.id)
    order by mv.version desc, a.version desc, a.id desc limit 1;
  if not found then raise exception 'Assessment unavailable' using errcode = '42501'; end if;
  insert into v2_assessment_sessions(user_id, assessment_version_id, started_at, expires_at)
    values (actor_id, selected_version, clock_timestamp(), clock_timestamp() + interval '1 hour')
    returning id into existing_id;
  return existing_id;
end;
$$;

-- No evaluator joins, raw responses, answer keys, rubric internals or reward writes.
create function v2_read_pilot_session(actor_id uuid, target_session uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  session_row v2_assessment_sessions%rowtype;
  result jsonb;
begin
  select * into session_row from v2_assessment_sessions
    where id = target_session and user_id = actor_id and expires_at > clock_timestamp();
  if not found or not v2_has_pilot_access(actor_id, session_row.assessment_version_id) then
    raise exception 'Assessment unavailable' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'sessionId', session_row.id,
    'assessmentVersionId', session_row.assessment_version_id,
    'expiresAt', session_row.expires_at,
    'maximum', sc.maximum, 'earned', sc.earned, 'complete', sc.complete, 'passed', sc.passed,
    'pendingAttempts', sc.pending_attempts,
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'itemId', i.id, 'ordinal', i.ordinal, 'definition', i.public_payload,
        'attemptsUsed', (select count(*) from v2_assessment_attempts a
          where a.session_id = session_row.id and a.item_id = i.id),
        'bestPoints', (select max(st.awarded_points) from v2_assessment_attempts a
          join v2_assessment_settlements st on st.attempt_id = a.id
          where a.session_id = session_row.id and a.item_id = i.id),
        'pending', exists (select 1 from v2_assessment_attempts a
          left join v2_assessment_settlements st on st.attempt_id = a.id
          where a.session_id = session_row.id and a.item_id = i.id and st.attempt_id is null)
      ) order by i.ordinal), '[]'::jsonb)
      from v2_assessment_items i where i.assessment_version_id = session_row.assessment_version_id
    )
  ) into result from v2_assessment_session_scores sc where sc.session_id = session_row.id;
  return result;
end;
$$;
revoke all on function v2_start_or_resume_pilot(uuid, uuid, text) from public;
revoke all on function v2_read_pilot_session(uuid, uuid) from public;
