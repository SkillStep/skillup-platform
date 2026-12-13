-- Staging-only V2 pilot approvals + QA grants. No private item content.
begin;
create extension if not exists pgcrypto;

create temporary table tmp_qa (
  alias text primary key,
  email text not null unique,
  phone text not null unique,
  display_name text not null,
  user_id uuid
);

-- Staging-only phones for fixed OTP path (APP_ENV=staging). Format: +923#########
insert into tmp_qa(alias, email, phone, display_name) values
  ('subject', 'skillup+v2-subject@codistan.org', '+923990000001', 'V2 Subject Reviewer'),
  ('a11y', 'skillup+v2-a11y@codistan.org', '+923990000002', 'V2 Accessibility Reviewer'),
  ('publisher', 'skillup+v2-publisher@codistan.org', '+923990000003', 'V2 Publisher'),
  ('learner', 'skillup+v2-learner@codistan.org', '+923990000004', 'V2 QA Learner'),
  ('reviewer', 'skillup+v2-written-reviewer@codistan.org', '+923990000005', 'V2 Written Reviewer'),
  ('negative', 'skillup+v2-negative@codistan.org', '+923990000006', 'V2 Negative Learner');

do $body$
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
$body$;

insert into admin_principals(user_id, status, created_at)
select user_id, 'active', now()
  from tmp_qa
 where alias in ('subject', 'a11y', 'publisher', 'reviewer')
on conflict (user_id) do update
  set status = 'active', suspended_at = null;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'content_reviewer', 'V2 staging subject reviewer', now()
  from tmp_qa where alias = 'subject'
on conflict (user_id, role) where revoked_at is null do nothing;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'content_reviewer', 'V2 staging accessibility/written reviewer', now()
  from tmp_qa where alias in ('a11y', 'reviewer')
on conflict (user_id, role) where revoked_at is null do nothing;

insert into admin_role_assignments(user_id, role, reason, created_at)
select user_id, 'publisher', 'V2 staging publisher', now()
  from tmp_qa where alias = 'publisher'
on conflict (user_id, role) where revoked_at is null do nothing;

do $body$
declare
  learner uuid;
  plan_version uuid;
  entitlement uuid;
begin
  select user_id into learner from tmp_qa where alias = 'learner';
  select plan_version_id into plan_version
    from active_commercial_plan_catalog
   where code = 'premium-monthly'
   limit 1;
  if plan_version is null then
    raise exception 'premium-monthly plan missing';
  end if;
  if not exists (
    select 1 from entitlements
     where user_id = learner and status in ('active', 'grace')
  ) then
    insert into entitlements(
      user_id, plan_version_id, source_order_id, status, starts_at, ends_at,
      grace_ends_at, created_at, updated_at
    ) values (
      learner, plan_version, null, 'active', now(), now() + interval '30 days',
      null, now(), now()
    ) returning id into entitlement;
    insert into entitlement_events(
      entitlement_id, action, actor_type, reason, previous_status, next_status, created_at
    ) values (
      entitlement, 'activate', 'system', 'V2 staging QA premium fixture', null, 'active', now()
    );
  end if;
end
$body$;

create temporary table tmp_versions (
  kind text primary key,
  assessment_version_id uuid not null,
  content_digest text not null
);

insert into tmp_versions(kind, assessment_version_id, content_digest)
select 'marketing', id, content_digest
  from v2_module_assessment_versions
 where content_digest = :'marketing_digest'
   and state = 'frozen';

insert into tmp_versions(kind, assessment_version_id, content_digest)
select 'interview', id, content_digest
  from v2_module_assessment_versions
 where content_digest = :'interview_digest'
   and state = 'frozen';

do $body$
begin
  if (select count(*) from tmp_versions) <> 2 then
    raise exception 'expected 2 frozen versions';
  end if;
end
$body$;

create temporary table tmp_evidence (
  kind text primary key,
  subject_evidence text not null,
  a11y_evidence text not null
);

insert into tmp_evidence(kind, subject_evidence, a11y_evidence)
select
  v.kind,
  encode(digest(
    convert_to(
      'subject-approval|' || v.assessment_version_id::text || '|' || v.content_digest ||
      '|items-reviewed|q02-q08-resolved|2026-12-11',
      'utf8'
    ),
    'sha256'
  ), 'hex'),
  encode(digest(
    convert_to(
      'accessibility-approval|' || v.assessment_version_id::text || '|' || v.content_digest ||
      '|clarity-fairness-keyboard|2026-12-11',
      'utf8'
    ),
    'sha256'
  ), 'hex')
from tmp_versions v;

select v2_record_editorial_approval(
  v.assessment_version_id,
  'subject',
  (select user_id from tmp_qa where alias = 'subject'),
  v.content_digest,
  e.subject_evidence
)
from tmp_versions v
join tmp_evidence e on e.kind = v.kind;

select v2_record_editorial_approval(
  v.assessment_version_id,
  'accessibility',
  (select user_id from tmp_qa where alias = 'a11y'),
  v.content_digest,
  e.a11y_evidence
)
from tmp_versions v
join tmp_evidence e on e.kind = v.kind;

insert into v2_assessment_pilot_releases(
  assessment_version_id, approved_digest, subject_reviewer_id,
  accessibility_reviewer_id, publisher_id, published_at
)
select
  v.assessment_version_id,
  v.content_digest,
  (select user_id from tmp_qa where alias = 'subject'),
  (select user_id from tmp_qa where alias = 'a11y'),
  (select user_id from tmp_qa where alias = 'publisher'),
  now()
from tmp_versions v
where not exists (
  select 1 from v2_assessment_pilot_releases r
   where r.assessment_version_id = v.assessment_version_id
     and r.withdrawn_at is null
);

