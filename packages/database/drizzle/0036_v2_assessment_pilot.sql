-- V2 candidate, intentionally NOT registered in Drizzle's migration journal.
-- Apply only inside the disposable CI transaction until #309 and schema review.
-- No V1 table ALTER, UPDATE, DELETE, reward writes, or certificate writes.

create table v2_module_assessment_versions (
  id uuid primary key default gen_random_uuid(),
  module_version_id uuid not null references learning_module_versions(id) on delete restrict,
  version integer not null check (version > 0),
  policy_version text not null check (char_length(policy_version) between 1 and 128),
  pass_percent integer not null default 70 check (pass_percent = 70),
  max_points integer not null check (max_points between 150 and 5000),
  state text not null default 'draft' check (state in ('draft', 'frozen')),
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique (module_version_id, version)
);

create table v2_assessment_items (
  id uuid primary key default gen_random_uuid(),
  assessment_version_id uuid not null
    references v2_module_assessment_versions(id) on delete restrict,
  ordinal integer not null check (ordinal between 0 and 199),
  response_type text not null check (response_type in ('choice', 'numeric', 'written')),
  max_points integer not null,
  public_payload jsonb not null check (jsonb_typeof(public_payload) = 'object'),
  unique (assessment_version_id, ordinal),
  unique (id, assessment_version_id, max_points),
  check ((response_type = 'choice' and max_points = 10)
    or (response_type in ('numeric', 'written') and max_points = 25))
);

-- Separate private evaluator; NEVER include this relation in public DTOs.
create table v2_assessment_item_evaluators (
  item_id uuid primary key references v2_assessment_items(id) on delete cascade,
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  private_evaluation jsonb not null
    check (jsonb_typeof(private_evaluation) = 'object' and private_evaluation <> '{}'::jsonb)
);

-- Row locks serialize draft edits with freezing. Frozen does NOT mean published,
-- entitled, independently approved or eligible for certificates.
create function v2_protect_assessment_version() returns trigger language plpgsql as $$
declare
  item_count integer;
  choice_count integer;
  practical_count integer;
  total integer;
  missing_count integer;
begin
  if TG_OP = 'INSERT' then
    if new.state <> 'draft' then
      raise exception 'V2 assessment must start as draft' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.state = 'frozen' then
    raise exception 'Frozen assessment is immutable' using errcode = '23514';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  if new.state = 'frozen' then
    select count(*), count(*) filter (where i.response_type = 'choice'),
      count(*) filter (where i.response_type in ('numeric', 'written')),
      coalesce(sum(i.max_points), 0), count(*) filter (where e.item_id is null)
      into item_count, choice_count, practical_count, total, missing_count
      from v2_assessment_items i left join v2_assessment_item_evaluators e on e.item_id = i.id
      where i.assessment_version_id = old.id;
    if item_count < 12 or choice_count < 10 or practical_count < 2
      or total <> new.max_points or missing_count <> 0
      or new.id <> old.id or new.module_version_id <> old.module_version_id then
      raise exception 'Incomplete V2 freeze manifest' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger v2_assessment_version_guard
before insert or update or delete on v2_module_assessment_versions
for each row execute function v2_protect_assessment_version();

create function v2_protect_assessment_item() returns trigger language plpgsql as $$
declare
  owner_id uuid;
  owner_state text;
begin
  if TG_OP = 'UPDATE' and (new.id <> old.id or new.assessment_version_id <> old.assessment_version_id) then
    raise exception 'V2 item identity cannot change' using errcode = '23514';
  end if;
  if TG_OP = 'DELETE' then owner_id := old.assessment_version_id;
  else owner_id := new.assessment_version_id; end if;
  select state into owner_state from v2_module_assessment_versions where id = owner_id for update;
  if owner_state is distinct from 'draft' then
    raise exception 'V2 item belongs to a nondraft assessment' using errcode = '23514';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger v2_assessment_item_guard
before insert or update or delete on v2_assessment_items
for each row execute function v2_protect_assessment_item();

create function v2_protect_item_evaluator() returns trigger language plpgsql as $$
declare
  owner_item uuid;
  owner_state text;
begin
  if TG_OP = 'UPDATE' and new.item_id <> old.item_id then
    raise exception 'V2 evaluator identity cannot change' using errcode = '23514';
  end if;
  if TG_OP = 'DELETE' then owner_item := old.item_id;
  else owner_item := new.item_id; end if;
  select a.state into owner_state
    from v2_assessment_items i join v2_module_assessment_versions a on a.id = i.assessment_version_id
    where i.id = owner_item for update of a;
  if owner_state is distinct from 'draft' then
    -- During a draft item cascade, the parent item has already disappeared.
    if TG_OP = 'DELETE' and owner_state is null then return old; end if;
    raise exception 'V2 evaluator belongs to a nondraft assessment' using errcode = '23514';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger v2_assessment_evaluator_guard
