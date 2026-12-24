-- Codistan staging-only remaining public-copy and certificate-set alignment.
-- Creates new published skill versions and new requirement-set versions.
-- Does not mutate published skill summaries in place. Does not issue certificates.
-- Staging QA fixture publisher only. Not independent production editorial sign-off.
-- Never run against production.

begin;

do $guard$
begin
  if current_database() <> 'skillup_staging' then
    raise exception 'refusing non-staging database';
  end if;
  if (select count(*) from skills where status = 'published') <> 10 then
    raise exception 'expected 10 published skills';
  end if;
  if (select count(*) from skill_completion_requirement_sets where status = 'active') <> 10 then
    raise exception 'expected 10 active requirement sets';
  end if;
end
$guard$;

create temporary table tmp_summaries (
  slug text primary key,
  summary text not null check (char_length(summary) between 40 and 300)
);

insert into tmp_summaries(slug, summary) values
  ('prompt-engineering-generative-ai',
   'Learn to write effective AI prompts, improve responses and check AI-generated results for accuracy.'),
  ('cybersecurity-digital-safety',
   'Learn to spot scams, recognize phishing attempts and protect accounts and personal information online.'),
  ('data-analytics-dashboards',
   'Clean data, define useful KPIs and explain trade-offs clearly through practical analysis scenarios.'),
  ('applied-ai-workflows',
   'Plan safe AI-assisted workflows, verify outputs and document accountability in everyday work tasks.'),
  ('sales-client-negotiation',
   'Discover client needs, propose fairly and handle objections with evidence in realistic client scenarios.');

do $summaries$
declare
  rec record;
  current_id uuid;
  current_version integer;
  current_title text;
  current_summary text;
  next_version integer;
begin
  for rec in select * from tmp_summaries loop
    select sv.id, sv.version, sv.title, sv.summary
      into current_id, current_version, current_title, current_summary
      from skills s
      join skill_versions sv on sv.skill_id = s.id
     where s.slug = rec.slug
       and s.status = 'published'
       and sv.locale = 'en'
       and sv.status = 'published'
       and sv.reviewed_at is not null
       and sv.published_at <= clock_timestamp()
     order by sv.version desc
     limit 1;
    if current_id is null then
      raise exception 'published skill version missing for %', rec.slug;
    end if;
    if current_summary = rec.summary then
      continue;
    end if;
    if current_summary not like 'Unreviewed%' then
      raise exception 'refusing to replace non-placeholder summary for %', rec.slug;
    end if;
    select coalesce(max(version), 0) + 1 into next_version
      from skill_versions
     where skill_id = (select id from skills where slug = rec.slug)
       and locale = 'en';
    insert into skill_versions(
      skill_id, version, locale, title, summary, status, reviewed_at, published_at
    ) values (
      (select id from skills where slug = rec.slug),
      next_version, 'en', current_title, rec.summary, 'published',
      clock_timestamp(), clock_timestamp()
    );
  end loop;
end
$summaries$;

create temporary table tmp_publisher as
select e.user_id
  from user_email_identities e
  join admin_role_assignments r on r.user_id = e.user_id
 where e.email_normalized = 'skillup+v2-publisher@codistan.org'
   and r.role = 'publisher'
   and r.revoked_at is null
 limit 1;

do $publisher$
begin
  if (select count(*) from tmp_publisher) <> 1 then
    raise exception 'staging QA publisher fixture missing';
  end if;
end
$publisher$;

do $certs$
declare
  skill record;
  latest_skill_version uuid;
  level_ids uuid[];
  challenge_ids uuid[];
  active record;
  next_req integer;
  digest text;
  publisher uuid;
