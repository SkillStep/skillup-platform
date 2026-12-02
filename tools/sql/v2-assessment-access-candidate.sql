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

-- Separate append-only human approval attestations, before release insertion.
-- Only an authorized server-side editorial workflow may record an attestation.
-- The authenticated reviewer and actual source evidence must be verified there;
-- this function is not a substitute for editorial RBAC or independent review.
create table v2_assessment_editorial_approvals (
  assessment_version_id uuid not null references v2_module_assessment_versions(id) on delete restrict,
  review_kind text not null check (review_kind in ('subject', 'accessibility')),
  reviewer_id uuid not null references users(id) on delete restrict,
  approved_digest text not null check (approved_digest ~ '^[0-9a-f]{64} A withdrawal is one-way.
-- New authorization after withdrawal requires a separately reviewed version.
create function v2_protect_pilot_release() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if TG_OP = 'UPDATE' then
    if old.withdrawn_at is not null or new.withdrawn_at is null
      or (to_jsonb(new) - 'withdrawn_at') is distinct from (to_jsonb(old) - 'withdrawn_at') then
      raise exception 'Pilot release evidence cannot be rewritten' using errcode = '23514';
    end if;
    return new;
  end if;
  perform 1 from v2_module_assessment_versions where id = new.assessment_version_id for update;
  if new.withdrawn_at is not null or not exists (
    select 1 from v2_module_assessment_versions a
      where a.id = new.assessment_version_id and a.state = 'frozen'
        and a.content_digest = new.approved_digest
  ) or (select count(*) from users where status = 'active'
    and id in (new.subject_reviewer_id, new.accessibility_reviewer_id, new.publisher_id)) <> 3 then
    raise exception 'Pilot approval evidence unavailable' using errcode = '23514';
  end if;
  if not exists (
    select 1 from v2_assessment_editorial_approvals a where a.assessment_version_id = new.assessment_version_id
      and a.review_kind = 'subject' and a.reviewer_id = new.subject_reviewer_id
      and a.approved_digest = new.approved_digest and a.approved_at <= new.published_at
  ) or not exists (
    select 1 from v2_assessment_editorial_approvals a where a.assessment_version_id = new.assessment_version_id
      and a.review_kind = 'accessibility' and a.reviewer_id = new.accessibility_reviewer_id
      and a.approved_digest = new.approved_digest and a.approved_at <= new.published_at
  ) then
    raise exception 'Independent editorial approvals required' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_release_guard before insert or update on v2_assessment_pilot_releases
for each row execute function v2_protect_pilot_release();
revoke all on function v2_protect_pilot_release() from public;

-- Immutable grant identity, issuer and expiration. Revocation cannot be undone.
-- Renewal/retention requires separate product/security policy, not an UPDATE.
create function v2_protect_grant_revocation() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.revoked_at is not null or new.revoked_at is null
    or (to_jsonb(new) - 'revoked_at') is distinct from (to_jsonb(old) - 'revoked_at') then
    raise exception 'Pilot grant evidence cannot be rewritten' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_grant_guard before update on v2_assessment_pilot_grants
for each row execute function v2_protect_grant_revocation();
revoke all on function v2_protect_grant_revocation() from public;
),
  evidence_digest text not null check (evidence_digest ~ '^[0-9a-f]{64} A withdrawal is one-way.
-- New authorization after withdrawal requires a separately reviewed version.
create function v2_protect_pilot_release() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if TG_OP = 'UPDATE' then
    if old.withdrawn_at is not null or new.withdrawn_at is null
      or (to_jsonb(new) - 'withdrawn_at') is distinct from (to_jsonb(old) - 'withdrawn_at') then
      raise exception 'Pilot release evidence cannot be rewritten' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.withdrawn_at is not null or not exists (
    select 1 from v2_module_assessment_versions a
      where a.id = new.assessment_version_id and a.state = 'frozen'
        and a.content_digest = new.approved_digest
  ) or (select count(*) from users where status = 'active'
    and id in (new.subject_reviewer_id, new.accessibility_reviewer_id, new.publisher_id)) <> 3 then
    raise exception 'Pilot approval evidence unavailable' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_release_guard before insert or update on v2_assessment_pilot_releases
for each row execute function v2_protect_pilot_release();
revoke all on function v2_protect_pilot_release() from public;

-- Immutable grant identity, issuer and expiration. Revocation cannot be undone.
-- Renewal/retention requires separate product/security policy, not an UPDATE.
create function v2_protect_grant_revocation() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.revoked_at is not null or new.revoked_at is null
    or (to_jsonb(new) - 'revoked_at') is distinct from (to_jsonb(old) - 'revoked_at') then
    raise exception 'Pilot grant evidence cannot be rewritten' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_grant_guard before update on v2_assessment_pilot_grants
for each row execute function v2_protect_grant_revocation();
revoke all on function v2_protect_grant_revocation() from public;
),
  approved_at timestamptz not null default now(),
  primary key (assessment_version_id, review_kind),
  unique (assessment_version_id, reviewer_id)
);
revoke all on v2_assessment_editorial_approvals from public;

