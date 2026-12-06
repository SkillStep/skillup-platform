-- Restricted reviewer candidate, no live role grants.
create function v2_reviewer_pending_jobs(actor uuid)
returns table(attempt_id uuid, evaluator_version text, review_mode text)
language sql volatile security invoker set search_path = public, pg_temp as $$
  select a.id, j.evaluator_version,
    case when j.state = 'review' then 'advisory_review' else 'manual_fallback' end
  from v2_written_grade_jobs j
  join v2_assessment_attempts a on a.id = j.attempt_id
  join v2_assessment_sessions s on s.id = a.session_id
  join v2_written_reviewer_grants g on g.assessment_version_id = a.assessment_version_id
  join v2_assessment_pilot_releases r on r.assessment_version_id = g.assessment_version_id
  join users u on u.id = g.reviewer_id
  join users issuer on issuer.id = g.granted_by
  where g.reviewer_id = actor and g.granted_by = r.publisher_id
    and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
    and g.revoked_at is null and u.status = 'active' and issuer.status = 'active'
    and s.user_id <> actor and v2_has_pilot_access(s.user_id, a.assessment_version_id)
    and j.state in ('review', 'exhausted')
    and not exists (select 1 from v2_assessment_settlements z where z.attempt_id = a.id)
  order by j.created_at, a.id limit 50;
$$;

create function v2_read_written_review(actor uuid, target_attempt uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  result jsonb;
begin
  -- Direct lookup, not restricted to the first page of the pending list.
  select jsonb_build_object(
    'attemptId', a.id, 'evaluatorVersion', j.evaluator_version,
    'reviewMode', case when j.state = 'review' then 'advisory_review' else 'manual_fallback' end,
    'prompt', i.public_payload->>'prompt',
    'response', a.private_response->>'value',
    'anchors', e.private_evaluation->'anchors',
    'reference', e.private_evaluation->>'reference'
  ) into result
  from v2_written_grade_jobs j
  join v2_assessment_attempts a on a.id = j.attempt_id
  join v2_assessment_sessions s on s.id = a.session_id
  join v2_assessment_items i on i.id = a.item_id
  join v2_assessment_item_evaluators e on e.item_id = i.id
  join v2_written_reviewer_grants g on g.assessment_version_id = a.assessment_version_id
  join v2_assessment_pilot_releases r on r.assessment_version_id = g.assessment_version_id
  join users u on u.id = g.reviewer_id
  join users issuer on issuer.id = g.granted_by
  where a.id = target_attempt and g.reviewer_id = actor and g.granted_by = r.publisher_id
    and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
    and g.revoked_at is null and u.status = 'active' and issuer.status = 'active'
    and s.user_id <> actor and v2_has_pilot_access(s.user_id, a.assessment_version_id)
    and i.response_type = 'written' and j.evaluator_version = e.evaluator_version
    and j.state in ('review', 'exhausted')
    and not exists (select 1 from v2_assessment_settlements z where z.attempt_id = a.id);
  if result is null then
    raise exception 'Review unavailable' using errcode = '42501';
  end if;
  return result;
end;
$$;
revoke all on function v2_reviewer_pending_jobs(uuid) from public;
revoke all on function v2_read_written_review(uuid, uuid) from public;