begin
  select user_id into publisher from tmp_publisher;
  for skill in
    select id, slug from skills where status = 'published' order by slug
  loop
    select sv.id into latest_skill_version
      from skill_versions sv
     where sv.skill_id = skill.id
       and sv.locale = 'en'
       and sv.status = 'published'
       and sv.reviewed_at is not null
       and sv.published_at <= clock_timestamp()
     order by sv.version desc
     limit 1;
    if latest_skill_version is null then
      raise exception 'latest skill version missing for %', skill.slug;
    end if;

    select coalesce(array_agg(lvlv.id order by lvlv.id), '{}'::uuid[])
      into level_ids
      from learning_paths lp
      join lateral (
        select v.id from learning_path_versions v
         where v.learning_path_id = lp.id and v.locale = 'en' and v.status = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) lpv on true
      join learning_modules m on m.learning_path_id = lp.id
      join lateral (
        select v.id from learning_module_versions v
         where v.module_id = m.id and v.learning_path_version_id = lpv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) mv on true
      join lessons les on les.module_id = m.id
      join lateral (
        select v.id from lesson_versions v
         where v.lesson_id = les.id and v.module_version_id = mv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) lessv on true
      join levels lv on lv.lesson_id = les.id
      join lateral (
        select v.id from level_versions v
         where v.level_id = lv.id and v.lesson_version_id = lessv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) lvlv on true
     where lp.skill_id = skill.id and lp.status = 'published';

    select coalesce(array_agg(cv.id order by cv.id), '{}'::uuid[])
      into challenge_ids
      from learning_paths lp
      join lateral (
        select v.id from learning_path_versions v
         where v.learning_path_id = lp.id and v.locale = 'en' and v.status = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) lpv on true
      join learning_modules m on m.learning_path_id = lp.id
      join lateral (
        select v.id from learning_module_versions v
         where v.module_id = m.id and v.learning_path_version_id = lpv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) mv on true
      join lessons les on les.module_id = m.id
      join lateral (
        select v.id from lesson_versions v
         where v.lesson_id = les.id and v.module_version_id = mv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) lessv on true
      join levels lv on lv.lesson_id = les.id
      join lateral (
        select v.id from level_versions v
         where v.level_id = lv.id and v.lesson_version_id = lessv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) lvlv on true
      join challenges ch on ch.level_id = lv.id
      join lateral (
        select v.id from challenge_versions v
         where v.challenge_id = ch.id and v.level_version_id = lvlv.id
           and v.locale = 'en' and v.state = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
           and exists (
             select 1 from challenge_evaluations ce
              where ce.challenge_version_id = v.id
                and ce.private_evaluation <> '{}'::jsonb
           )
         order by v.version desc limit 1
      ) cv on true
     where lp.skill_id = skill.id and lp.status = 'published';

    if cardinality(level_ids) < 1 or cardinality(challenge_ids) < 1 then
      raise exception 'published evidence missing for %', skill.slug;
    end if;

    select * into active
      from skill_completion_requirement_sets
     where skill_id = skill.id and status = 'active';
    if active.id is null then
      raise exception 'active requirement set missing for %', skill.slug;
    end if;

    if active.skill_version_id = latest_skill_version
       and active.level_version_ids @> level_ids
       and level_ids @> active.level_version_ids
       and active.challenge_version_ids @> challenge_ids
       and challenge_ids @> active.challenge_version_ids then
      continue;
    end if;

    update skill_completion_requirement_sets
       set status = 'retired'
     where id = active.id and status = 'active';

    select coalesce(max(requirement_version), 0) + 1 into next_req
      from skill_completion_requirement_sets
     where skill_id = skill.id;

    digest := encode(sha256(convert_to(
      skill.slug || '|' || latest_skill_version::text || '|' ||
      array_to_string(level_ids, ',') || '|' || array_to_string(challenge_ids, ','),
      'UTF8'
    )), 'hex');

    insert into skill_completion_requirement_sets(
      skill_id, skill_version_id, requirement_version, level_version_ids,
      challenge_version_ids, content_digest, minimum_pass_percent,
      required_capstone, retries_allowed, status, approved_by, approved_at,
      approval_reason
    ) values (
      skill.id, latest_skill_version, next_req, level_ids, challenge_ids, digest,
      active.minimum_pass_percent, active.required_capstone, active.retries_allowed,
      'active', publisher, clock_timestamp(),
      'Codistan staging QA alignment of certificate requirement sets to currently published levels and challenges 2026-12-24. Not production legal or owner certificate-policy activation.'
    );
  end loop;
end
$certs$;

update skill_versions sv
   set status = 'archived'
 where sv.locale = 'en'
   and sv.status = 'published'
   and sv.skill_id in (select id from skills where slug in (select slug from tmp_summaries))
   and sv.version < (
     select max(v2.version) from skill_versions v2
      where v2.skill_id = sv.skill_id and v2.locale = 'en' and v2.status = 'published'
   );

do $final$
begin
  if exists (
    select 1
      from skills s
      join lateral (
        select v.summary from skill_versions v
         where v.skill_id = s.id and v.locale = 'en' and v.status = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) sv on true
     where s.status = 'published' and sv.summary like 'Unreviewed%'
  ) then
    raise exception 'unreviewed summaries remain';
  end if;
  if (select count(*) from skill_completion_requirement_sets where status = 'active') <> 10 then
    raise exception 'expected 10 active requirement sets after alignment';
  end if;
  if exists (
    select 1
      from skill_completion_requirement_sets r
      join skill_versions sv on sv.id = r.skill_version_id
     where r.status = 'active'
       and (sv.status <> 'published' or sv.reviewed_at is null or sv.published_at is null)
  ) then
    raise exception 'active requirement set points at unpublished skill version';
  end if;
end
$final$;

commit;

select json_build_object(
  'active_requirement_sets', (
    select count(*)::int from skill_completion_requirement_sets where status = 'active'
  ),
  'retired_requirement_sets', (
    select count(*)::int from skill_completion_requirement_sets where status = 'retired'
  ),
  'unreviewed_summaries', (
    select count(*)::int
      from skills s
      join lateral (
        select v.summary from skill_versions v
         where v.skill_id = s.id and v.locale = 'en' and v.status = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) sv on true
     where s.status = 'published' and sv.summary like 'Unreviewed%'
  ),
  'certificate_awards', (select count(*)::int from skill_certificate_awards)
);
