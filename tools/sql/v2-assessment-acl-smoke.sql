-- Transactional synthetic privilege check; the role and all fixtures roll back.
-- No application role or live database grant is installed.
create role v2_ci_untrusted noinherit nologin;
set local role v2_ci_untrusted;
do $$
declare
  relation text;
  signature text;
begin
  foreach relation in array array[
    'v2_module_assessment_versions', 'v2_assessment_items', 'v2_assessment_item_evaluators',
    'v2_assessment_sessions', 'v2_assessment_attempts', 'v2_assessment_settlements',
    'v2_assessment_session_scores', 'v2_assessment_pilot_releases', 'v2_assessment_pilot_grants',
    'v2_written_grade_candidates', 'v2_written_grade_jobs',
    'v2_written_reviewer_grants', 'v2_written_human_reviews', 'v2_assessment_editorial_approvals'
  ] loop
    if has_table_privilege(current_user, 'public.' || relation, 'SELECT,INSERT,UPDATE,DELETE') then
      raise exception 'Unexpected untrusted table privilege: %', relation;
    end if;
  end loop;
  foreach signature in array array[
    'v2_has_pilot_access(uuid,uuid)', 'v2_start_or_resume_pilot(uuid,uuid,text)',
    'v2_read_pilot_session(uuid,uuid)', 'v2_record_submission(uuid,uuid,uuid,uuid,jsonb)',
    'v2_record_written_candidate(uuid,text,text,integer[])', 'v2_enqueue_written_job(uuid,text)',
    'v2_claim_written_job(integer)', 'v2_complete_written_job(uuid,uuid,integer[])',
    'v2_fail_written_job(uuid,uuid,boolean)', 'v2_settle_written_review(uuid,uuid,text,integer[])',
    'v2_reviewer_pending_jobs(uuid)', 'v2_read_written_review(uuid,uuid)',
    'v2_worker_claim(integer)', 'v2_worker_complete(uuid,uuid,integer[])',
    'v2_worker_fail(uuid,uuid,boolean)', 'v2_record_editorial_approval(uuid,text,uuid,text,text)',
    'v2_pilot_operational_snapshot()', 'v2_has_editorial_role(uuid,text)'
  ] loop
    if has_function_privilege(current_user, 'public.' || signature, 'EXECUTE') then
      raise exception 'Unexpected untrusted function privilege: %', signature;
    end if;
  end loop;
  raise notice 'V2 untrusted database role privilege smoke passed';
end;
$$;
reset role;

-- Simulate an isolated worker principal. No underlying relation access.
create role v2_ci_worker noinherit nologin;
grant usage on schema public to v2_ci_worker;
grant execute on function v2_worker_claim(integer),
  v2_worker_complete(uuid,uuid,integer[]), v2_worker_fail(uuid,uuid,boolean) to v2_ci_worker;
set local role v2_ci_worker;
do $$
begin
  if has_table_privilege(current_user, 'public.v2_assessment_attempts', 'SELECT')
    or has_table_privilege(current_user, 'public.v2_assessment_item_evaluators', 'SELECT')
    or has_table_privilege(current_user, 'public.v2_written_grade_jobs', 'UPDATE')
    or has_table_privilege(current_user, 'public.v2_assessment_settlements', 'INSERT')
    or has_function_privilege(current_user, 'public.v2_settle_written_review(uuid,uuid,text,integer[])', 'EXECUTE')
    or has_function_privilege(current_user, 'public.v2_enqueue_written_job(uuid,text)', 'EXECUTE')
    or has_function_privilege(current_user, 'public.v2_pilot_operational_snapshot()', 'EXECUTE')
    or has_function_privilege(current_user, 'public.v2_record_editorial_approval(uuid,text,uuid,text,text)', 'EXECUTE') then
    raise exception 'Worker has excessive privilege';
  end if;
  if exists (select 1 from public.v2_worker_claim(30)) then
    raise exception 'Unexpected available job in settled smoke fixtures';
  end if;
  begin
    perform public.v2_worker_complete(gen_random_uuid(), gen_random_uuid(), array[1,2,3,4,5]);
    raise exception 'Worker facade accepted nonexistent lease';
  exception when insufficient_privilege then null; end;
  raise notice 'V2 restricted worker facade privilege smoke passed';
end;
$$;
reset role;
