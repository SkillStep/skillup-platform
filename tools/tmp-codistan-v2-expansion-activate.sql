-- Codistan staging-only V2 expansion activation.
-- Uses staging QA editorial fixtures. This is not independent production sign-off.
-- Never run against production.

begin;

do $guard$
begin
  if current_database() <> 'skillup_staging' then
    raise exception 'refusing non-staging database';
  end if;
  if (select count(*) from v2x_banks where state = 'frozen') <> 60 then
    raise exception 'expected 60 frozen banks';
  end if;
  if (select count(*) from v2x_slots) <> 720 then
    raise exception 'expected 720 slots';
  end if;
  if (select count(*) from v2x_variants) <> 1922 then
    raise exception 'expected 1922 variants';
  end if;
  if exists (select 1 from v2x_releases where withdrawn_at is not null) then
    raise exception 'withdrawn releases present; operator review required';
  end if;
end
$guard$;

create temporary table tmp_qa (
  alias text primary key,
  email text not null unique,
  phone text not null unique,
  display_name text not null,
  user_id uuid
);

insert into tmp_qa(alias, email, phone, display_name) values
  ('subject', 'skillup+v2-subject@codistan.org', '+923990000001', 'V2 Subject Reviewer'),
  ('a11y', 'skillup+v2-a11y@codistan.org', '+923990000002', 'V2 Accessibility Reviewer'),
  ('publisher', 'skillup+v2-publisher@codistan.org', '+923990000003', 'V2 Publisher'),
  ('learner', 'skillup+v2-learner@codistan.org', '+923990000004', 'V2 QA Learner'),
  ('reviewer', 'skillup+v2-written-reviewer@codistan.org', '+923990000005', 'V2 Written Reviewer'),
  ('negative', 'skillup+v2-negative@codistan.org', '+923990000006', 'V2 Negative Learner');

do $users$
declare
  r record;
  uid uuid;
begin
  for r in select * from tmp_qa loop
    select e.user_id into uid
      from user_email_identities e
      join users u on u.id = e.user_id
     where e.email_normalized = lower(r.email)
       and u.status = 'active'
     limit 1;
    if uid is null then
      insert into users(status, created_at, updated_at)
      values ('active', now(), now())
      returning id into uid;
      insert into user_email_identities(
        user_id, email_normalized, email_display, verified_at, created_at, updated_at
      ) values (uid, lower(r.email), r.email, now(), now(), now());
    else
      update user_email_identities
         set verified_at = coalesce(verified_at, now()), updated_at = now()
       where user_id = uid;
    end if;

    delete from user_phone_identities
     where phone_normalized = r.phone
       and user_id <> uid;

    insert into user_phone_identities(
      user_id, phone_normalized, phone_display, verified_at, created_at, updated_at
    ) values (uid, r.phone, r.phone, now(), now(), now())
    on conflict (user_id) do update
      set phone_normalized = excluded.phone_normalized,
          phone_display = excluded.phone_display,
          verified_at = coalesce(user_phone_identities.verified_at, now()),
          updated_at = now();

    insert into learner_profiles(
      user_id, display_name, locale, age_band, onboarding_status, created_at, updated_at
    ) values (uid, r.display_name, 'en', 'unspecified', 'completed', now(), now())
    on conflict (user_id) do update
      set display_name = excluded.display_name,
          onboarding_status = 'completed',
          updated_at = now();

    update tmp_qa set user_id = uid where alias = r.alias;
  end loop;
end
$users$;

insert into admin_principals(user_id, status, created_at)
select user_id, 'active', now()
  from tmp_qa
 where alias in ('subject', 'a11y', 'publisher', 'reviewer')
on conflict (user_id) do update
  set status = 'active', suspended_at = null;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'content_reviewer', 'Codistan staging QA expansion subject reviewer 2026-12-24', now()
  from tmp_qa where alias = 'subject'
on conflict (user_id, role) where revoked_at is null do nothing;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'content_reviewer', 'Codistan staging QA expansion accessibility reviewer 2026-12-24', now()
  from tmp_qa where alias = 'a11y'
on conflict (user_id, role) where revoked_at is null do nothing;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'content_reviewer', 'Codistan staging QA expansion written reviewer 2026-12-24', now()
  from tmp_qa where alias = 'reviewer'
on conflict (user_id, role) where revoked_at is null do nothing;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'publisher', 'Codistan staging QA expansion publisher 2026-12-24', now()
  from tmp_qa where alias = 'publisher'
on conflict (user_id, role) where revoked_at is null do nothing;

