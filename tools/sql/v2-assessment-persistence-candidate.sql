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
