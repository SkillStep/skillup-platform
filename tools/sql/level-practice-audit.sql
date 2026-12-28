-- Run only on the authorized staging DB using a read-only identity.
-- No answer payloads, learner records, or writes. Verify staging host and release
-- separately before execution. This is inventory evidence, not a publication tool.
begin isolation level repeatable read read only;
set local statement_timeout = '30s';
set local lock_timeout = '3s';

with published as (
  select s.slug as skill_slug, s.id as skill_id,
    p.id as path_id, m.id as module_id, mv.id as module_version_id,
    mv.title as module_title, le.id as lesson_id, lev.id as lesson_version_id,
    l.id as level_id, lv.id as level_version_id, lv.title as level_title,
    lv.locale, lv.version as level_content_version
  from skills s
  join lateral (
    select id, locale from skill_versions where skill_id = s.id and locale = 'en'
      and status = 'published' and reviewed_at is not null and published_at <= now()
    order by version desc limit 1
  ) sv on true
  join learning_paths p on p.skill_id = s.id and p.status = 'published'
  join lateral (
    select id from learning_path_versions where learning_path_id = p.id
      and locale = sv.locale and status = 'published' and reviewed_at is not null
      and published_at <= now() order by version desc limit 1
  ) pv on true
  join learning_modules m on m.learning_path_id = p.id
  join lateral (
    select id, title from learning_module_versions where module_id = m.id
      and learning_path_version_id = pv.id and locale = sv.locale and state = 'published'
      and reviewed_at is not null and published_at <= now()
    order by version desc limit 1
  ) mv on true
  join lessons le on le.module_id = m.id
  join lateral (
    select id from lesson_versions where lesson_id = le.id and module_version_id = mv.id
      and locale = sv.locale and state = 'published' and reviewed_at is not null
      and published_at <= now() order by version desc limit 1
  ) lev on true
  join levels l on l.lesson_id = le.id
  join lateral (
    select id, title, locale, version from level_versions where level_id = l.id
      and lesson_version_id = lev.id and locale = sv.locale and state = 'published'
      and reviewed_at is not null and published_at <= now() order by version desc limit 1
  ) lv on true
  where s.status = 'published'
), challenge_counts as (
  select p.level_version_id, count(cv.id)::int as challenge_count,
    coalesce(sum(cv.points), 0)::int as max_points,
    count(distinct cv.type)::int as format_count
  from published p left join lateral (
    select distinct on (cv.challenge_id) cv.id, cv.points, cv.type
    from challenge_versions cv join challenges c on c.id = cv.challenge_id
    join challenge_evaluations e on e.challenge_version_id = cv.id
    where c.level_id = p.level_id and cv.level_version_id = p.level_version_id
      and cv.locale = p.locale and cv.state = 'published'
    order by cv.challenge_id, cv.version desc
  ) cv on true
  group by p.level_version_id
)
select p.*, cc.challenge_count, cc.max_points, cc.format_count,
  (select count(*)::int - count(distinct cv.challenge_id)::int from challenge_versions cv
    join challenges c on c.id=cv.challenge_id where c.level_id=p.level_id
    and cv.level_version_id=p.level_version_id and cv.locale=p.locale and cv.state='published') as duplicate_published_versions,
  (select max(v.version)::int from level_versions v where v.level_id = p.level_id and v.locale = p.locale) as max_version,
  coalesce((select max(c.sort_order)::int from challenges c where c.level_id = p.level_id), -1) as max_challenge_sort_order,
  (select count(*)::int from skill_completion_requirement_sets r
    where r.status = 'active' and p.level_version_id = any(r.level_version_ids)) as active_requirement_count,
  (select count(*)::int from learner_level_progress pr where pr.level_id = p.level_id) as progress_count,
  coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'statement', o.statement)
    order by o.code, o.id)
    from learning_objectives o where o.level_version_id = p.level_version_id and o.assessable
  ), '[]'::jsonb) as objectives,
  coalesce((select jsonb_object_agg(x.type, x.item_count) from (
    select latest.type, count(*)::int as item_count from (
      select distinct on (cv.challenge_id) cv.type, cv.challenge_id
      from challenge_versions cv join challenges c on c.id = cv.challenge_id
      join challenge_evaluations e on e.challenge_version_id = cv.id
      where c.level_id = p.level_id and cv.level_version_id = p.level_version_id
        and cv.locale = p.locale and cv.state = 'published'
      order by cv.challenge_id, cv.version desc
    ) latest group by latest.type
  ) x), '{}'::jsonb) as formats,
  10 as practice_target
from published p join challenge_counts cc using (level_version_id)
order by p.skill_slug, p.module_id, p.level_id;

rollback;
