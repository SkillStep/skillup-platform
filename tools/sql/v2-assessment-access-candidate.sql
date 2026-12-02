-- V2 pilot access candidate: no publication or learner grants are inserted by migration.
-- Restricted server-side writes only; real human review and ACL checks remain release gates.
create table v2_assessment_pilot_releases (
  assessment_version_id uuid primary key references v2_module_assessment_versions(id) on delete restrict,
  approved_digest text not null check (approved_digest ~ '^[0-9a-f]{64}$'),
  subject_reviewer_id uuid not null references users(id) on delete restrict,
  accessibility_reviewer_id uuid not null references users(id) on delete restrict,
  publisher_id uuid not null references users(id) on delete restrict,
  published_at timestamptz not null,
  withdrawn_at timestamptz,
  check (subject_reviewer_id <> accessibility_reviewer_id
    and publisher_id <> subject_reviewer_id and publisher_id <> accessibility_reviewer_id),
  check (withdrawn_at is null or withdrawn_at >= published_at)
);
create table v2_assessment_pilot_grants (
  assessment_version_id uuid not null references v2_assessment_pilot_releases(assessment_version_id) on delete restrict,
  user_id uuid not null references users(id) on delete cascade,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (assessment_version_id, user_id),
  check (expires_at > granted_at),
  check (revoked_at is null or revoked_at >= granted_at)
);
revoke all on v2_assessment_pilot_releases, v2_assessment_pilot_grants from public;

-- Restrictive pilot policy: explicit cohort grant AND current paid entitlement.
-- Does not imply an approved general-release/free-learner policy.
create function v2_has_pilot_access(actor_id uuid, version_id uuid)
returns boolean language sql volatile security invoker set search_path = public, pg_temp as $$
  select exists (
    select 1 from v2_module_assessment_versions a
    join v2_assessment_pilot_releases r on r.assessment_version_id = a.id
    join v2_assessment_pilot_grants g on g.assessment_version_id = a.id
    join users u on u.id = g.user_id
    join learning_module_versions mv on mv.id = a.module_version_id
    join learning_modules m on m.id = mv.module_id
    join learning_path_versions pv on pv.id = mv.learning_path_version_id
    join learning_paths p on p.id = m.learning_path_id and p.id = pv.learning_path_id
    join skills sk on sk.id = p.skill_id
    where a.id = version_id and g.user_id = actor_id
      and a.state = 'frozen' and r.approved_digest = a.content_digest
      and r.published_at <= statement_timestamp() and r.withdrawn_at is null
      and g.granted_at <= statement_timestamp() and g.expires_at > statement_timestamp()
      and g.revoked_at is null and u.status = 'active'
      and mv.state = 'published' and mv.reviewed_at is not null
      and mv.published_at <= statement_timestamp()
      and pv.status = 'published' and pv.reviewed_at is not null
      and pv.published_at <= statement_timestamp()
      and p.status = 'published' and sk.status = 'published'
      and exists (
        select 1 from skill_versions sv where sv.skill_id = sk.id and sv.locale = mv.locale
          and sv.status = 'published' and sv.reviewed_at is not null
          and sv.published_at <= statement_timestamp()
      )
      and exists (
        select 1 from entitlements e where e.user_id = actor_id
          and e.status in ('active', 'grace') and e.revoked_at is null
          and e.starts_at <= statement_timestamp()
          and coalesce(e.grace_ends_at, e.ends_at) > statement_timestamp()
      )
  );
$$;
revoke all on function v2_has_pilot_access(uuid, uuid) from public;
