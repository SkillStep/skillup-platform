-- Synthetic-only pilot gate fixtures, rolled back with the existing SQL smoke.
do $$
declare
  actor uuid;
  stranger uuid;
  reviewer_a uuid;
  reviewer_b uuid;
  publisher uuid;
  candidate uuid;
  module_id uuid;
  plan_version uuid;
  entitlement_id uuid;
  i integer;
  item uuid;
begin
  select id into strict module_id from learning_module_versions
    where state = 'published' and reviewed_at is not null and published_at <= now() limit 1;
  select id into strict actor from users limit 1;
  insert into users default values returning id into stranger;
  insert into users default values returning id into reviewer_a;
  insert into users default values returning id into reviewer_b;
  insert into users default values returning id into publisher;
  insert into v2_module_assessment_versions(module_version_id, version, policy_version, max_points, content_digest)
    values (module_id, 9901, 'synthetic-only', 150, repeat('b',64)) returning id into candidate;
  for i in 0..11 loop
    insert into v2_assessment_items(assessment_version_id, ordinal, response_type, max_points, public_payload)
      values (candidate, i, case when i < 10 then 'choice' else 'written' end,
        case when i < 10 then 10 else 25 end, '{}') returning id into item;
    insert into v2_assessment_item_evaluators(item_id, evaluator_version, private_evaluation)
      values (item, 'synthetic-only', '{"fixture":true}');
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
  update entitlements set status = 'expired', ends_at = now() - interval '1 minute' where id = entitlement_id;
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Expired access'; end if;
  update entitlements set status = 'active', ends_at = now() + interval '1 hour' where id = entitlement_id;
  update v2_assessment_pilot_releases set withdrawn_at = now() where assessment_version_id = candidate;
  if v2_has_pilot_access(stranger, candidate) then raise exception 'Withdrawn access'; end if;
  raise notice 'V2 pilot access candidate smoke passed';
end;
$$;
