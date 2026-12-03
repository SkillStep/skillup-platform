-- Internal candidate only. Caller must resolve live publication, withdrawal,
-- entitlement and authenticated identity in the SAME transaction before calling.
-- Never grant to browser/learner roles. No V1 writes, grading or reward issuance.
create function v2_record_submission(
  actor_id uuid, target_session uuid, target_item uuid,
  request_key uuid, response_payload jsonb
) returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  session_row v2_assessment_sessions%rowtype;
  item_row v2_assessment_items%rowtype;
  previous v2_assessment_attempts%rowtype;
  next_number integer;
  payload_hash text;
  result_id uuid;
begin
  if actor_id is null or target_session is null or target_item is null or request_key is null
    or response_payload is null or jsonb_typeof(response_payload) <> 'object'
    or octet_length(response_payload::text) > 32768 then
    raise exception 'Invalid assessment submission' using errcode = '22023';
  end if;
  select * into session_row from v2_assessment_sessions
    where id = target_session and user_id = actor_id for update;
  if not found or session_row.expires_at <= clock_timestamp() then
    raise exception 'Assessment session unavailable' using errcode = '42501';
  end if;
  select * into item_row from v2_assessment_items
    where id = target_item and assessment_version_id = session_row.assessment_version_id;
  if not found then
    raise exception 'Assessment item unavailable' using errcode = '42501';
  end if;
  payload_hash := encode(sha256(convert_to(response_payload::text, 'UTF8')), 'hex');
  select * into previous from v2_assessment_attempts
    where session_id = target_session and idempotency_key = request_key;
  if found then
    if previous.item_id <> target_item or previous.request_hash <> payload_hash
      or previous.private_response <> response_payload then
      raise exception 'Idempotency conflict' using errcode = '23505';
    end if;
    return previous.id;
  end if;
  if exists (
    select 1 from v2_assessment_attempts a
    left join v2_assessment_settlements s on s.attempt_id = a.id
    where a.session_id = target_session and a.item_id = target_item and s.attempt_id is null
  ) then
    raise exception 'Assessment item evaluation pending' using errcode = '55000';
  end if;
  select coalesce(max(attempt_number), 0) + 1 into next_number
    from v2_assessment_attempts where session_id = target_session and item_id = target_item;
  if next_number > 20 then
    raise exception 'Assessment retry limit reached' using errcode = '23514';
  end if;
  insert into v2_assessment_attempts(session_id, assessment_version_id, item_id,
    attempt_number, idempotency_key, request_hash, private_response, max_points)
    values (target_session, session_row.assessment_version_id, target_item,
      next_number, request_key, payload_hash, response_payload, item_row.max_points)
    returning id into result_id;
  return result_id;
end;
$$;

revoke all on function v2_record_submission(uuid, uuid, uuid, uuid, jsonb) from public;
