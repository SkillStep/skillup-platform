-- Synthetic-only fixture for disposable clone. Never run on a live database.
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
  definition jsonb;
  evaluation jsonb;
  kind text;
begin
  if current_database() <> 'skillup_v2_ci' then raise exception 'Isolated clone required'; end if;
  select id into strict module_version_fixture from learning_module_versions
    where state = 'published' and reviewed_at is not null and published_at <= now() limit 1;
  select id into strict actor from users limit 1;
  insert into users default values returning id into stranger;
  insert into users default values returning id into reviewer_a;
  insert into users default values returning id into reviewer_b;
  insert into users default values returning id into publisher;
  insert into v2_module_assessment_versions(module_version_id, version, policy_version, max_points, content_digest)
    values (module_version_fixture, 9902, 'synthetic-only', 150, repeat('b',64)) returning id into candidate;
  for i in 0..11 loop
    item := gen_random_uuid();
    kind := case when i < 10 then 'choice' when i = 11 then 'numeric' else 'written' end;
    definition := jsonb_build_object(
      'id', 'synthetic-' || i, 'versionId', item, 'objectiveIds', jsonb_build_array('synthetic-objective'),
      'difficulty', 'intermediate', 'prompt', 'Synthetic workplace scenario ' || i || ' for review.',
      'sourceReference', 'Synthetic internal source', 'type', kind,
      'points', case when i < 10 then 10 else 25 end
    );
    if kind = 'choice' then
      definition := definition || jsonb_build_object('category', 'decision', 'selectionLimit', 1,
        'options', '[{"id":"a","label":"Option A"},{"id":"b","label":"Option B"},{"id":"c","label":"Option C"},{"id":"d","label":"Option D"}]'::jsonb);
      evaluation := '{"correctOptionKeys":["a"]}'::jsonb;
    elsif kind = 'numeric' then
      definition := definition || '{"unit":"PKR"}'::jsonb;
      evaluation := '{"expected":"20","tolerance":"0.05","places":2,"unit":"PKR"}'::jsonb;
    else
      definition := definition || '{"rubricVersionId":"synthetic-rubric","maxLength":1000}'::jsonb;
      evaluation := '{"anchors":{"accuracy":["0: none","3: partial","5: full"],"reasoning":["0: none","3: partial","5: full"],"completeness":["0: none","3: partial","5: full"],"practical_relevance":["0: none","3: partial","5: full"],"clarity":["0: none","3: partial","5: full"]},"reference":"Synthetic reference only."}'::jsonb;
    end if;
    insert into v2_assessment_items(id, assessment_version_id, ordinal, response_type, max_points, public_payload)
      values (item, candidate, i, kind, case when i < 10 then 10 else 25 end, definition);
    insert into v2_assessment_item_evaluators(item_id, evaluator_version, private_evaluation)
      values (item, 'synthetic-only', evaluation);
  end loop;
  update v2_module_assessment_versions set state = 'frozen' where id = candidate;
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Unreleased access'; end if;
  insert into v2_assessment_pilot_releases values
    (candidate, repeat('b',64), reviewer_a, reviewer_b, publisher, now(), null);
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
  insert into v2_written_reviewer_grants(assessment_version_id, reviewer_id, granted_by, expires_at)
    values (candidate, reviewer_a, publisher, now() + interval '1 hour');
end;
$$;
