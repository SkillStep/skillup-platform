-- Expansion candidate: additive, separate from V1 and frozen V2 pilot.
-- Additive candidate for migration 0040. No activation, grants or legacy writes.
create table v2x_banks (
  id uuid primary key default gen_random_uuid(),
  module_version_id uuid not null references learning_module_versions(id) on delete restrict,
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  state text not null default 'draft' check (state in ('draft','frozen')),
  policy_version text not null check (policy_version = 'expansion-daily-v1'),
  unique (module_version_id, content_digest)
);
create table v2x_slots (
  bank_id uuid not null references v2x_banks(id) on delete restrict,
  slot_id text not null check (length(slot_id) between 1 and 128),
  ordinal integer not null check (ordinal between 0 and 14),
  response_type text not null check (response_type in ('choice','ordering','matching','numeric','written')),
  max_points integer not null,
  primary key (bank_id,slot_id),
  unique (bank_id,ordinal),
  unique (bank_id,slot_id,response_type,max_points),
  check ((response_type in ('choice','ordering','matching') and max_points=10)
      or (response_type in ('numeric','written') and max_points=25))
);
create table v2x_variants (
  bank_id uuid not null,
  slot_id text not null,
  variant_id text not null check (length(variant_id) between 1 and 128),
  variant_no integer not null check (variant_no between 0 and 11),
  response_type text not null,
  max_points integer not null,
  public_payload jsonb not null check (jsonb_typeof(public_payload)='object'
    and public_payload ?& array['type','points','versionId']
    and public_payload->>'type'=response_type
    and (public_payload->>'points')::integer=max_points
    and public_payload->>'versionId'=variant_id
    and not (public_payload ?| array['evaluation','privateEvaluation','correctOptionKeys','hint','explanation','reference'])),
  primary key (bank_id,slot_id,variant_id),
  unique (bank_id,slot_id,variant_no),
  unique (bank_id,variant_id),
  foreign key (bank_id,slot_id,response_type,max_points)
    references v2x_slots(bank_id,slot_id,response_type,max_points) on delete restrict
);
create table v2x_evaluators (
  bank_id uuid not null,
  slot_id text not null,
  variant_id text not null,
  evaluator_version text not null check (length(evaluator_version) between 1 and 128),
  private_payload jsonb not null check (jsonb_typeof(private_payload)='object'),
  hint text,
  primary key (bank_id,slot_id,variant_id),
  foreign key (bank_id,slot_id,variant_id)
    references v2x_variants(bank_id,slot_id,variant_id) on delete restrict
);
create function v2x_guard_bank() returns trigger language plpgsql as $$
begin
  if tg_op='INSERT' then
    if new.state <> 'draft' then raise exception 'Draft required' using errcode='23514'; end if;
    return new;
  end if;
  if old.state='frozen' then raise exception 'Frozen bank' using errcode='23514'; end if;
  if tg_op='DELETE' then return old; end if;
  if new.id<>old.id or new.module_version_id<>old.module_version_id
    or new.content_digest<>old.content_digest or new.policy_version<>old.policy_version then
    raise exception 'Immutable bank identity' using errcode='23514';
  end if;
  if new.state='frozen' and (
    (select count(*) from v2x_slots where bank_id=old.id) not between 12 and 15
    or (select count(*) from v2x_slots where bank_id=old.id and response_type='choice')<10
    or (select count(*) from v2x_slots where bank_id=old.id and response_type in ('numeric','written'))<2
    or exists (
      select 1 from v2x_slots s left join v2x_variants v
        on v.bank_id=s.bank_id and v.slot_id=s.slot_id
      left join v2x_evaluators e on e.bank_id=v.bank_id and e.slot_id=v.slot_id
        and e.variant_id=v.variant_id
      where s.bank_id=old.id group by s.slot_id,s.response_type
      having count(v.variant_id) <> count(e.variant_id)
        or count(v.variant_id) < case when s.response_type='written' then 1 else 3 end
        or (s.response_type='written' and count(v.variant_id)<>1)
        or min(v.variant_no)<>0 or max(v.variant_no)<>count(v.variant_id)-1
    )
  ) then raise exception 'Incomplete bank' using errcode='23514'; end if;
  return new;