before insert or update or delete on v2_assessment_item_evaluators
for each row execute function v2_protect_item_evaluator();

create table v2_assessment_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  assessment_version_id uuid not null
    references v2_module_assessment_versions(id) on delete restrict,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (id, assessment_version_id),
  check (expires_at > started_at)
);

create index v2_assessment_sessions_user on v2_assessment_sessions(user_id, started_at);

create function v2_require_frozen_assessment() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from v2_module_assessment_versions
      where id = new.assessment_version_id and state = 'frozen') then
    raise exception 'V2 session requires frozen definition' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger v2_assessment_session_guard before insert on v2_assessment_sessions
for each row execute function v2_require_frozen_assessment();

-- Submission is append-only; pending is represented by no settlement.
-- Service integration must lock owned sessions, check access and expiry, enforce retries,
-- generate request hashes server-side, and compare payload on idempotent replay.
create table v2_assessment_attempts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  assessment_version_id uuid not null,
  item_id uuid not null,
  attempt_number integer not null check (attempt_number between 1 and 20),
  idempotency_key uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  private_response jsonb not null check (jsonb_typeof(private_response) = 'object'),
  max_points integer not null check (max_points in (10, 25)),
  submitted_at timestamptz not null default now(),
  unique (session_id, idempotency_key),
  unique (session_id, item_id, attempt_number),
  unique (id, max_points),
  foreign key (session_id, assessment_version_id)
    references v2_assessment_sessions(id, assessment_version_id) on delete cascade,
  foreign key (item_id, assessment_version_id, max_points)
    references v2_assessment_items(id, assessment_version_id, max_points) on delete restrict
);

-- Exactly one final settlement per attempt, with bounded points. Human overrides
-- require a separate, reviewed adjudication design; do not overwrite settlements.
create table v2_assessment_settlements (
  attempt_id uuid primary key,
  max_points integer not null,
  awarded_points integer not null check (awarded_points >= 0 and awarded_points <= max_points),
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  settled_at timestamptz not null default now(),
  foreign key (attempt_id, max_points)
    references v2_assessment_attempts(id, max_points) on delete cascade
);

create function v2_reject_evidence_update() returns trigger language plpgsql as $$
begin
  raise exception 'V2 evidence is append-only' using errcode = '23514';
end;
$$;
create trigger v2_session_immutable before update on v2_assessment_sessions
for each row execute function v2_reject_evidence_update();
create trigger v2_attempt_immutable before update on v2_assessment_attempts
for each row execute function v2_reject_evidence_update();
create trigger v2_settlement_immutable before update on v2_assessment_settlements
for each row execute function v2_reject_evidence_update();

-- Internal aggregate only, not a user-facing authorization decision.
-- Retry credit is MAX per item, never SUM of attempts. Pending cannot pass.
create view v2_assessment_session_scores as
with per_item as (
  select a.session_id, a.item_id, max(s.awarded_points) as best_points,
    count(*) filter (where s.attempt_id is null) as pending
  from v2_assessment_attempts a
  left join v2_assessment_settlements s on s.attempt_id = a.id
  group by a.session_id, a.item_id
), totals as (
  select session_id, coalesce(sum(best_points), 0) as earned,
    count(best_points) as scored_items, sum(pending) as pending_attempts
  from per_item group by session_id
)
select s.id as session_id, a.max_points as maximum,
  coalesce(t.earned, 0) as earned,
  coalesce(t.pending_attempts, 0) as pending_attempts,
  (coalesce(t.scored_items, 0) = (select count(*) from v2_assessment_items i
    where i.assessment_version_id = a.id)
    and coalesce(t.pending_attempts, 0) = 0) as complete,
  case when coalesce(t.scored_items, 0) = (select count(*) from v2_assessment_items i
    where i.assessment_version_id = a.id) and coalesce(t.pending_attempts, 0) = 0
    then t.earned * 100 >= a.max_points * a.pass_percent else null end as passed
from v2_assessment_sessions s
join v2_module_assessment_versions a on a.id = s.assessment_version_id
left join totals t on t.session_id = s.id;

-- Explicit defense against inherited PUBLIC defaults; no runtime roles granted here.
revoke all on v2_module_assessment_versions, v2_assessment_items,
  v2_assessment_item_evaluators, v2_assessment_sessions, v2_assessment_attempts,
  v2_assessment_settlements, v2_assessment_session_scores from public;
revoke all on function v2_protect_assessment_version() from public;
revoke all on function v2_protect_assessment_item() from public;
revoke all on function v2_protect_item_evaluator() from public;
revoke all on function v2_require_frozen_assessment() from public;
revoke all on function v2_reject_evidence_update() from public;

