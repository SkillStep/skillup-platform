-- Run only in the same disposable transaction as the candidate schema.
do $$
declare b uuid; m uuid;
begin
  select id into m from learning_module_versions limit 1;
  if m is null then raise exception 'Missing synthetic module fixture'; end if;
  insert into v2x_banks(module_version_id,content_digest,policy_version)
    values(m,repeat('a',64),'expansion-daily-v1') returning id into b;
  begin
    update v2x_banks set state='frozen' where id=b;
    raise exception 'Empty freeze succeeded';
  exception when check_violation then null; end;
  if v2x_next_midnight('2026-12-14 18:59:59.999+00') <> '2026-12-14 19:00:00+00'::timestamptz
    or v2x_next_midnight('2026-12-14 19:00:00+00') <> '2026-12-15 19:00:00+00'::timestamptz then
    raise exception 'PKT boundary failed';
  end if;
  if exists(select 1 from v2x_releases) or exists(select 1 from v2x_grants) then
    raise exception 'Candidate must not activate';
  end if;
end;
$$;
