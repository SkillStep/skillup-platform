-- Metadata-only inventory for #309. Run against verified staging with a read-only account.
-- Never select answer keys, raw learner submissions or credentials.
begin isolation level repeatable read read only;
set local statement_timeout = '30s';
set local lock_timeout = '3s';

with published as (
  select s.slug as course_slug, s.id as skill_id, sv.id as skill_version_id,
    sv.locale, p.id as path_id, p.slug as path_slug, pv.id as path_version_id,
    m.id as module_id, m.slug as module_slug, mv.id as module_version_id,
    mv.title as module_title, le.id as lesson_id, lev.id as lesson_version_id,
    l.id as level_id, lv.id as level_version_id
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
  left join lessons le on le.module_id = m.id
  left join lateral (
    select id from lesson_versions where lesson_id = le.id and module_version_id = mv.id
      and locale = sv.locale and state = 'published' and reviewed_at is not null
      and published_at <= now() order by version desc limit 1
  ) lev on true
  left join levels l on l.lesson_id = le.id
  left join lateral (
    select id from level_versions where level_id = l.id and lesson_version_id = lev.id
      and locale = sv.locale and state = 'published' and reviewed_at is not null
      and published_at <= now() order by version desc limit 1
  ) lv on true
  where s.status = 'published'
)
select p.*, coalesce((
  select jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'statement', o.statement)
    order by o.code, o.id)
  from learning_objectives o where o.level_version_id = p.level_version_id and o.assessable
), '[]'::jsonb) as objectives
from published p
where p.lesson_version_id is not null and p.level_version_id is not null
order by p.course_slug, p.module_id, p.lesson_id, p.level_id;

rollback;