--> statement-breakpoint
-- Internal candidate only. Caller must resolve live publication, withdrawal,
-- entitlement and authenticated identity in the SAME transaction before calling.
-- Never grant to browser/learner roles. No V1 writes, grading or reward issuance.
create function v2_record_submission(
  actor_id uuid, target_session uuid, target_item uuid,
  request_key uuid, response_payload jsonb
) returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  session_row v2_assessment_sessions%rowtype;
  item_row v2_assessment_items%rowtype;
  previous v2_assessment_attempts%rowtype;
  next_number integer;
  payload_hash text;
  result_id uuid;
begin
  if actor_id is null or target_session is null or target_item is null or request_key is null
    or response_payload is null or jsonb_typeof(response_payload) <> 'object'
    or octet_length(response_payload::text) > 32768 then
    raise exception 'Invalid assessment submission' using errcode = '22023';
  end if;
  select * into session_row from v2_assessment_sessions
    where id = target_session and user_id = actor_id for update;
  if not found or session_row.expires_at <= clock_timestamp() then
    raise exception 'Assessment session unavailable' using errcode = '42501';
  end if;
  select * into item_row from v2_assessment_items
    where id = target_item and assessment_version_id = session_row.assessment_version_id;
  if not found then
    raise exception 'Assessment item unavailable' using errcode = '42501';
  end if;
  payload_hash := encode(sha256(convert_to(response_payload::text, 'UTF8')), 'hex');
  select * into previous from v2_assessment_attempts
    where session_id = target_session and idempotency_key = request_key;
  if found then
    if previous.item_id <> target_item or previous.request_hash <> payload_hash
      or previous.private_response <> response_payload then
      raise exception 'Idempotency conflict' using errcode = '23505';
    end if;
    return previous.id;
  end if;
  if exists (
    select 1 from v2_assessment_attempts a
    left join v2_assessment_settlements s on s.attempt_id = a.id
    where a.session_id = target_session and a.item_id = target_item and s.attempt_id is null
  ) then
    raise exception 'Assessment item evaluation pending' using errcode = '55000';
  end if;
  select coalesce(max(attempt_number), 0) + 1 into next_number
    from v2_assessment_attempts where session_id = target_session and item_id = target_item;
  if next_number > 20 then
    raise exception 'Assessment retry limit reached' using errcode = '23514';
  end if;
  insert into v2_assessment_attempts(session_id, assessment_version_id, item_id,
    attempt_number, idempotency_key, request_hash, private_response, max_points)
    values (target_session, session_row.assessment_version_id, target_item,
      next_number, request_key, payload_hash, response_payload, item_row.max_points)
    returning id into result_id;
  return result_id;
end;
$$;

revoke all on function v2_record_submission(uuid, uuid, uuid, uuid, jsonb) from public;

--> statement-breakpoint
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

-- Independent editorial attestations tied to immutable assessment content.
-- Actor identity must come from authenticated server context, never a request body.
create table v2_assessment_editorial_approvals (
  assessment_version_id uuid not null references v2_module_assessment_versions(id) on delete restrict,
  review_kind text not null check (review_kind in ('subject', 'accessibility')),
  reviewer_id uuid not null references users(id) on delete restrict,
  approved_digest text not null check (approved_digest ~ '^[0-9a-f]{64}$'),
  evidence_digest text not null check (evidence_digest ~ '^[0-9a-f]{64}$'),
  approved_at timestamptz not null default now(),
  primary key (assessment_version_id, review_kind),
  unique (assessment_version_id, reviewer_id)
);
revoke all on v2_assessment_editorial_approvals from public;

create function v2_has_editorial_role(actor uuid, required_role text)
returns boolean language sql volatile security invoker set search_path = public, pg_temp as $$
  select exists (
    select 1 from admin_principals p
    join admin_role_assignments r on r.user_id = p.user_id
    join users u on u.id = p.user_id
    where p.user_id = actor and p.status = 'active' and u.status = 'active'
      and r.role::text = required_role and r.revoked_at is null
      and (r.expires_at is null or r.expires_at > statement_timestamp())
      and required_role in ('content_reviewer', 'publisher', 'security_admin')
  );
$$;
revoke all on function v2_has_editorial_role(uuid,text) from public;

