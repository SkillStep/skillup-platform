-- Synthetic only, inside outer rollback. Advisory candidates do not change scores.
do $$
declare
  session_value uuid;
  actor uuid;
  version_value uuid;
  written_item uuid;
  choice_attempt uuid;
  candidate_attempt uuid;
  previous_score jsonb;
begin
  select s.id, s.user_id, s.assessment_version_id into strict session_value, actor, version_value
    from v2_assessment_sessions s where s.expires_at > clock_timestamp()
    and exists (select 1 from v2_assessment_attempts a where a.session_id = s.id)
    limit 1;
  select i.id into strict written_item from v2_assessment_items i
    where i.assessment_version_id = version_value and i.response_type = 'written' limit 1;
  select a.id into strict choice_attempt from v2_assessment_attempts a
    join v2_assessment_items i on i.id = a.item_id where i.response_type = 'choice' limit 1;
  candidate_attempt := v2_record_submission(actor, session_value, written_item, gen_random_uuid(),
    '{"type":"written","value":"Synthetic response"}');
  select to_jsonb(s) into previous_score from v2_assessment_session_scores s
    where s.session_id = session_value;
  begin
    perform v2_record_written_candidate(choice_attempt, 'synthetic-only', 'fixture', array[1,2,3,4,5]);
    raise exception 'Choice candidate accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform v2_record_written_candidate(candidate_attempt, 'wrong-version', 'fixture', array[1,2,3,4,5]);
    raise exception 'Wrong evaluator accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform v2_record_written_candidate(candidate_attempt, 'synthetic-only', 'fixture', array[1,2,3,4,6]);
    raise exception 'Invalid criteria accepted';
  exception when invalid_parameter_value then null; end;
  perform v2_record_written_candidate(candidate_attempt, 'synthetic-only', 'fixture', array[1,2,3,4,5]);
  perform v2_record_written_candidate(candidate_attempt, 'synthetic-only', 'fixture', array[1,2,3,4,5]);
  if not exists (select 1 from v2_written_grade_candidates where attempt_id = candidate_attempt
      and requires_review and proposed_points = 15) then
    raise exception 'Missing advisory candidate';
  end if;
  begin
    perform v2_record_written_candidate(candidate_attempt, 'synthetic-only', 'fixture', array[2,2,3,4,5]);
    raise exception 'Conflicting candidate accepted';
  exception when unique_violation then null; end;
  if exists (select 1 from v2_assessment_settlements where attempt_id = candidate_attempt)
    or previous_score is distinct from (select to_jsonb(s) from v2_assessment_session_scores s
      where s.session_id = session_value) then
    raise exception 'Advisory candidate changed learner credit';
  end if;
  raise notice 'V2 advisory written candidate smoke passed';
end;
$$;
