-- Synthetic-only pilot gate fixtures, rolled back with the existing SQL smoke.
do $$
declare
  actor uuid;
  stranger uuid;
  reviewer_a uuid;
  reviewer_b uuid;
  publisher uuid;
  candidate uuid;
  module_version_fixture uuid;
  plan_version uuid;
  entitlement_id uuid;
  i integer;
  item uuid;
  canonical_module uuid;
  module_locale text;
  session_id_value uuid;
  snapshot jsonb;
  written_attempt uuid;
  job record;
  stale_token uuid;
  revoked_attempt uuid;
  revoked_job record;
begin
  select id into strict module_version_fixture from learning_module_versions
    where state = 'published' and reviewed_at is not null and published_at <= now() limit 1;
  select id into strict actor from users limit 1;
  insert into users default values returning id into stranger;
  insert into users default values returning id into reviewer_a;
  insert into users default values returning id into reviewer_b;
  insert into users default values returning id into publisher;
  -- Only disposable synthetic identities receive admin role fixtures.
  insert into admin_principals(user_id, status) values
    (reviewer_a, 'active'), (reviewer_b, 'active'), (publisher, 'active');
  insert into admin_role_assignments(user_id, role, reason) values
    (reviewer_a, 'content_reviewer', 'Synthetic V2 review fixture'),
    (reviewer_b, 'content_reviewer', 'Synthetic V2 review fixture'),
    (publisher, 'publisher', 'Synthetic V2 publishing fixture');
  insert into v2_module_assessment_versions(module_version_id, version, policy_version, max_points, content_digest)
    values (module_version_fixture, 9901, 'synthetic-only', 150, repeat('b',64)) returning id into candidate;
  for i in 0..11 loop
    insert into v2_assessment_items(assessment_version_id, ordinal, response_type, max_points, public_payload)
      values (candidate, i, case when i < 10 then 'choice' else 'written' end,
        case when i < 10 then 10 else 25 end, '{}') returning id into item;
    insert into v2_assessment_item_evaluators(item_id, evaluator_version, private_evaluation)
      values (item, 'synthetic-only', '{"fixture":true}');
  end loop;
  update v2_module_assessment_versions set state = 'frozen' where id = candidate;
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Unreleased access'; end if;
  begin
    insert into v2_assessment_pilot_releases values
      (candidate, repeat('c',64), reviewer_a, reviewer_b, publisher, now(), null);
    raise exception 'Mismatched approval digest accepted';
  exception when check_violation then null; end;
  begin
    insert into v2_assessment_pilot_releases values
      (candidate, repeat('b',64), reviewer_a, reviewer_b, publisher, now(), null);
    raise exception 'Missing independent approval accepted';
  exception when check_violation then null; end;
  begin
    perform v2_record_editorial_approval(candidate, 'subject', stranger, repeat('b',64), repeat('d',64));
    raise exception 'Non-editorial user approved content';
  exception when insufficient_privilege then null; end;
  perform v2_record_editorial_approval(candidate, 'subject', reviewer_a, repeat('b',64), repeat('d',64));
  perform v2_record_editorial_approval(candidate, 'subject', reviewer_a, repeat('b',64), repeat('d',64));
  begin
    perform v2_record_editorial_approval(candidate, 'accessibility', reviewer_a, repeat('b',64), repeat('e',64));
    raise exception 'Same reviewer approved both gates';
  exception when unique_violation then null; end;
  begin
    perform v2_record_editorial_approval(candidate, 'subject', reviewer_a, repeat('b',64), repeat('f',64));
    raise exception 'Conflicting evidence accepted';
  exception when unique_violation then null; end;
  perform v2_record_editorial_approval(candidate, 'accessibility', reviewer_b, repeat('b',64), repeat('e',64));
  begin
    update v2_assessment_editorial_approvals set evidence_digest = repeat('a',64)
      where assessment_version_id = candidate and review_kind = 'subject';
    raise exception 'Editorial evidence rewritten';
  exception when check_violation then null; end;
  begin
    insert into v2_assessment_pilot_releases values
      (candidate, repeat('b',64), reviewer_a, reviewer_b, stranger, now(), null);
    raise exception 'Non-publisher released content';
  exception when check_violation then null; end;
  insert into v2_assessment_pilot_releases values
    (candidate, repeat('b',64), reviewer_a, reviewer_b, publisher, now(), null);
  begin
    update v2_assessment_pilot_releases set subject_reviewer_id = actor
      where assessment_version_id = candidate;
    raise exception 'Approval identity rewritten';
  exception when check_violation then null; end;
  insert into v2_assessment_pilot_grants(assessment_version_id, user_id, expires_at)
    values (candidate, stranger, now() + interval '1 hour');
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Unentitled access'; end if;
  select id into strict plan_version from commercial_plan_versions where status = 'active' limit 1;
  insert into entitlements(user_id, plan_version_id, status, starts_at, ends_at)
    values (stranger, plan_version, 'active', now() - interval '1 hour', now() + interval '1 hour')
    returning id into entitlement_id;
  if not v2_has_pilot_access(stranger, candidate) then raise exception 'Entitled pilot denied'; end if;
  if v2_has_pilot_access(actor, candidate) then raise exception 'Missing cohort grant accepted'; end if;
  select mv.module_id, mv.locale into strict canonical_module, module_locale
    from learning_module_versions mv where mv.id = module_version_fixture;
  session_id_value := v2_start_or_resume_pilot(stranger, canonical_module, module_locale);
  if session_id_value is distinct from v2_start_or_resume_pilot(stranger, canonical_module, module_locale) then
    raise exception 'Resume created duplicate session';
  end if;
  snapshot := v2_read_pilot_session(stranger, session_id_value);
  if snapshot->>'assessmentVersionId' <> candidate::text
    or jsonb_array_length(snapshot->'items') <> 12
    or (snapshot->>'maximum')::integer <> 150 or (snapshot->>'earned')::integer <> 0
    or snapshot::text like '%private_evaluation%' then
    raise exception 'Unexpected learner session projection';
  end if;
  begin
    perform v2_read_pilot_session(actor, session_id_value);
    raise exception 'Foreign session exposed';
  exception when insufficient_privilege then null; end;
  begin
    perform v2_start_or_resume_pilot(actor, canonical_module, module_locale);
    raise exception 'Unauthorized session created';
  exception when insufficient_privilege then null; end;
  select id into strict item from v2_assessment_items
    where assessment_version_id = candidate and ordinal = 10;
  written_attempt := v2_record_submission(stranger, session_id_value, item, gen_random_uuid(),
    '{"type":"written","value":"Synthetic answer"}');
  perform v2_enqueue_written_job(written_attempt, 'synthetic-model');
  perform v2_enqueue_written_job(written_attempt, 'synthetic-model');
  begin
    perform v2_enqueue_written_job(written_attempt, 'different-model');
    raise exception 'Conflicting model accepted';
  exception when unique_violation then null; end;
  select * into strict job from v2_claim_written_job(30);
  if job.attempt_id <> written_attempt then raise exception 'Wrong job leased'; end if;
  if exists (select 1 from v2_claim_written_job(30)) then raise exception 'Duplicate lease'; end if;
  stale_token := job.lease_token;
  update v2_written_grade_jobs set lease_until = clock_timestamp() - interval '1 second'
    where attempt_id = written_attempt;
  select * into strict job from v2_claim_written_job(30);
  if job.lease_token = stale_token then raise exception 'Lease token reused'; end if;
  begin
    perform v2_complete_written_job(written_attempt, stale_token, array[1,2,3,4,5]);
    raise exception 'Stale worker accepted';
  exception when insufficient_privilege then null; end;
  perform v2_complete_written_job(written_attempt, job.lease_token, array[1,2,3,4,5]);
  if not exists (select 1 from v2_written_grade_jobs where attempt_id = written_attempt
      and state = 'review' and claim_count = 2)
    or not exists (select 1 from v2_written_grade_candidates where attempt_id = written_attempt
      and requires_review and proposed_points = 15)
    or exists (select 1 from v2_assessment_settlements where attempt_id = written_attempt) then
    raise exception 'Advisory worker completion failed';
  end if;
  -- Human grading is separately granted; AI proposal is not a settlement.
  begin
    perform v2_settle_written_review(written_attempt, reviewer_a, 'synthetic-only', array[4,4,4,4,4]);
    raise exception 'Ungrant reviewer accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into v2_written_reviewer_grants(assessment_version_id, reviewer_id, granted_by, expires_at)
      values (candidate, reviewer_a, actor, now() + interval '1 hour');
    raise exception 'Unauthorized grant issuer accepted';
  exception when insufficient_privilege then null; end;
  insert into v2_written_reviewer_grants(assessment_version_id, reviewer_id, granted_by, expires_at)
    values (candidate, reviewer_a, publisher, now() + interval '1 hour'),
      (candidate, stranger, publisher, now() + interval '1 hour');
  begin
    perform v2_settle_written_review(written_attempt, stranger, 'synthetic-only', array[5,5,5,5,5]);
    raise exception 'Self-review accepted';
  exception when insufficient_privilege then null; end;
  if (select count(*) from v2_reviewer_pending_jobs(reviewer_a)) <> 1
    or exists (select 1 from v2_reviewer_pending_jobs(stranger)) then
    raise exception 'Reviewer queue authorization failed';
  end if;
  snapshot := v2_read_written_review(reviewer_a, written_attempt);
  if snapshot->>'attemptId' <> written_attempt::text
    or snapshot->>'response' <> 'Synthetic answer'
    or snapshot ? 'userId' then
    raise exception 'Reviewer detail projection failed';
  end if;
  begin
    perform v2_read_written_review(stranger, written_attempt);
    raise exception 'Self-review detail exposed';
  exception when insufficient_privilege then null; end;
  perform v2_settle_written_review(written_attempt, reviewer_a, 'synthetic-only', array[4,4,4,4,4]);
  perform v2_settle_written_review(written_attempt, reviewer_a, 'synthetic-only', array[4,4,4,4,4]);
  if not exists (select 1 from v2_written_human_reviews h
      join v2_assessment_settlements z on z.attempt_id = h.attempt_id
      where h.attempt_id = written_attempt and h.reviewer_id = reviewer_a
        and h.review_mode = 'advisory_review' and h.awarded_points = 20 and z.awarded_points = 20) then
    raise exception 'Human settlement evidence missing';
  end if;
  begin
    perform v2_settle_written_review(written_attempt, reviewer_a, 'synthetic-only', array[5,4,4,4,4]);
    raise exception 'Conflicting human settlement accepted';
  exception when unique_violation then null; end;
  update v2_written_reviewer_grants set revoked_at = now()
    where assessment_version_id = candidate and reviewer_id = reviewer_a;
  begin
    update v2_written_reviewer_grants set revoked_at = null
      where assessment_version_id = candidate and reviewer_id = reviewer_a;
    raise exception 'Revoked reviewer grant reactivated';
  exception when check_violation then null; end;
  begin
    perform v2_settle_written_review(written_attempt, reviewer_a, 'synthetic-only', array[4,4,4,4,4]);
    raise exception 'Revoked reviewer accepted';
  exception when insufficient_privilege then null; end;
  if exists (select 1 from v2_reviewer_pending_jobs(reviewer_a)) then
    raise exception 'Revoked reviewer queue exposed';
  end if;
  begin
    perform v2_read_written_review(reviewer_a, written_attempt);
    raise exception 'Revoked reviewer detail exposed';
  exception when insufficient_privilege then null; end;
  raise notice 'V2 explicit human review and settlement smoke passed';
  select id into strict item from v2_assessment_items
    where assessment_version_id = candidate and ordinal = 11;
  revoked_attempt := v2_record_submission(stranger, session_id_value, item, gen_random_uuid(),
    '{"type":"written","value":"Synthetic revoked answer"}');
  perform v2_enqueue_written_job(revoked_attempt, 'synthetic-model');
  select * into strict revoked_job from v2_claim_written_job(30);
  if v2_fail_written_job(revoked_attempt, revoked_job.lease_token, true) <> 'queued' then
    raise exception 'Retryable job was not queued';
  end if;
  select * into strict revoked_job from v2_claim_written_job(30);
  if v2_fail_written_job(revoked_attempt, revoked_job.lease_token, true) <> 'queued' then
    raise exception 'Second retry was not queued';
  end if;
  select * into strict revoked_job from v2_claim_written_job(30);
  update entitlements set status = 'expired', ends_at = now() - interval '1 minute' where id = entitlement_id;
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Expired access'; end if;
  begin
    perform v2_complete_written_job(revoked_attempt, revoked_job.lease_token, array[1,2,3,4,5]);
    raise exception 'Revoked worker completion accepted';
  exception when insufficient_privilege then null; end;
  raise notice 'V2 written grading queue lease and revocation smoke passed';
  update entitlements set status = 'active', ends_at = now() + interval '1 hour' where id = entitlement_id;
  if v2_fail_written_job(revoked_attempt, revoked_job.lease_token, true) <> 'exhausted' then
    raise exception 'Retry budget exceeded';
  end if;
  if exists (select 1 from v2_claim_written_job(30)) then
    raise exception 'Exhausted job reclaimed';
  end if;
  insert into v2_written_reviewer_grants(assessment_version_id, reviewer_id, granted_by, expires_at)
    values (candidate, reviewer_b, publisher, now() + interval '1 hour');
  perform v2_settle_written_review(revoked_attempt, reviewer_b, 'synthetic-only', array[2,2,2,2,2]);
  if not exists (select 1 from v2_written_human_reviews h
    where h.attempt_id = revoked_attempt and h.review_mode = 'manual_fallback'
      and h.awarded_points = 10) then
    raise exception 'Manual fallback failed';
  end if;
  raise notice 'V2 bounded retries and manual fallback smoke passed';
  begin
    update v2_assessment_pilot_grants set expires_at = expires_at + interval '1 hour'
      where assessment_version_id = candidate and user_id = stranger;
    raise exception 'Learner grant expiry rewritten';
  exception when check_violation then null; end;
  update v2_assessment_pilot_grants set revoked_at = now()
    where assessment_version_id = candidate and user_id = stranger;
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Revoked grant allowed'; end if;
  begin
    update v2_assessment_pilot_grants set revoked_at = null
      where assessment_version_id = candidate and user_id = stranger;
    raise exception 'Revoked learner grant reactivated';
  exception when check_violation then null; end;
  update v2_assessment_pilot_releases set withdrawn_at = now() where assessment_version_id = candidate;
  begin
    update v2_assessment_pilot_releases set withdrawn_at = null where assessment_version_id = candidate;
    raise exception 'Withdrawn release reactivated';
  exception when check_violation then null; end;
  raise notice 'V2 immutable approval and grant revocation smoke passed';
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Withdrawn access'; end if;
  begin
    perform v2_read_pilot_session(stranger, session_id_value);
    raise exception 'Withdrawn session exposed';
  exception when insufficient_privilege then null; end;
  begin
    perform v2_start_or_resume_pilot(stranger, canonical_module, module_locale);
    raise exception 'Withdrawn session resumed';
  exception when insufficient_privilege then null; end;
  raise notice 'V2 session start/resume synthetic smoke passed';
  raise notice 'V2 pilot access candidate smoke passed';
end;
$$;