create function v2_record_editorial_approval(target_version uuid, kind text,
  authenticated_reviewer uuid, digest text, evidence text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  previous v2_assessment_editorial_approvals%rowtype;
begin
  if kind is null or kind not in ('subject','accessibility') or digest is null
    or evidence is null or evidence !~ '^[0-9a-f]{64}$'
    or not v2_has_editorial_role(authenticated_reviewer, 'content_reviewer')
    or not exists (select 1 from v2_module_assessment_versions a
      where a.id = target_version and a.state = 'frozen' and a.content_digest = digest) then
    raise exception 'Editorial approval unavailable' using errcode = '42501';
  end if;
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
$$;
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
  perform 1 from v2_module_assessment_versions where id = new.assessment_version_id for update;
  if new.withdrawn_at is not null or not exists (
    select 1 from v2_module_assessment_versions a
      where a.id = new.assessment_version_id and a.state = 'frozen'
        and a.content_digest = new.approved_digest
  ) or (select count(*) from users where status = 'active'
    and id in (new.subject_reviewer_id, new.accessibility_reviewer_id, new.publisher_id)) <> 3 then
    raise exception 'Pilot approval evidence unavailable' using errcode = '23514';
  end if;
  if not v2_has_editorial_role(new.publisher_id, 'publisher')
    or not v2_has_editorial_role(new.subject_reviewer_id, 'content_reviewer')
    or not v2_has_editorial_role(new.accessibility_reviewer_id, 'content_reviewer')
    or not exists (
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

--> statement-breakpoint
-- Candidate only: canonical module selection, version-pinned session and guarded resume.
-- Restrictive pilot lifetime is 60 minutes; final expiry/retry policy requires approval.
create function v2_start_or_resume_pilot(actor_id uuid, canonical_module_id uuid, requested_locale text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  existing_id uuid;
  existing_version uuid;
  selected_version uuid;
begin
  if actor_id is null or canonical_module_id is null
    or requested_locale is null or requested_locale not in ('en', 'ur') then
    raise exception 'Assessment unavailable' using errcode = '42501';
  end if;
  -- Serialize starts for this learner. Call at READ COMMITTED, or retry a
  -- serialization failure; API never trusts client-provided version IDs.
  perform 1 from users where id = actor_id and status = 'active' for update;
  if not found then raise exception 'Assessment unavailable' using errcode = '42501'; end if;
  select s.id, s.assessment_version_id into existing_id, existing_version
    from v2_assessment_sessions s
    join v2_module_assessment_versions a on a.id = s.assessment_version_id
    join learning_module_versions mv on mv.id = a.module_version_id
    where s.user_id = actor_id and mv.module_id = canonical_module_id
      and mv.locale = requested_locale and s.expires_at > clock_timestamp()
    order by s.started_at desc, s.id desc limit 1;
  if found then
    if not v2_has_pilot_access(actor_id, existing_version) then
      raise exception 'Assessment unavailable' using errcode = '42501';
    end if;
    return existing_id;
  end if;
  select a.id into selected_version
    from v2_module_assessment_versions a
    join learning_module_versions mv on mv.id = a.module_version_id
    where mv.module_id = canonical_module_id and mv.locale = requested_locale
      and v2_has_pilot_access(actor_id, a.id)
    order by mv.version desc, a.version desc, a.id desc limit 1;
  if not found then raise exception 'Assessment unavailable' using errcode = '42501'; end if;
  insert into v2_assessment_sessions(user_id, assessment_version_id, started_at, expires_at)
    values (actor_id, selected_version, clock_timestamp(), clock_timestamp() + interval '1 hour')
    returning id into existing_id;
  return existing_id;
end;
$$;

-- No evaluator joins, raw responses, answer keys, rubric internals or reward writes.
create function v2_read_pilot_session(actor_id uuid, target_session uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  session_row v2_assessment_sessions%rowtype;
  result jsonb;
begin
  select * into session_row from v2_assessment_sessions
    where id = target_session and user_id = actor_id and expires_at > clock_timestamp();
  if not found or not v2_has_pilot_access(actor_id, session_row.assessment_version_id) then
    raise exception 'Assessment unavailable' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'sessionId', session_row.id,
    'assessmentVersionId', session_row.assessment_version_id,
    'expiresAt', session_row.expires_at,
    'maximum', sc.maximum, 'earned', sc.earned, 'complete', sc.complete, 'passed', sc.passed,
    'pendingAttempts', sc.pending_attempts,
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'itemId', i.id, 'ordinal', i.ordinal, 'definition', i.public_payload,
        'attemptsUsed', (select count(*) from v2_assessment_attempts a
          where a.session_id = session_row.id and a.item_id = i.id),
        'bestPoints', (select max(st.awarded_points) from v2_assessment_attempts a
          join v2_assessment_settlements st on st.attempt_id = a.id
          where a.session_id = session_row.id and a.item_id = i.id),
        'pending', exists (select 1 from v2_assessment_attempts a
          left join v2_assessment_settlements st on st.attempt_id = a.id
          where a.session_id = session_row.id and a.item_id = i.id and st.attempt_id is null)
      ) order by i.ordinal), '[]'::jsonb)
      from v2_assessment_items i where i.assessment_version_id = session_row.assessment_version_id
    )
  ) into result from v2_assessment_session_scores sc where sc.session_id = session_row.id;
  return result;
end;
$$;
revoke all on function v2_start_or_resume_pilot(uuid, uuid, text) from public;
revoke all on function v2_read_pilot_session(uuid, uuid) from public;

--> statement-breakpoint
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

