-- Synthetic migrated CI PostgreSQL only. Outer runner supplies BEGIN/ROLLBACK.
do $$
declare
  module_id uuid;
  version_id uuid;
  second_version uuid;
  user_id_value uuid;
  session_id_value uuid;
  item_id_value uuid;
  other_item uuid;
  first_attempt uuid;
  retry_attempt uuid;
  i integer;
  score record;
  legacy_attempts bigint;
  legacy_progress bigint;
  legacy_rewards bigint;
  legacy_awards bigint;
begin
  select count(*) into legacy_attempts from challenge_attempts;
  select count(*) into legacy_progress from learner_level_progress;
  select count(*) into legacy_rewards from points_ledger;
  select count(*) into legacy_awards from skill_certificate_awards;
  select id into strict module_id from learning_module_versions order by id limit 1;
  insert into users default values returning id into user_id_value;
  insert into v2_module_assessment_versions(module_version_id, version, policy_version, max_points, content_digest)
    values (module_id, 9001, 'synthetic-only', 150, repeat('a',64)) returning id into version_id;
  begin
    update v2_module_assessment_versions set state = 'frozen' where id = version_id;
    raise exception 'Incomplete freeze accepted';
  exception when check_violation then null; end;
  for i in 0..11 loop
    insert into v2_assessment_items(assessment_version_id, ordinal, response_type, max_points, public_payload)
      values (version_id, i, case when i < 10 then 'choice' else 'written' end,
        case when i < 10 then 10 else 25 end, '{"synthetic":true}'::jsonb)
      returning id into item_id_value;
    insert into v2_assessment_item_evaluators(item_id, evaluator_version, private_evaluation)
      values (item_id_value, 'synthetic-only', '{"fixture":true}'::jsonb);
  end loop;
  update v2_module_assessment_versions set state = 'frozen' where id = version_id;
  begin
    update v2_assessment_items set max_points = 10 where id = item_id_value;
    raise exception 'Frozen item mutation accepted';
  exception when check_violation then null; end;
  begin
    update v2_assessment_item_evaluators set private_evaluation = '{"changed":true}' where item_id = item_id_value;
    raise exception 'Frozen evaluator mutation accepted';
  exception when check_violation then null; end;
  insert into v2_module_assessment_versions(module_version_id, version, policy_version, max_points, content_digest)
    values (module_id, 9002, 'synthetic-only', 150, repeat('b',64)) returning id into second_version;
  insert into v2_assessment_items(assessment_version_id, ordinal, response_type, max_points, public_payload)
    values (second_version, 0, 'written', 25, '{}') returning id into other_item;
  begin
    insert into v2_assessment_sessions(user_id, assessment_version_id, expires_at)
      values (user_id_value, second_version, now() + interval '1 hour');
    raise exception 'Draft session accepted';
  exception when check_violation then null; end;
  insert into v2_assessment_sessions(user_id, assessment_version_id, expires_at)
    values (user_id_value, version_id, now() + interval '1 hour') returning id into session_id_value;
  begin
    insert into v2_assessment_attempts(session_id, assessment_version_id, item_id, attempt_number,
      idempotency_key, request_hash, private_response, max_points)
      values (session_id_value, version_id, other_item, 1, gen_random_uuid(), repeat('c',64), '{}', 25);
    raise exception 'Cross-assessment item accepted';
  exception when foreign_key_violation then null; end;
  insert into v2_assessment_attempts(session_id, assessment_version_id, item_id, attempt_number,
    idempotency_key, request_hash, private_response, max_points)
    values (session_id_value, version_id, item_id_value, 1, gen_random_uuid(), repeat('c',64), '{}', 25)
    returning id into first_attempt;
  insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
    values (first_attempt, 25, 12, 'synthetic-only');
  insert into v2_assessment_attempts(session_id, assessment_version_id, item_id, attempt_number,
    idempotency_key, request_hash, private_response, max_points)
    values (session_id_value, version_id, item_id_value, 2, gen_random_uuid(), repeat('d',64), '{}', 25)
    returning id into retry_attempt;
  select * into strict score from v2_assessment_session_scores where session_id = session_id_value;
  if score.earned <> 12 or score.pending_attempts <> 1 or score.passed is not null then
    raise exception 'Pending score semantics failed';
  end if;
  begin
    insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
      values (retry_attempt, 25, 26, 'synthetic-only');
    raise exception 'Over-credit accepted';
  exception when check_violation then null; end;
  insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
    values (retry_attempt, 25, 18, 'synthetic-only');
  begin
    insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
      values (retry_attempt, 25, 18, 'synthetic-only');
    raise exception 'Duplicate settlement accepted';
  exception when unique_violation then null; end;
  select * into strict score from v2_assessment_session_scores where session_id = session_id_value;
  if score.earned <> 18 or score.pending_attempts <> 0 or score.complete or score.passed is not null then
    raise exception 'Best-credit semantics failed';
  end if;
  if legacy_attempts <> (select count(*) from challenge_attempts)
    or legacy_progress <> (select count(*) from learner_level_progress)
    or legacy_rewards <> (select count(*) from points_ledger)
    or legacy_awards <> (select count(*) from skill_certificate_awards) then
    raise exception 'Legacy evidence changed';
  end if;
  raise notice 'V2 candidate persistence synthetic smoke passed; no legacy evidence counts changed';
end;
$$;