end;
$$;
create trigger v2x_bank_guard before insert or update or delete on v2x_banks
for each row execute function v2x_guard_bank();
create function v2x_guard_child() returns trigger language plpgsql as $$
declare owner_id uuid; owner_state text;
begin
  if tg_op='DELETE' then owner_id:=old.bank_id; else owner_id:=new.bank_id; end if;
  if tg_op='UPDATE' and new.bank_id<>old.bank_id then
    raise exception 'Immutable bank identity' using errcode='23514';
  end if;
  select state into owner_state from v2x_banks where id=owner_id for update;
  if owner_state is distinct from 'draft' then raise exception 'Bank unavailable' using errcode='23514'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
create trigger v2x_slot_guard before insert or update or delete on v2x_slots
for each row execute function v2x_guard_child();
create trigger v2x_variant_guard before insert or update or delete on v2x_variants
for each row execute function v2x_guard_child();
create trigger v2x_evaluator_guard before insert or update or delete on v2x_evaluators
for each row execute function v2x_guard_child();

-- Release and grants remain separate; importer has no authority to create them.
create table v2x_approvals (
  bank_id uuid not null references v2x_banks(id) on delete restrict,
  review_kind text not null check (review_kind in ('subject','accessibility')),
  reviewer_id uuid not null references users(id) on delete restrict,
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  evidence_digest text not null check (evidence_digest ~ '^[0-9a-f]{64}$'),
  primary key (bank_id,review_kind),
  unique (bank_id,reviewer_id)
);
create table v2x_releases (
  bank_id uuid primary key references v2x_banks(id) on delete restrict,
  publisher_id uuid not null references users(id) on delete restrict,
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  withdrawn_at timestamptz
);
create table v2x_grants (
  bank_id uuid not null references v2x_releases(bank_id) on delete restrict,
  user_id uuid not null references users(id) on delete restrict,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (bank_id,user_id)
);
create function v2x_has_access(actor uuid, target uuid) returns boolean
language sql volatile security invoker set search_path=public,pg_temp as $$
  select exists (
    select 1 from v2x_banks b
    join v2x_releases r on r.bank_id=b.id
    join v2x_grants g on g.bank_id=b.id and g.user_id=actor
    join users u on u.id=actor
    join learning_module_versions mv on mv.id=b.module_version_id
    join learning_modules m on m.id=mv.module_id
    join learning_path_versions pv on pv.id=mv.learning_path_version_id
    join learning_paths p on p.id=m.learning_path_id and p.id=pv.learning_path_id
    join skills sk on sk.id=p.skill_id
    join v2x_approvals s on s.bank_id=b.id and s.review_kind='subject'
    join v2x_approvals a on a.bank_id=b.id and a.review_kind='accessibility'
    where b.id=target and b.state='frozen' and r.content_digest=b.content_digest
      and s.content_digest=b.content_digest and a.content_digest=b.content_digest
      and r.publisher_id<>s.reviewer_id and r.publisher_id<>a.reviewer_id
      and v2_has_editorial_role(r.publisher_id,'publisher')
      and v2_has_editorial_role(s.reviewer_id,'content_reviewer')
      and v2_has_editorial_role(a.reviewer_id,'content_reviewer')
      and r.withdrawn_at is null and g.revoked_at is null and g.expires_at>clock_timestamp()
      and u.status='active' and mv.state='published' and mv.reviewed_at is not null
      and mv.published_at<=clock_timestamp() and pv.status='published'
      and pv.reviewed_at is not null and pv.published_at<=clock_timestamp()
      and p.status='published' and sk.status='published'
      and exists(select 1 from skill_versions sv where sv.skill_id=sk.id and sv.locale=mv.locale
        and sv.status='published' and sv.reviewed_at is not null and sv.published_at<=clock_timestamp())
      and exists(select 1 from entitlements e where e.user_id=actor
        and e.status in ('active','grace') and e.revoked_at is null
        and e.starts_at<=clock_timestamp() and coalesce(e.grace_ends_at,e.ends_at)>clock_timestamp())
  );
$$;
revoke all on function v2x_has_access(uuid,uuid) from public;

create table v2x_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete restrict,
  module_id uuid not null references learning_modules(id) on delete restrict,
  bank_id uuid not null references v2x_banks(id) on delete restrict,
  run_no integer not null check (run_no>0),
  state text not null default 'active' check (state in ('active','locked','passed','superseded')),
  unlock_at timestamptz,
  started_at timestamptz not null default clock_timestamp(),
  unique (user_id,module_id,run_no),
  unique (id,bank_id),
  check ((state='locked' and unlock_at is not null)
    or (state in ('active','passed') and unlock_at is null)
    or state='superseded')
);
create unique index v2x_current_run on v2x_runs(user_id,module_id)
where state in ('active','locked','passed');