do $premium$
declare
  target uuid;
  plan_version uuid;
  entitlement uuid;
  alias_name text;
begin
  select plan_version_id into plan_version
    from active_commercial_plan_catalog
   where code = 'premium-monthly'
   limit 1;
  if plan_version is null then
    raise exception 'premium-monthly plan missing';
  end if;

  foreach alias_name in array array['learner'] loop
    select user_id into target from tmp_qa where alias = alias_name;
    update entitlements
       set status = 'active',
           revoked_at = null,
           ends_at = greatest(coalesce(ends_at, now()), now()) + interval '30 days',
           grace_ends_at = null,
           updated_at = now()
     where id = (
       select e.id from entitlements e
        where e.user_id = target and e.revoked_at is null
        order by
          case when e.status in ('active', 'grace') then 0 else 1 end,
          coalesce(e.grace_ends_at, e.ends_at) desc nulls last,
          e.created_at desc
        limit 1
     )
    returning id into entitlement;

    if entitlement is null then
      insert into entitlements(
        user_id, plan_version_id, source_order_id, status, starts_at, ends_at,
        grace_ends_at, created_at, updated_at
      ) values (
        target, plan_version, null, 'active', now(), now() + interval '30 days',
        null, now(), now()
      ) returning id into entitlement;
    end if;

    insert into entitlement_events(
      entitlement_id, action, actor_type, reason, previous_status, next_status, created_at
    ) values (
      entitlement, 'activate', 'system',
      'Codistan staging QA expansion premium fixture 2026-12-24',
      null, 'active', now()
    );
  end loop;

  select u.id into target
    from users u
    join user_phone_identities ph on ph.user_id = u.id
   where u.status = 'active'
     and ph.phone_normalized = '+923123456789'
   order by u.created_at desc
   limit 1;
  if target is null then
    raise exception 'MPIN tester missing';
  end if;

  entitlement := null;
  update entitlements
     set status = 'active',
         revoked_at = null,
         ends_at = greatest(coalesce(ends_at, now()), now()) + interval '30 days',
         grace_ends_at = null,
         updated_at = now()
   where id = (
     select e.id from entitlements e
      where e.user_id = target and e.revoked_at is null
      order by
        case when e.status in ('active', 'grace') then 0 else 1 end,
        coalesce(e.grace_ends_at, e.ends_at) desc nulls last,
        e.created_at desc
      limit 1
   )
  returning id into entitlement;

  if entitlement is null then
    insert into entitlements(
      user_id, plan_version_id, source_order_id, status, starts_at, ends_at,
      grace_ends_at, created_at, updated_at
    ) values (
      target, plan_version, null, 'active', now(), now() + interval '30 days',
      null, now(), now()
    ) returning id into entitlement;
  end if;

  insert into entitlement_events(
    entitlement_id, action, actor_type, reason, previous_status, next_status, created_at
  ) values (
    entitlement, 'activate', 'system',
    'Codistan staging MPIN tester premium refresh 2026-12-24',
    null, 'active', now()
  );
end
$premium$;

insert into v2x_approvals(bank_id, review_kind, reviewer_id, content_digest, evidence_digest)
select
  b.id,
  'subject',
  (select user_id from tmp_qa where alias = 'subject'),
  b.content_digest,
  encode(sha256(convert_to(
    'codistan-staging-qa-subject|' || b.id::text || '|' || b.content_digest || '|2026-12-24',
    'UTF8'
  )), 'hex')
from v2x_banks b
where b.state = 'frozen'
  and not exists (
    select 1 from v2x_approvals a
     where a.bank_id = b.id and a.review_kind = 'subject'
  );

insert into v2x_approvals(bank_id, review_kind, reviewer_id, content_digest, evidence_digest)
select
  b.id,
  'accessibility',
  (select user_id from tmp_qa where alias = 'a11y'),
  b.content_digest,
  encode(sha256(convert_to(
    'codistan-staging-qa-accessibility|' || b.id::text || '|' || b.content_digest || '|2026-12-24',
    'UTF8'
  )), 'hex')
from v2x_banks b
where b.state = 'frozen'
  and not exists (
    select 1 from v2x_approvals a
     where a.bank_id = b.id and a.review_kind = 'accessibility'
  );

do $approvals$
begin
  if (select count(*) from v2x_approvals) <> 120 then
    raise exception 'expected 120 approval rows';
  end if;
  if exists (
    select 1 from v2x_approvals a
    join v2x_banks b on b.id = a.bank_id
    where a.content_digest <> b.content_digest
  ) then
    raise exception 'approval digest mismatch';
  end if;
end
$approvals$;

