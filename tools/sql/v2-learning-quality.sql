-- Aggregate-only, version-specific analytics; no raw answers or learner identifiers.
begin isolation level repeatable read read only;
set local statement_timeout='15s';
set local lock_timeout='2s';
with cohort as (
  select r.id,r.bank_id,r.user_id,r.state
  from v2x_runs r
  where r.started_at>=transaction_timestamp()-interval '30 days'
    and r.started_at<transaction_timestamp()
), by_run as (
  select r.id,r.bank_id,r.state,r.user_id,
    count(a.id) filter(where s.response_type<>'written' and a.attempt_no=1)::int as first_total,
    count(a.id) filter(where s.response_type<>'written' and a.attempt_no=1 and a.points=s.max_points)::int as first_correct,
    count(a.id) filter(where a.attempt_no=2)::int as retries
  from cohort r left join v2x_attempts a on a.run_id=r.id
  left join v2x_slots s on s.bank_id=a.bank_id and s.slot_id=a.slot_id
  group by r.id,r.bank_id,r.state,r.user_id
), by_bank as (
  select bank_id,count(distinct user_id)::int as learners,count(*)::int as runs,
    count(*) filter(where state='passed')::int as passed,
    count(*) filter(where state='locked')::int as locked,
    count(*) filter(where state='active')::int as active,
    count(*) filter(where state='superseded')::int as superseded,
    sum(first_total)::int as first_total,sum(first_correct)::int as first_correct,sum(retries)::int as retries
  from by_run group by bank_id
), course_learner as (
  select sk.slug,r.user_id,count(distinct r.bank_id) filter(where r.state='passed')::int as passed_banks
  from cohort r join v2x_banks b on b.id=r.bank_id
  join learning_module_versions mv on mv.id=b.module_version_id
  join learning_modules m on m.id=mv.module_id join learning_paths p on p.id=m.learning_path_id
  join skills sk on sk.id=p.skill_id group by sk.slug,r.user_id
), course_totals as (
  select slug,count(*)::int as learners,count(*) filter(where passed_banks>=6)::int as six_banks_passed
  from course_learner group by slug
)
select json_build_object('schemaVersion','skillup-learning-quality-v1','asOf',transaction_timestamp(),
 'windowDays',30,'minimumLearners',10,
 'banks',coalesce((select json_agg(json_build_object('moduleVersionId',b.module_version_id,'contentDigest',b.content_digest,
 'learners',a.learners,'runs',a.runs,'passed',a.passed,'locked',a.locked,'active',a.active,'superseded',a.superseded,
 'firstAttempts',a.first_total,'firstCorrect',a.first_correct,'retries',a.retries) order by b.module_version_id,b.content_digest)
 from by_bank a join v2x_banks b on b.id=a.bank_id where a.learners>=10),'[]'::json),
 'courses',coalesce((select json_agg(json_build_object('courseSlug',slug,'learners',learners,'sixBanksPassed',six_banks_passed,
 'notYetSixBanksPassed',learners-six_banks_passed) order by slug) from course_totals where learners>=10),'[]'::json));
rollback;