--> statement-breakpoint
-- Candidate only: no live worker registration, privileges or provider calls.
-- Store only attempt references, pinned revisions and lease metadata.
create table v2_written_grade_jobs (
  attempt_id uuid primary key references v2_assessment_attempts(id) on delete cascade,
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  model_revision text not null check (char_length(model_revision) between 1 and 128),
  state text not null default 'queued' check (state in ('queued', 'leased', 'review', 'exhausted')),
  claim_count integer not null default 0 check (claim_count between 0 and 3),
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((state = 'leased' and lease_token is not null and lease_until is not null)
    or (state <> 'leased' and lease_token is null and lease_until is null))
);
revoke all on v2_written_grade_jobs from public;

create function v2_enqueue_written_job(target_attempt uuid, model_revision_value text)
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target record;
  existing v2_written_grade_jobs%rowtype;
begin
  if target_attempt is null or model_revision_value is null
    or model_revision_value !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$' then
    raise exception 'Invalid written job' using errcode = '22023';
  end if;
  select a.id, a.assessment_version_id, s.user_id, i.response_type, e.evaluator_version
    into target from v2_assessment_attempts a
    join v2_assessment_sessions s on s.id = a.session_id
    join v2_assessment_items i on i.id = a.item_id
    join v2_assessment_item_evaluators e on e.item_id = i.id
    where a.id = target_attempt for update of a;
  if not found or target.response_type <> 'written'
    or not v2_has_pilot_access(target.user_id, target.assessment_version_id) then
    raise exception 'Written job unavailable' using errcode = '42501';
  end if;
  select * into existing from v2_written_grade_jobs where attempt_id = target_attempt;
  if found then
    if existing.model_revision <> model_revision_value
      or existing.evaluator_version <> target.evaluator_version then
      raise exception 'Written job conflict' using errcode = '23505';
    end if;
    return target_attempt;
  end if;
  if exists (select 1 from v2_assessment_settlements where attempt_id = target_attempt)
    or exists (select 1 from v2_written_grade_candidates where attempt_id = target_attempt) then
    raise exception 'Written job already evaluated' using errcode = '55000';
  end if;
  -- Manual-only staging UAT never leases or sends learner data to a provider.
  insert into v2_written_grade_jobs(attempt_id, evaluator_version, model_revision, state)
    values (target_attempt, target.evaluator_version, model_revision_value,
      case when model_revision_value = 'manual-review-only' then 'exhausted' else 'queued' end);
  return target_attempt;
end;
$$;

-- Claim returns identifiers only, not learner answers, prompts or rubric material.
create function v2_claim_written_job(lease_seconds integer)
returns table(attempt_id uuid, evaluator_version text, model_revision text, lease_token uuid)
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target uuid;
begin
  if lease_seconds is null or lease_seconds not between 10 and 300 then
    raise exception 'Invalid lease duration' using errcode = '22023';
  end if;
  -- An expired final lease cannot be retried indefinitely.
  update v2_written_grade_jobs q set state = 'exhausted', lease_token = null, lease_until = null
    where q.state = 'leased' and q.lease_until <= clock_timestamp() and q.claim_count >= 3;
  select q.attempt_id into target from v2_written_grade_jobs q
    join v2_assessment_attempts a on a.id = q.attempt_id
    join v2_assessment_sessions s on s.id = a.session_id
    where (q.state = 'queued' or (q.state = 'leased' and q.lease_until <= clock_timestamp()))
      and q.claim_count < 3 and v2_has_pilot_access(s.user_id, a.assessment_version_id)
      and not exists (select 1 from v2_assessment_settlements z where z.attempt_id = q.attempt_id)
      and not exists (select 1 from v2_written_grade_candidates c where c.attempt_id = q.attempt_id)
    order by q.created_at, q.attempt_id limit 1 for update of q skip locked;
  if not found then return; end if;
  return query update v2_written_grade_jobs q
    set state = 'leased', claim_count = q.claim_count + 1,
      lease_token = gen_random_uuid(), lease_until = clock_timestamp() + make_interval(secs => lease_seconds)
    where q.attempt_id = target
    returning q.attempt_id, q.evaluator_version, q.model_revision, q.lease_token;
end;
$$;

-- A stale or revoked lease cannot record evidence. Completion is advisory only.
create function v2_complete_written_job(target_attempt uuid, token uuid, scores integer[])
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  job v2_written_grade_jobs%rowtype;
  allowed boolean;
begin
  -- Lock attempt first, consistent with enqueue and candidate recording.
  select v2_has_pilot_access(s.user_id, a.assessment_version_id) into allowed
    from v2_assessment_attempts a join v2_assessment_sessions s on s.id = a.session_id
    where a.id = target_attempt for update of a;
  if allowed is distinct from true then
    raise exception 'Written job unavailable' using errcode = '42501';
  end if;
  select * into job from v2_written_grade_jobs where attempt_id = target_attempt for update;
  if not found or job.state <> 'leased' or token is null
    or job.lease_token <> token or job.lease_until <= clock_timestamp() then
    raise exception 'Written lease unavailable' using errcode = '42501';
  end if;
  perform v2_record_written_candidate(target_attempt, job.evaluator_version, job.model_revision, scores);
  update v2_written_grade_jobs set state = 'review', lease_token = null, lease_until = null
    where attempt_id = target_attempt;
  return target_attempt;