insert into v2_assessment_pilot_grants(assessment_version_id, user_id, expires_at)
select
  v.assessment_version_id,
  (select user_id from tmp_qa where alias = 'learner'),
  now() + interval '30 days'
from tmp_versions v
where not exists (
  select 1 from v2_assessment_pilot_grants g
   where g.assessment_version_id = v.assessment_version_id
     and g.user_id = (select user_id from tmp_qa where alias = 'learner')
     and g.revoked_at is null
);

-- Existing Codistan MPIN tester (+923123456789 / 03123456789).
-- Access needs BOTH an unexpired pilot grant AND current active/grace Premium.
do $body$
declare
  mpin_user uuid;
  plan_version uuid;
  entitlement uuid;
begin
  select u.id into mpin_user
    from users u
    join user_phone_identities ph on ph.user_id = u.id
   where u.status = 'active'
     and ph.phone_normalized = '+923123456789'
   order by u.created_at desc
   limit 1;
  if mpin_user is null then
    raise exception 'MPIN tester +923123456789 not found';
  end if;

  select plan_version_id into plan_version
    from active_commercial_plan_catalog
   where code = 'premium-monthly'
   limit 1;
  if plan_version is null then
    raise exception 'premium-monthly plan missing';
  end if;

  -- Extend current Premium if present; otherwise create a staging QA entitlement.
  update entitlements
     set status = 'active',
         revoked_at = null,
         ends_at = greatest(coalesce(ends_at, now()), now()) + interval '30 days',
         grace_ends_at = null,
         updated_at = now()
   where id = (
     select e.id
       from entitlements e
      where e.user_id = mpin_user
        and e.revoked_at is null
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
      mpin_user, plan_version, null, 'active', now(), now() + interval '30 days',
      null, now(), now()
    ) returning id into entitlement;
    insert into entitlement_events(
      entitlement_id, action, actor_type, reason, previous_status, next_status, created_at
    ) values (
      entitlement, 'activate', 'system', 'V2 Codistan MPIN tester premium refresh', null, 'active', now()
    );
  else
    insert into entitlement_events(
      entitlement_id, action, actor_type, reason, previous_status, next_status, created_at
    ) values (
      entitlement, 'activate', 'system', 'V2 Codistan MPIN tester premium refresh', null, 'active', now()
    );
  end if;

  -- Grants are immutable except revoked_at. Renew by revoke-then-insert, never UPDATE expires_at.
  update v2_assessment_pilot_grants g
     set revoked_at = now()
    from tmp_versions v
   where g.assessment_version_id = v.assessment_version_id
     and g.user_id = mpin_user
     and g.revoked_at is null
     and g.expires_at <= now();

  insert into v2_assessment_pilot_grants(assessment_version_id, user_id, expires_at)
  select v.assessment_version_id, mpin_user, now() + interval '30 days'
    from tmp_versions v
   where not exists (
     select 1 from v2_assessment_pilot_grants g
      where g.assessment_version_id = v.assessment_version_id
        and g.user_id = mpin_user
        and g.revoked_at is null
        and g.expires_at > now()
   );
end
$body$;

insert into v2_written_reviewer_grants(
  assessment_version_id, reviewer_id, granted_by, expires_at
)
select
  v.assessment_version_id,
  (select user_id from tmp_qa where alias = 'reviewer'),
  (select user_id from tmp_qa where alias = 'publisher'),
  now() + interval '30 days'
from tmp_versions v
where not exists (
  select 1 from v2_written_reviewer_grants g
   where g.assessment_version_id = v.assessment_version_id
     and g.reviewer_id = (select user_id from tmp_qa where alias = 'reviewer')
     and g.revoked_at is null
);

select json_build_object(
  'marketingVersion', (select assessment_version_id from tmp_versions where kind = 'marketing'),
  'interviewVersion', (select assessment_version_id from tmp_versions where kind = 'interview'),
  'approvals', (
    select count(*) from v2_assessment_editorial_approvals a
     where a.assessment_version_id in (select assessment_version_id from tmp_versions)
  ),
  'releases', (
    select count(*) from v2_assessment_pilot_releases r
     where r.assessment_version_id in (select assessment_version_id from tmp_versions)
       and r.withdrawn_at is null
  ),
  'learnerGrants', (
    select count(*) from v2_assessment_pilot_grants g
     where g.assessment_version_id in (select assessment_version_id from tmp_versions)
       and g.revoked_at is null
  ),
  'reviewerGrants', (
    select count(*) from v2_written_reviewer_grants g
     where g.assessment_version_id in (select assessment_version_id from tmp_versions)
       and g.revoked_at is null
  ),
  'mpinPhone', '+923123456789',
  'mpinUserId', (
    select u.id
      from users u
      join user_phone_identities ph on ph.user_id = u.id
     where ph.phone_normalized = '+923123456789'
       and u.status = 'active'
     order by u.created_at desc
     limit 1
  ),
  'mpinHasMarketingAccess', (
    select v2_has_pilot_access(u.id, (select assessment_version_id from tmp_versions where kind = 'marketing'))
      from users u
      join user_phone_identities ph on ph.user_id = u.id
     where ph.phone_normalized = '+923123456789'
       and u.status = 'active'
     order by u.created_at desc
     limit 1
  ),
  'mpinHasInterviewAccess', (
    select v2_has_pilot_access(u.id, (select assessment_version_id from tmp_versions where kind = 'interview'))
      from users u
      join user_phone_identities ph on ph.user_id = u.id
     where ph.phone_normalized = '+923123456789'
       and u.status = 'active'
     order by u.created_at desc
     limit 1
  )
) as receipt;

commit;