create function v2_record_editorial_approval(target_version uuid, kind text,
  authenticated_reviewer uuid, digest text, evidence text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $
declare
  previous v2_assessment_editorial_approvals%rowtype;
begin
  if kind is null or kind not in ('subject','accessibility') or digest is null
    or evidence is null or evidence !~ '^[0-9a-f]{64} A withdrawal is one-way.
-- New authorization after withdrawal requires a separately reviewed version.
create function v2_protect_pilot_release() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if TG_OP = 'UPDATE' then
    if old.withdrawn_at is not null or new.withdrawn_at is null
      or (to_jsonb(new) - 'withdrawn_at') is distinct from (to_jsonb(old) - 'withdrawn_at') then
      raise exception 'Pilot release evidence cannot be rewritten' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.withdrawn_at is not null or not exists (
    select 1 from v2_module_assessment_versions a
      where a.id = new.assessment_version_id and a.state = 'frozen'
        and a.content_digest = new.approved_digest
  ) or (select count(*) from users where status = 'active'
    and id in (new.subject_reviewer_id, new.accessibility_reviewer_id, new.publisher_id)) <> 3 then
    raise exception 'Pilot approval evidence unavailable' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_release_guard before insert or update on v2_assessment_pilot_releases
for each row execute function v2_protect_pilot_release();
revoke all on function v2_protect_pilot_release() from public;

-- Immutable grant identity, issuer and expiration. Revocation cannot be undone.
-- Renewal/retention requires separate product/security policy, not an UPDATE.
create function v2_protect_grant_revocation() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.revoked_at is not null or new.revoked_at is null
    or (to_jsonb(new) - 'revoked_at') is distinct from (to_jsonb(old) - 'revoked_at') then
    raise exception 'Pilot grant evidence cannot be rewritten' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_grant_guard before update on v2_assessment_pilot_grants
for each row execute function v2_protect_grant_revocation();
revoke all on function v2_protect_grant_revocation() from public;

    or not exists (select 1 from v2_module_assessment_versions a
      where a.id = target_version and a.state = 'frozen' and a.content_digest = digest)
    or not exists (select 1 from users u where u.id = authenticated_reviewer and u.status = 'active') then
    raise exception 'Editorial approval unavailable' using errcode = '42501';
  end if;
  -- Serialize approvals and release against the immutable version.
  perform 1 from v2_module_assessment_versions where id = target_version for update;
  select * into previous from v2_assessment_editorial_approvals
    where assessment_version_id = target_version and review_kind = kind;
  if found then
    if previous.reviewer_id <> authenticated_reviewer or previous.approved_digest <> digest
      or previous.evidence_digest <> evidence then
      raise exception 'Editorial approval conflict' using errcode = '23505';
    end if;
    return target_version;
  end if;
  if exists (select 1 from v2_assessment_pilot_releases where assessment_version_id = target_version) then
    raise exception 'Editorial approval already closed' using errcode = '55000';
  end if;
  insert into v2_assessment_editorial_approvals(assessment_version_id, review_kind, reviewer_id,
    approved_digest, evidence_digest)
    values (target_version, kind, authenticated_reviewer, digest, evidence);
  return target_version;
end;
$;
create trigger v2_editorial_approval_immutable before update or delete on v2_assessment_editorial_approvals
for each row execute function v2_reject_evidence_update();
revoke all on function v2_record_editorial_approval(uuid,text,uuid,text,text) from public;

-- Approval evidence must be tied to a frozen digest. A withdrawal is one-way.
-- New authorization after withdrawal requires a separately reviewed version.
create function v2_protect_pilot_release() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if TG_OP = 'UPDATE' then
    if old.withdrawn_at is not null or new.withdrawn_at is null
      or (to_jsonb(new) - 'withdrawn_at') is distinct from (to_jsonb(old) - 'withdrawn_at') then
      raise exception 'Pilot release evidence cannot be rewritten' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.withdrawn_at is not null or not exists (
    select 1 from v2_module_assessment_versions a
      where a.id = new.assessment_version_id and a.state = 'frozen'
        and a.content_digest = new.approved_digest
  ) or (select count(*) from users where status = 'active'
    and id in (new.subject_reviewer_id, new.accessibility_reviewer_id, new.publisher_id)) <> 3 then
    raise exception 'Pilot approval evidence unavailable' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_release_guard before insert or update on v2_assessment_pilot_releases
for each row execute function v2_protect_pilot_release();
revoke all on function v2_protect_pilot_release() from public;

-- Immutable grant identity, issuer and expiration. Revocation cannot be undone.
-- Renewal/retention requires separate product/security policy, not an UPDATE.
create function v2_protect_grant_revocation() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.revoked_at is not null or new.revoked_at is null
    or (to_jsonb(new) - 'revoked_at') is distinct from (to_jsonb(old) - 'revoked_at') then
    raise exception 'Pilot grant evidence cannot be rewritten' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_pilot_grant_guard before update on v2_assessment_pilot_grants
for each row execute function v2_protect_grant_revocation();
revoke all on function v2_protect_grant_revocation() from public;