end;
$$;
revoke all on function v2_enqueue_written_job(uuid, text) from public;
revoke all on function v2_claim_written_job(integer) from public;
revoke all on function v2_complete_written_job(uuid, uuid, integer[]) from public;

-- Only the current lease holder may fail a job. No error body or learner text stored.
create function v2_fail_written_job(target_attempt uuid, token uuid, retryable boolean)
returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  job v2_written_grade_jobs%rowtype;
  allowed boolean;
  next_state text;
begin
  select v2_has_pilot_access(s.user_id, a.assessment_version_id) into allowed
    from v2_assessment_attempts a join v2_assessment_sessions s on s.id = a.session_id
    where a.id = target_attempt for update of a;
  if allowed is distinct from true then
    raise exception 'Written job unavailable' using errcode = '42501';
  end if;
  select * into job from v2_written_grade_jobs where attempt_id = target_attempt for update;
  if not found or job.state <> 'leased' or token is null or retryable is null
    or job.lease_token <> token or job.lease_until <= clock_timestamp() then
    raise exception 'Written lease unavailable' using errcode = '42501';
  end if;
  next_state := case when retryable and job.claim_count < 3 then 'queued' else 'exhausted' end;
  update v2_written_grade_jobs set state = next_state, lease_token = null, lease_until = null
    where attempt_id = target_attempt;
  return next_state;
end;
$$;
revoke all on function v2_fail_written_job(uuid, uuid, boolean) from public;

-- Restricted dispatch facade. Candidate only; no role assignments at migration.
-- Production ownership requires a dedicated non-login, non-superuser owner and
-- verified non-writable schemas. Worker gets EXECUTE only, never raw tables.
create function v2_worker_claim(lease_seconds integer)
returns table(attempt_id uuid, evaluator_version text, model_revision text, lease_token uuid)
language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  select * from public.v2_claim_written_job(lease_seconds);
$$;
create function v2_worker_complete(target_attempt uuid, token uuid, scores integer[])
returns uuid language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  select public.v2_complete_written_job(target_attempt, token, scores);
$$;
create function v2_worker_fail(target_attempt uuid, token uuid, retryable boolean)
returns text language sql security definer set search_path = pg_catalog, public, pg_temp as $$
  select public.v2_fail_written_job(target_attempt, token, retryable);
$$;
revoke all on function v2_worker_claim(integer) from public;
revoke all on function v2_worker_complete(uuid, uuid, integer[]) from public;
revoke all on function v2_worker_fail(uuid, uuid, boolean) from public;

--> statement-breakpoint
-- Candidate only: explicit human review grant and append-only settlement evidence.
-- No grants are created by migration. No live endpoint or worker can call this.
-- Future deployment must authenticate reviewer identity and restrict DB roles.
create table v2_written_reviewer_grants (
  assessment_version_id uuid not null references v2_assessment_pilot_releases(assessment_version_id) on delete restrict,
  reviewer_id uuid not null references users(id) on delete restrict,
  granted_by uuid not null references users(id) on delete restrict,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (assessment_version_id, reviewer_id),
  check (reviewer_id <> granted_by),
  check (expires_at > granted_at),
  check (revoked_at is null or revoked_at >= granted_at)
);

create table v2_written_human_reviews (
  attempt_id uuid primary key references v2_assessment_attempts(id) on delete cascade,
  reviewer_id uuid not null references users(id) on delete restrict,
  evaluator_version text not null check (char_length(evaluator_version) between 1 and 128),
  accuracy integer not null check (accuracy between 0 and 5),
  reasoning integer not null check (reasoning between 0 and 5),
  completeness integer not null check (completeness between 0 and 5),
  practical_relevance integer not null check (practical_relevance between 0 and 5),
  clarity integer not null check (clarity between 0 and 5),
  awarded_points integer generated always as
    (accuracy + reasoning + completeness + practical_relevance + clarity) stored,
  review_mode text not null check (review_mode in ('advisory_review', 'manual_fallback')),
  reviewed_at timestamptz not null default clock_timestamp()
);
create trigger v2_written_human_review_immutable before update on v2_written_human_reviews
for each row execute function v2_reject_evidence_update();
revoke all on v2_written_reviewer_grants, v2_written_human_reviews from public;

create function v2_settle_written_review(target_attempt uuid, authenticated_reviewer uuid,
  expected_version text, scores integer[])
returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  target record;
  previous v2_written_human_reviews%rowtype;
  job v2_written_grade_jobs%rowtype;
  total integer;
  mode text;
begin
  if target_attempt is null or authenticated_reviewer is null or expected_version is null
    or scores is null or array_ndims(scores) is distinct from 1
    or array_lower(scores, 1) is distinct from 1 or cardinality(scores) <> 5
    or exists (select 1 from unnest(scores) as score where score is null or score not between 0 and 5) then
    raise exception 'Invalid human review' using errcode = '22023';
  end if;
  -- Same attempt-then-job lock order as worker completion.
  select a.id, a.assessment_version_id, a.max_points, s.user_id,
    i.response_type, e.evaluator_version into target
    from v2_assessment_attempts a join v2_assessment_sessions s on s.id = a.session_id
    join v2_assessment_items i on i.id = a.item_id
    join v2_assessment_item_evaluators e on e.item_id = i.id
    where a.id = target_attempt for update of a;
  if not found or target.response_type <> 'written' or target.max_points <> 25
    or target.evaluator_version <> expected_version
    or target.user_id = authenticated_reviewer
    or not v2_has_pilot_access(target.user_id, target.assessment_version_id)
    or not exists (
      select 1 from v2_written_reviewer_grants g
      join v2_assessment_pilot_releases r on r.assessment_version_id = g.assessment_version_id
      join users u on u.id = g.reviewer_id
      join users issuer on issuer.id = g.granted_by
      where g.assessment_version_id = target.assessment_version_id
        and g.reviewer_id = authenticated_reviewer and g.granted_by = r.publisher_id
        and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
        and g.revoked_at is null and u.status = 'active' and issuer.status = 'active'
    ) then
    raise exception 'Human review unavailable' using errcode = '42501';
  end if;
  select * into previous from v2_written_human_reviews where attempt_id = target_attempt;
  if found then
    if previous.reviewer_id <> authenticated_reviewer or previous.evaluator_version <> expected_version
      or array[previous.accuracy, previous.reasoning, previous.completeness,
        previous.practical_relevance, previous.clarity] <> scores then
      raise exception 'Human review conflict' using errcode = '23505';
    end if;
    if not exists (select 1 from v2_assessment_settlements z where z.attempt_id = target_attempt
      and z.awarded_points = previous.awarded_points and z.evaluator_version = expected_version) then
      raise exception 'Review evidence inconsistent' using errcode = '55000';
    end if;
    return target_attempt;
  end if;
  select * into job from v2_written_grade_jobs where attempt_id = target_attempt for update;
  if not found or job.evaluator_version <> expected_version
    or job.state not in ('review', 'exhausted') then
    raise exception 'Human review not ready' using errcode = '55000';
  end if;
  if job.state = 'review' then
    if not exists (select 1 from v2_written_grade_candidates c
      where c.attempt_id = target_attempt and c.evaluator_version = expected_version
      and c.model_revision = job.model_revision) then
      raise exception 'Advisory evidence missing' using errcode = '55000';
    end if;
    mode := 'advisory_review';
  else
    mode := 'manual_fallback';
  end if;
  if exists (select 1 from v2_assessment_settlements where attempt_id = target_attempt) then
    raise exception 'Attempt already settled' using errcode = '55000';
  end if;
  insert into v2_written_human_reviews(attempt_id, reviewer_id, evaluator_version,
    accuracy, reasoning, completeness, practical_relevance, clarity, review_mode)
    values (target_attempt, authenticated_reviewer, expected_version,
      scores[1], scores[2], scores[3], scores[4], scores[5], mode)
    returning awarded_points into total;
  insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
    values (target_attempt, 25, total, expected_version);
  return target_attempt;
end;
$$;
revoke all on function v2_settle_written_review(uuid, uuid, text, integer[]) from public;

create function v2_require_reviewer_issuer() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if new.revoked_at is not null or not exists (
    select 1 from v2_assessment_pilot_releases r
      join users issuer on issuer.id = r.publisher_id
      join users reviewer on reviewer.id = new.reviewer_id
    where r.assessment_version_id = new.assessment_version_id
      and r.publisher_id = new.granted_by and r.withdrawn_at is null
      and r.published_at <= statement_timestamp()
      and issuer.status = 'active' and reviewer.status = 'active'
  ) then
    raise exception 'Reviewer grant issuer unavailable' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger v2_reviewer_grant_issuer_guard before insert on v2_written_reviewer_grants
for each row execute function v2_require_reviewer_issuer();
create trigger v2_reviewer_grant_revocation_guard before update on v2_written_reviewer_grants
for each row execute function v2_protect_grant_revocation();
revoke all on function v2_require_reviewer_issuer() from public;