create table v2x_attempts (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  bank_id uuid not null,
  slot_id text not null,
  variant_id text not null,
  attempt_no integer not null check (attempt_no between 1 and 2),
  request_key uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  private_response jsonb not null check (jsonb_typeof(private_response)='object'
    and octet_length(private_response::text)<=32768),
  points integer check (points between 0 and 25),
  receipt jsonb not null check (jsonb_typeof(receipt)='object'),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (run_id,bank_id) references v2x_runs(id,bank_id) on delete restrict,
  foreign key (bank_id,slot_id,variant_id) references v2x_variants(bank_id,slot_id,variant_id)
    on delete restrict,
  unique (run_id,slot_id,attempt_no),
  unique (run_id,request_key)
);
create trigger v2x_attempt_immutable before update or delete on v2x_attempts
for each row execute function v2_reject_evidence_update();

create table v2x_manual_reviews (
  attempt_id uuid primary key references v2x_attempts(id) on delete restrict,
  reviewer_id uuid not null references users(id) on delete restrict,
  criteria integer[] not null check (cardinality(criteria)=5 and array_position(criteria,null) is null
    and 0<=all(criteria) and 5>=all(criteria)),
  points integer not null check (points between 0 and 25),
  reviewed_at timestamptz not null default clock_timestamp()
);
create trigger v2x_manual_review_immutable before update or delete on v2x_manual_reviews
for each row execute function v2_reject_evidence_update();

-- PKT policy is computed by PostgreSQL, not browser time.
create function v2x_next_midnight(at_time timestamptz) returns timestamptz
language sql immutable strict as $$
  select ((date_trunc('day',at_time at time zone 'Asia/Karachi')+interval '1 day')
    at time zone 'Asia/Karachi');
$$;
-- Keep candidate private; actual restricted app/operator role grants require security review.
revoke all on v2x_banks,v2x_slots,v2x_variants,v2x_evaluators,v2x_approvals,
  v2x_releases,v2x_grants,v2x_runs,v2x_attempts,v2x_manual_reviews from public;
-- Explicit, separate written-review authorization. No grant is created by migration/import.
create table v2x_reviewer_grants (
  bank_id uuid not null references v2x_releases(bank_id) on delete restrict,
  reviewer_id uuid not null references users(id) on delete restrict,
  granted_by uuid not null references users(id) on delete restrict,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (bank_id,reviewer_id),
  check (reviewer_id<>granted_by)
);
create trigger v2x_approval_immutable before update or delete on v2x_approvals
for each row execute function v2_reject_evidence_update();
create function v2x_guard_approval() returns trigger language plpgsql as $$
begin
  if not v2_has_editorial_role(new.reviewer_id,'content_reviewer')
    or not exists (select 1 from v2x_banks where id=new.bank_id
      and state='frozen' and content_digest=new.content_digest) then
    raise exception 'Approval unavailable' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger v2x_approval_guard before insert on v2x_approvals
for each row execute function v2x_guard_approval();
create function v2x_guard_release() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'Release immutable' using errcode='23514'; end if;
  if tg_op='UPDATE' then
    if old.withdrawn_at is not null or new.withdrawn_at is null
      or (to_jsonb(new)-'withdrawn_at') is distinct from (to_jsonb(old)-'withdrawn_at') then
      raise exception 'Release immutable' using errcode='23514';
    end if;
    return new;
  end if;
  if new.withdrawn_at is not null or not v2_has_editorial_role(new.publisher_id,'publisher')
    or not exists(select 1 from v2x_banks b where b.id=new.bank_id and b.state='frozen'
      and b.content_digest=new.content_digest)
    or (select count(*) from v2x_approvals a where a.bank_id=new.bank_id
      and a.content_digest=new.content_digest and a.reviewer_id<>new.publisher_id
      and v2_has_editorial_role(a.reviewer_id,'content_reviewer'))<>2 then
    raise exception 'Independent approvals required' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger v2x_release_guard before insert or update or delete on v2x_releases
for each row execute function v2x_guard_release();
revoke all on v2x_reviewer_grants from public;

