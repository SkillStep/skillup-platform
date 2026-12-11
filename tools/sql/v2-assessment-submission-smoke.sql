-- Run after the persistence smoke, within the same disposable transaction.
do $$
declare
  actor uuid;
  stranger uuid;
  version_id uuid;
  session_id_value uuid;
  expired_session uuid;
  item_id_value uuid;
  other_item uuid;
  request_key uuid := gen_random_uuid();
  attempt_id_value uuid;
  retry_id uuid;
  snapshot bigint;
begin
  select id, user_id, assessment_version_id into strict session_id_value, actor, version_id
    from v2_assessment_sessions limit 1;
  select id into strict item_id_value from v2_assessment_items
    where assessment_version_id = version_id and ordinal = 0;
  select id into strict other_item from v2_assessment_items
    where assessment_version_id <> version_id limit 1;
  insert into users default values returning id into stranger;
  insert into v2_assessment_sessions(user_id, assessment_version_id, started_at, expires_at)
    values (actor, version_id, now() - interval '2 hours', now() - interval '1 hour')
    returning id into expired_session;
  select count(*) into snapshot from v2_assessment_attempts;
  begin
    perform v2_record_submission(stranger, session_id_value, item_id_value, request_key, '{}');
    raise exception 'Foreign session accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform v2_record_submission(actor, expired_session, item_id_value, request_key, '{}');
    raise exception 'Expired session accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform v2_record_submission(actor, session_id_value, other_item, request_key, '{}');
    raise exception 'Cross-version item accepted';
  exception when insufficient_privilege then null; end;
  attempt_id_value := v2_record_submission(actor, session_id_value, item_id_value,
    request_key, '{"selected":["a"]}');
  if attempt_id_value is distinct from v2_record_submission(actor, session_id_value,
    item_id_value, request_key, '{"selected":["a"]}') then
    raise exception 'Identical replay failed';
  end if;
  begin
    perform v2_record_submission(actor, session_id_value, item_id_value, request_key, '{"selected":["b"]}');
    raise exception 'Conflicting replay accepted';
  exception when unique_violation then null; end;
  begin
    perform v2_record_submission(actor, session_id_value, item_id_value, gen_random_uuid(), '{}');
    raise exception 'Pending retry accepted';
  exception when object_not_in_prerequisite_state then null; end;
  insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
    values (attempt_id_value, 10, 0, 'synthetic-only');
  retry_id := v2_record_submission(actor, session_id_value, item_id_value, gen_random_uuid(), '{"selected":["b"]}');
  if retry_id = attempt_id_value or not exists (
    select 1 from v2_assessment_attempts where id = retry_id and attempt_number = 2
  ) or (select count(*) from v2_assessment_attempts) <> snapshot + 2 then
    raise exception 'Retry allocation or idempotency failed';
  end if;
  raise notice 'V2 transactional submission smoke passed';
end;
$$;
