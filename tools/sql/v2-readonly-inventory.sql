-- SkillUp V2 inventory (#309). Run only using a verified least-privilege read-only account.
-- Do not add learner identifiers, free text, prompts, option labels, answers, or payment references.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '3s';

-- Canonical published graph, matching the public catalogue's latest reviewed version selection.
WITH graph AS (
  SELECT s.slug AS skill_slug, s.id AS skill_id, sv.id AS skill_version_id,
    sv.locale, lp.slug AS path_slug, lp.id AS path_id, pv.id AS path_version_id,
    m.id AS module_id, mv.id AS module_version_id, le.id AS lesson_id,
    lev.id AS lesson_version_id, l.id AS level_id, lv.id AS level_version_id,
    ch.id AS challenge_id, cv.id AS challenge_version_id, cv.type, cv.points,
    EXISTS (SELECT 1 FROM learning_objectives o
      WHERE o.level_version_id = lv.id AND o.assessable) AS has_objective
  FROM skills s
  JOIN LATERAL (SELECT id, locale FROM skill_versions
    WHERE skill_id = s.id AND locale = s.default_locale AND status = 'published'
      AND reviewed_at IS NOT NULL AND published_at <= now()
    ORDER BY version DESC LIMIT 1) sv ON true
  JOIN learning_paths lp ON lp.skill_id = s.id AND lp.status = 'published'
  JOIN LATERAL (SELECT id FROM learning_path_versions
    WHERE learning_path_id = lp.id AND locale = sv.locale AND status = 'published'
      AND reviewed_at IS NOT NULL AND published_at <= now()
    ORDER BY version DESC LIMIT 1) pv ON true
  JOIN learning_modules m ON m.learning_path_id = lp.id
  JOIN LATERAL (SELECT id FROM learning_module_versions
    WHERE module_id = m.id AND learning_path_version_id = pv.id AND locale = sv.locale
      AND state = 'published' AND reviewed_at IS NOT NULL AND published_at <= now()
    ORDER BY version DESC LIMIT 1) mv ON true
  JOIN lessons le ON le.module_id = m.id
  JOIN LATERAL (SELECT id FROM lesson_versions
    WHERE lesson_id = le.id AND module_version_id = mv.id AND locale = sv.locale
      AND state = 'published' AND reviewed_at IS NOT NULL AND published_at <= now()
    ORDER BY version DESC LIMIT 1) lev ON true
  JOIN levels l ON l.lesson_id = le.id
  JOIN LATERAL (SELECT id FROM level_versions
    WHERE level_id = l.id AND lesson_version_id = lev.id AND locale = sv.locale
      AND state = 'published' AND reviewed_at IS NOT NULL AND published_at <= now()
    ORDER BY version DESC LIMIT 1) lv ON true
  JOIN challenges ch ON ch.level_id = l.id
  JOIN LATERAL (SELECT id, type, points FROM challenge_versions v
    WHERE v.challenge_id = ch.id AND v.level_version_id = lv.id AND v.locale = sv.locale
      AND v.state = 'published' AND v.reviewed_at IS NOT NULL AND v.published_at <= now()
      AND EXISTS (SELECT 1 FROM challenge_evaluations ce
        WHERE ce.challenge_version_id = v.id AND ce.private_evaluation <> '{}'::jsonb)
    ORDER BY version DESC LIMIT 1) cv ON true
  WHERE s.status = 'published'
)
SELECT skill_slug, skill_id, skill_version_id, locale, path_slug, path_id, path_version_id,
  count(DISTINCT module_id) AS modules, count(DISTINCT lesson_id) AS lessons,
  count(DISTINCT level_id) AS levels, count(DISTINCT challenge_version_id) AS items,
  count(*) FILTER (WHERE type = 'multiple_choice') AS multiple_choice,
  count(*) FILTER (WHERE type = 'scenario') AS scenario,
  count(*) FILTER (WHERE type = 'short_response') AS short_response,
  count(*) FILTER (WHERE type = 'true_false') AS true_false,
  count(*) FILTER (WHERE type = 'ordering') AS ordering,
  count(*) FILTER (WHERE type = 'matching') AS matching,
  count(*) FILTER (WHERE type = 'fill_blank') AS fill_blank,
  sum(points) AS max_points_sum, count(DISTINCT level_id) FILTER (WHERE NOT has_objective)
    AS levels_missing_objective,
  md5(string_agg(concat_ws(':', module_version_id, lesson_version_id, level_version_id,
    challenge_version_id, type, points), ',' ORDER BY challenge_version_id)) AS metadata_fingerprint
FROM graph
GROUP BY skill_slug, skill_id, skill_version_id, locale, path_slug, path_id, path_version_id
ORDER BY skill_slug, locale, path_slug;

-- All canonical skills, including cards that cannot resolve to the playable graph above.
SELECT slug, id AS skill_id, status, default_locale FROM skills ORDER BY slug;

-- Metadata only: hierarchy mapping for approved version migration, not answer contents.
SELECT s.slug AS skill_slug, lp.slug AS path_slug, m.slug AS module_slug,
  le.slug AS lesson_slug, l.slug AS level_slug, l.id AS level_id,
  lv.id AS level_version_id, lv.version, lv.locale, lv.state,
  count(cv.id) AS item_versions,
  count(cv.id) FILTER (WHERE cv.state = 'published') AS published_items,
  coalesce(sum(cv.points) FILTER (WHERE cv.state = 'published'), 0) AS published_max_points
FROM skills s JOIN learning_paths lp ON lp.skill_id = s.id
JOIN learning_modules m ON m.learning_path_id = lp.id
JOIN lessons le ON le.module_id = m.id JOIN levels l ON l.lesson_id = le.id
JOIN level_versions lv ON lv.level_id = l.id
LEFT JOIN challenge_versions cv ON cv.level_version_id = lv.id
GROUP BY s.slug, lp.slug, m.slug, le.slug, l.slug, l.id, lv.id, lv.version, lv.locale, lv.state
ORDER BY s.slug, lp.slug, m.slug, le.slug, l.slug, lv.locale, lv.version;

SELECT state, count(*) AS sessions, coalesce(sum(awarded_points), 0) AS points_awarded,
  coalesce(sum(max_points), 0) AS points_possible
FROM level_play_sessions GROUP BY state ORDER BY state;
SELECT status, count(*) AS attempts, coalesce(sum(awarded_points), 0) AS points_awarded
FROM challenge_attempts GROUP BY status ORDER BY status;
SELECT count(*) AS version_progress_rows, coalesce(sum(completion_count), 0) AS completions,
  coalesce(sum(best_awarded_points), 0) AS best_points_sum FROM learner_level_progress;
SELECT source_type, count(*) AS events, coalesce(sum(points_delta), 0) AS net_points
FROM points_ledger GROUP BY source_type ORDER BY source_type;
SELECT count(*) AS streak_rows FROM learner_streaks;
SELECT assessment_kind, count(*) AS results FROM learner_assessment_results
GROUP BY assessment_kind ORDER BY assessment_kind;
SELECT status, count(*) AS requirements FROM skill_completion_requirement_sets
GROUP BY status ORDER BY status;
SELECT count(*) AS awards, count(*) FILTER (WHERE revoked_at IS NOT NULL) AS revoked
FROM skill_certificate_awards;
SELECT status, count(*) AS entitlement_rows FROM entitlements GROUP BY status ORDER BY status;
SELECT count(DISTINCT user_id) FILTER (WHERE starts_at <= now() AND ends_at > now()
  AND revoked_at IS NULL) AS users_in_unrevoked_time_window,
  count(*) FILTER (WHERE cancelled_at IS NOT NULL) AS cancelled_rows,
  count(*) FILTER (WHERE ends_at <= now()) AS ended_rows FROM entitlements;
-- These are raw entitlement windows, not the application's authoritative Premium classifier.
SELECT provider, status, count(*) AS orders FROM payment_orders
GROUP BY provider, status ORDER BY provider, status;

-- Roll back even though the transaction is read-only. Never run any seed/migration here.
ROLLBACK;