create function v2x_guard_run() returns trigger language plpgsql as $$
begin
  if tg_op='INSERT' then
    if new.state<>'active' or not v2x_has_access(new.user_id,new.bank_id)
      or not exists(select 1 from v2x_banks b join learning_module_versions mv
        on mv.id=b.module_version_id where b.id=new.bank_id and mv.module_id=new.module_id)
      or new.run_no<>(select coalesce(max(run_no),0)+1 from v2x_runs
        where user_id=new.user_id and module_id=new.module_id) then
      raise exception 'Run unavailable' using errcode='42501';
    end if;
    return new;
  end if;
  if tg_op='DELETE' then raise exception 'Run history immutable' using errcode='23514'; end if;
  if (to_jsonb(new)-'state'-'unlock_at') is distinct from (to_jsonb(old)-'state'-'unlock_at')
    or not ((old.state='active' and new.state in ('locked','passed'))
      or (old.state='locked' and new.state='superseded' and old.unlock_at<=clock_timestamp()
        and new.unlock_at=old.unlock_at)) then
    raise exception 'Invalid run transition' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger v2x_run_guard before insert or update or delete on v2x_runs
for each row execute function v2x_guard_run();

create function v2x_guard_attempt() returns trigger language plpgsql as $$
declare run_row v2x_runs%rowtype; slot_row v2x_slots%rowtype;
  attempt_count integer; variant_count integer; selected_variant text;
begin
  select * into run_row from v2x_runs where id=new.run_id and bank_id=new.bank_id for update;
  if not found or run_row.state<>'active' or not v2x_has_access(run_row.user_id,run_row.bank_id) then
    raise exception 'Run unavailable' using errcode='42501';
  end if;
  select * into slot_row from v2x_slots where bank_id=new.bank_id and slot_id=new.slot_id;
  if not found then raise exception 'Slot unavailable' using errcode='42501'; end if;
  select count(*) into attempt_count from v2x_attempts
    where run_id=new.run_id and slot_id=new.slot_id;
  select count(*) into variant_count from v2x_variants where bank_id=new.bank_id and slot_id=new.slot_id;
  if variant_count=0 then raise exception 'Variant unavailable' using errcode='23514'; end if;
  select variant_id into selected_variant from v2x_variants where bank_id=new.bank_id
    and slot_id=new.slot_id and variant_no=mod(run_row.run_no-1+attempt_count,variant_count);
  if new.variant_id is distinct from selected_variant or new.attempt_no<>attempt_count+1
    or attempt_count>=2 or (slot_row.response_type='written' and (attempt_count<>0 or new.points is not null))
    or (slot_row.response_type<>'written' and (new.points is null or new.points not in (0,slot_row.max_points)))
    or exists(select 1 from v2x_attempts a join v2x_slots s
      on s.bank_id=a.bank_id and s.slot_id=a.slot_id where a.run_id=new.run_id
      and ((a.slot_id=new.slot_id and a.points=s.max_points) or (a.attempt_no=2 and a.points=0)))
    or exists(select 1 from v2x_slots s where s.bank_id=new.bank_id and s.ordinal<slot_row.ordinal
      and not exists(select 1 from v2x_attempts a where a.run_id=new.run_id and a.slot_id=s.slot_id
        and (s.response_type='written' or a.points=s.max_points))) then
    raise exception 'Invalid attempt transition' using errcode='23514';
  end if;
  return new;
end;
$$;
create trigger v2x_attempt_guard before insert on v2x_attempts
for each row execute function v2x_guard_attempt();

create function v2x_guard_manual_review() returns trigger language plpgsql as $$
declare expected_points integer;
begin
  select sum(n) into expected_points from unnest(new.criteria) n;
  if new.points is distinct from expected_points or not exists (
    select 1 from v2x_attempts a join v2x_runs r on r.id=a.run_id
    join v2x_slots s on s.bank_id=a.bank_id and s.slot_id=a.slot_id
    join v2x_reviewer_grants g on g.bank_id=a.bank_id and g.reviewer_id=new.reviewer_id
    join v2x_releases rel on rel.bank_id=g.bank_id and rel.publisher_id=g.granted_by
    where a.id=new.attempt_id and a.points is null and s.response_type='written'
      and r.user_id<>new.reviewer_id and rel.withdrawn_at is null
      and g.revoked_at is null and g.expires_at>clock_timestamp()
      and v2_has_editorial_role(new.reviewer_id,'content_reviewer')
  ) then raise exception 'Review unavailable' using errcode='42501'; end if;
  return new;
end;
$$;
create trigger v2x_manual_review_guard before insert on v2x_manual_reviews
for each row execute function v2x_guard_manual_review();