insert into v2x_releases(bank_id, publisher_id, content_digest)
select
  b.id,
  (select user_id from tmp_qa where alias = 'publisher'),
  b.content_digest
from v2x_banks b
where b.state = 'frozen'
  and not exists (select 1 from v2x_releases r where r.bank_id = b.id);

do $releases$
begin
  if (select count(*) from v2x_releases where withdrawn_at is null) <> 60 then
    raise exception 'expected 60 active releases';
  end if;
end
$releases$;

-- Learner grants: insert missing, renew expired/revoked in place (PK is bank+user).
insert into v2x_grants(bank_id, user_id, expires_at)
select b.id, q.user_id, now() + interval '30 days'
  from v2x_banks b
  join tmp_qa q on q.alias = 'learner'
 where b.state = 'frozen'
   and not exists (
     select 1 from v2x_grants g where g.bank_id = b.id and g.user_id = q.user_id
   );

update v2x_grants g
   set expires_at = now() + interval '30 days',
       revoked_at = null
  from tmp_qa q
 where q.alias = 'learner'
   and g.user_id = q.user_id
   and (g.revoked_at is not null or g.expires_at <= clock_timestamp());

insert into v2x_grants(bank_id, user_id, expires_at)
select b.id, ph.user_id, now() + interval '30 days'
  from v2x_banks b
  join user_phone_identities ph on ph.phone_normalized = '+923123456789'
 where b.state = 'frozen'
   and not exists (
     select 1 from v2x_grants g where g.bank_id = b.id and g.user_id = ph.user_id
   );

update v2x_grants g
   set expires_at = now() + interval '30 days',
       revoked_at = null
  from user_phone_identities ph
 where ph.phone_normalized = '+923123456789'
   and g.user_id = ph.user_id
   and (g.revoked_at is not null or g.expires_at <= clock_timestamp());

insert into v2x_reviewer_grants(bank_id, reviewer_id, granted_by, expires_at)
select
  r.bank_id,
  (select user_id from tmp_qa where alias = 'reviewer'),
  r.publisher_id,
  now() + interval '30 days'
from v2x_releases r
where r.withdrawn_at is null
  and not exists (
    select 1 from v2x_reviewer_grants g
     where g.bank_id = r.bank_id
       and g.reviewer_id = (select user_id from tmp_qa where alias = 'reviewer')
  );

update v2x_reviewer_grants g
   set expires_at = now() + interval '30 days',
       revoked_at = null
 where g.reviewer_id = (select user_id from tmp_qa where alias = 'reviewer')
   and (g.revoked_at is not null or g.expires_at <= clock_timestamp());

do $final$
declare
  learner uuid;
  mpin uuid;
  allowed int;
begin
  select user_id into learner from tmp_qa where alias = 'learner';
  select user_id into mpin from user_phone_identities where phone_normalized = '+923123456789';
  select count(*) into allowed from v2x_banks b where v2x_has_access(learner, b.id);
  if allowed <> 60 then
    raise exception 'QA learner access count %', allowed;
  end if;
  select count(*) into allowed from v2x_banks b where v2x_has_access(mpin, b.id);
  if allowed <> 60 then
    raise exception 'MPIN access count %', allowed;
  end if;
  if exists (
    select 1 from v2x_grants g
    join tmp_qa q on q.user_id = g.user_id
    where q.alias = 'negative'
  ) then
    raise exception 'negative learner must remain ungranted';
  end if;
end
$final$;

commit;

select json_build_object(
  'v2x_approvals', (select count(*)::int from v2x_approvals),
  'v2x_releases_active', (select count(*)::int from v2x_releases where withdrawn_at is null),
  'v2x_grants_active', (
    select count(*)::int from v2x_grants
     where revoked_at is null and expires_at > clock_timestamp()
  ),
  'v2x_reviewer_grants_active', (
    select count(*)::int from v2x_reviewer_grants
     where revoked_at is null and expires_at > clock_timestamp()
  ),
  'qa_learner_access', (
    select count(*)::int from v2x_banks b
     join user_phone_identities ph on ph.phone_normalized = '+923990000004'
     where v2x_has_access(ph.user_id, b.id)
  ),
  'mpin_access', (
    select count(*)::int from v2x_banks b
     join user_phone_identities ph on ph.phone_normalized = '+923123456789'
     where v2x_has_access(ph.user_id, b.id)
  ),
  'negative_access', (
    select count(*)::int from v2x_banks b
     join user_phone_identities ph on ph.phone_normalized = '+923990000006'
     where v2x_has_access(ph.user_id, b.id)
  )
);
