-- Codistan staging remaining-item diagnosis. No PII, no private payloads.
select json_build_object(
  'database', current_database(),
  'published_skills', (select count(*)::int from skills where status = 'published'),
  'active_requirement_sets', (
    select count(*)::int from skill_completion_requirement_sets where status = 'active'
  ),
  'certificate_awards', (select count(*)::int from skill_certificate_awards),
  'unreviewed_summaries', (
    select coalesce(json_agg(json_build_object(
      'slug', s.slug,
      'version', sv.version,
      'summary_prefix', left(sv.summary, 40)
    ) order by s.slug), '[]'::json)
      from skills s
      join lateral (
        select v.* from skill_versions v
         where v.skill_id = s.id and v.locale = 'en' and v.status = 'published'
           and v.reviewed_at is not null and v.published_at <= clock_timestamp()
         order by v.version desc limit 1
      ) sv on true
     where s.status = 'published' and sv.summary like 'Unreviewed%'
  ),
  'requirement_vs_published', (
    select coalesce(json_agg(json_build_object(
      'slug', x.slug,
      'required_levels', x.required_levels,
      'published_levels', x.published_levels,
      'required_challenges', x.required_challenges,
      'published_challenges', x.published_challenges,
      'skill_version_published', x.skill_version_published
    ) order by x.slug), '[]'::json)
    from (
      select
        s.slug,
        cardinality(r.level_version_ids) as required_levels,
        cardinality(r.challenge_version_ids) as required_challenges,
        (
          select count(distinct lvlv.id)::int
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
           where lp.skill_id = s.id and lp.status = 'published'
        ) as published_levels,
        (
          select count(distinct cv.id)::int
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
           where lp.skill_id = s.id and lp.status = 'published'
        ) as published_challenges,
        exists (
          select 1 from skill_versions sv
           where sv.id = r.skill_version_id and sv.status = 'published'
             and sv.reviewed_at is not null and sv.published_at is not null
        ) as skill_version_published
      from skills s
      join skill_completion_requirement_sets r
        on r.skill_id = s.id and r.status = 'active'
     where s.status = 'published'
    ) x
  )
);