-- Internal operational aggregate only: no learner identity, answer, rubric, model
-- transcript or item-level score. No production role is granted access here.
create function v2_pilot_operational_snapshot()
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'activeReleases', (select count(*) from v2_assessment_pilot_releases
      where withdrawn_at is null and published_at <= statement_timestamp()),
    'activeCohortGrants', (select count(*) from v2_assessment_pilot_grants g
      where v2_has_pilot_access(g.user_id, g.assessment_version_id)),
    'sessions', (select count(*) from v2_assessment_sessions),
    'completedSessions', (select count(*) from v2_assessment_session_scores where complete),
    'passedSessions', (select count(*) from v2_assessment_session_scores where passed),
    'pendingWritten', (select count(*) from v2_written_grade_jobs j
      where not exists (select 1 from v2_assessment_settlements s where s.attempt_id = j.attempt_id)),
    'manualFallback', (select count(*) from v2_written_grade_jobs j where j.state = 'exhausted'
      and not exists (select 1 from v2_assessment_settlements s where s.attempt_id = j.attempt_id)),
    'oldestPendingSeconds', (select coalesce(greatest(0,
      floor(extract(epoch from statement_timestamp() - min(j.created_at))))::bigint, 0)
      from v2_written_grade_jobs j
      where not exists (select 1 from v2_assessment_settlements s where s.attempt_id = j.attempt_id)),
    'orphanWrittenAttempts', (select count(*) from v2_assessment_attempts a
      join v2_assessment_items i on i.id = a.item_id
      where i.response_type = 'written'
      and not exists (select 1 from v2_written_grade_jobs j where j.attempt_id = a.id)
      and not exists (select 1 from v2_assessment_settlements s where s.attempt_id = a.id))
  );
$$;
revoke all on function v2_pilot_operational_snapshot() from public;

--> statement-breakpoint
-- Restricted reviewer candidate, no live role grants.
create function v2_reviewer_pending_jobs(actor uuid)
returns table(attempt_id uuid, evaluator_version text, review_mode text)
language sql volatile security invoker set search_path = public, pg_temp as $$
  select a.id, j.evaluator_version,
    case when j.state = 'review' then 'advisory_review' else 'manual_fallback' end
  from v2_written_grade_jobs j
  join v2_assessment_attempts a on a.id = j.attempt_id
  join v2_assessment_sessions s on s.id = a.session_id
  join v2_written_reviewer_grants g on g.assessment_version_id = a.assessment_version_id
  join v2_assessment_pilot_releases r on r.assessment_version_id = g.assessment_version_id
  join users u on u.id = g.reviewer_id
  join users issuer on issuer.id = g.granted_by
  where g.reviewer_id = actor and g.granted_by = r.publisher_id
    and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
    and g.revoked_at is null and u.status = 'active' and issuer.status = 'active'
    and s.user_id <> actor and v2_has_pilot_access(s.user_id, a.assessment_version_id)
    and j.state in ('review', 'exhausted')
    and not exists (select 1 from v2_assessment_settlements z where z.attempt_id = a.id)
  order by j.created_at, a.id limit 50;
$$;

create function v2_read_written_review(actor uuid, target_attempt uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  result jsonb;
begin
  -- Direct lookup, not restricted to the first page of the pending list.
  select jsonb_build_object(
    'attemptId', a.id, 'evaluatorVersion', j.evaluator_version,
    'reviewMode', case when j.state = 'review' then 'advisory_review' else 'manual_fallback' end,
    'prompt', i.public_payload->>'prompt',
    'response', a.private_response->>'value',
    'anchors', e.private_evaluation->'anchors',
    'reference', e.private_evaluation->>'reference'
  ) into result
  from v2_written_grade_jobs j
  join v2_assessment_attempts a on a.id = j.attempt_id
  join v2_assessment_sessions s on s.id = a.session_id
  join v2_assessment_items i on i.id = a.item_id
  join v2_assessment_item_evaluators e on e.item_id = i.id
  join v2_written_reviewer_grants g on g.assessment_version_id = a.assessment_version_id
  join v2_assessment_pilot_releases r on r.assessment_version_id = g.assessment_version_id
  join users u on u.id = g.reviewer_id
  join users issuer on issuer.id = g.granted_by
  where a.id = target_attempt and g.reviewer_id = actor and g.granted_by = r.publisher_id
    and g.granted_at <= clock_timestamp() and g.expires_at > clock_timestamp()
    and g.revoked_at is null and u.status = 'active' and issuer.status = 'active'
    and s.user_id <> actor and v2_has_pilot_access(s.user_id, a.assessment_version_id)
    and i.response_type = 'written' and j.evaluator_version = e.evaluator_version
    and j.state in ('review', 'exhausted')
    and not exists (select 1 from v2_assessment_settlements z where z.attempt_id = a.id);
  if result is null then
    raise exception 'Review unavailable' using errcode = '42501';
  end if;
  return result;
end;
$$;
revoke all on function v2_reviewer_pending_jobs(uuid) from public;
revoke all on function v2_read_written_review(uuid, uuid) from public;
