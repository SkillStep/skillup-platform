-- OWNER-REVIEWED OPTIONAL CONTROL SCHEMA ONLY.
-- Not a normal application migration; do not execute on any deployed database
-- without a separate change approval. All initial state is disabled.
begin;
create table v2x_activation_authority (
  singleton boolean primary key default true check (singleton),
  generation bigint not null check (generation > 0),
  request_id uuid not null,
  envelope_digest text not null check (envelope_digest ~ '^[0-9a-f]{64}$'),
  platform_commit text not null check (platform_commit ~ '^[0-9a-f]{40}$'),
  enabled boolean not null default false,
  revoked_at timestamptz,
  check (not enabled or revoked_at is null)
);
create table v2x_activation_history (
  request_id uuid primary key,
  generation bigint unique not null check (generation > 0),
  envelope_digest text not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create function v2x_record_activation_transition() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'activation authority cannot be deleted'; end if;
  if tg_op='INSERT' and new.enabled then raise exception 'initial authority must be disabled'; end if;
  if tg_op='UPDATE' then
    if new.generation <= old.generation then raise exception 'activation generation must increase'; end if;
    if new.request_id = old.request_id then raise exception 'activation request cannot be replayed'; end if;
  end if;
  insert into v2x_activation_history(request_id,generation,envelope_digest)
    values(new.request_id,new.generation,new.envelope_digest);
  return new;
end $$;
create trigger v2x_activation_authority_transition before insert or update or delete on v2x_activation_authority
for each row execute function v2x_record_activation_transition();
create function v2x_reject_activation_history_mutation() returns trigger language plpgsql as $history_guard$
begin
  raise exception 'activation history is append-only';
end $history_guard$;
create trigger v2x_activation_history_immutable before update or delete or truncate on v2x_activation_history
for each statement execute function v2x_reject_activation_history_mutation();
revoke all on v2x_activation_authority,v2x_activation_history from public;
revoke all on function v2x_reject_activation_history_mutation() from public;
revoke all on function v2x_record_activation_transition() from public;
commit;
