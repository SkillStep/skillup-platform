-- Advisory-only candidate. No live provider dispatch or grade settlement.
-- All writes are restricted to a future approved worker role.
create table v2_written_grade_candidates (
  attempt_id uuid primary key references v2_assessment_attempts(id) on delete cascade,
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  model_revision text not null check (char_length(model_revision) between 1 and 128),
  accuracy integer not null check (accuracy between 0 and 5),
  reasoning integer not null check (reasoning between 0 and 5),
  completeness integer not null check (completeness between 0 and 5),
  practical_relevance integer not null check (practical_relevance between 0 and 5),
  clarity integer not null check (clarity between 0 and 5),
  proposed_points integer generated always as
    (accuracy + reasoning + completeness + practical_relevance + clarity) stored,
  requires_review boolean not null default true check (requires_review),
  created_at timestamptz not null default now()
);
create trigger v2_written_grade_candidate_immutable
before update on v2_written_grade_candidates
for each row execute function v2_reject_evidence_update();
revoke all on v2_written_grade_candidates from public;

create function v2_record_written_candidate(target_attempt uuid, expected_version text,
  model_revision_value text, scores integer[])
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  previous v2_written_grade_candidates%rowtype;
  attempt_row record;
begin
  if target_attempt is null or expected_version is null or model_revision_value is null
    or scores is null or array_ndims(scores) is distinct from 1
    or array_lower(scores, 1) is distinct from 1 or cardinality(scores) <> 5
    or exists (select 1 from unnest(scores) as score where score is null or score not between 0 and 5) then
    raise exception 'Invalid written candidate' using errcode = '22023';
  end if;
  select a.id, i.response_type, e.evaluator_version into attempt_row
    from v2_assessment_attempts a join v2_assessment_items i on i.id = a.item_id
    join v2_assessment_item_evaluators e on e.item_id = i.id
    where a.id = target_attempt for update of a;
  if not found or attempt_row.response_type <> 'written'
    or attempt_row.evaluator_version <> expected_version then
    raise exception 'Written candidate unavailable' using errcode = '42501';
  end if;
  select * into previous from v2_written_grade_candidates where attempt_id = target_attempt;
  if found then
    if previous.evaluator_version <> expected_version or previous.model_revision <> model_revision_value
      or array[previous.accuracy, previous.reasoning, previous.completeness,
        previous.practical_relevance, previous.clarity] <> scores then
      raise exception 'Written candidate conflict' using errcode = '23505';
    end if;
    return target_attempt;
  end if;
  if exists (select 1 from v2_assessment_settlements where attempt_id = target_attempt) then
    raise exception 'Written attempt already settled' using errcode = '55000';
  end if;
  insert into v2_written_grade_candidates(attempt_id, evaluator_version, model_revision,
    accuracy, reasoning, completeness, practical_relevance, clarity)
    values (target_attempt, expected_version, model_revision_value,
      scores[1], scores[2], scores[3], scores[4], scores[5]);
  return target_attempt;
end;
$$;
revoke all on function v2_record_written_candidate(uuid, text, text, integer[]) from public;
