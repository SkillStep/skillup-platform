-- Owner-authorized aggregate-only query; no user IDs, response text or item keys emitted.
-- Cohort: runs started in the preceding 30 days, using their current state at report time.
-- Small courses suppressed (fewer than ten distinct learners).
begin isolation level repeatable read read only;
set local statement_timeout='15s';
set local lock_timeout='2s';
with runs as (
  select r.id,r.user_id,r.module_id,r.bank_id,r.state,r.started_at,sk.slug as course
  from v2x_runs r join learning_modules m on m.id=r.module_id
  join learning_paths p on p.id=m.learning_path_id join skills sk on sk.id=p.skill_id
  where r.started_at>=transaction_timestamp()-interval '30 days'
    and r.started_at<=transaction_timestamp()
), learners as (
  select course,user_id,count(distinct module_id) filter(where state='passed') as passed_modules,
    max(started_at) as last_start
  from runs group by course,user_id
), activity as (
  select r.course,r.user_id,max(a.created_at) as last_attempt
  from runs r join v2x_attempts a on a.run_id=r.id group by r.course,r.user_id
), outcomes as (
  select l.course,count(*)::int as learners,
    count(*) filter(where l.passed_modules>=6)::int as completed_six,
    count(*) filter(where l.passed_modules<6 and greatest(l.last_start,coalesce(a.last_attempt,l.last_start))<=transaction_timestamp()-interval '7 days')::int as inactive_incomplete
  from learners l left join activity a using(course,user_id) group by l.course
), attempts as (
  select r.course,
    count(*) filter(where a.attempt_no=1 and s.response_type<>'written')::int as first_objective,
    count(*) filter(where a.attempt_no=1 and s.response_type<>'written' and a.points=s.max_points)::int as first_correct,
    count(*) filter(where a.attempt_no=2 and s.response_type<>'written')::int as retries,
    count(*) filter(where a.attempt_no=2 and s.response_type<>'written' and a.points=s.max_points)::int as retry_correct,
    count(*) filter(where s.response_type='written')::int as written_submitted,
    count(*) filter(where s.response_type='written' and mr.attempt_id is not null)::int as written_settled
  from runs r join v2x_attempts a on a.run_id=r.id and a.bank_id=r.bank_id
  join v2x_slots s on s.bank_id=a.bank_id and s.slot_id=a.slot_id
  left join v2x_manual_reviews mr on mr.attempt_id=a.id group by r.course
)
select json_build_object('schemaVersion','skillup-learning-quality-v1','asOf',transaction_timestamp(),
  'windowDays',30,'minimumLearners',10,
  'suppressedCourses',(select count(*)::int from outcomes where learners<10),
  'courses',coalesce(json_agg(json_build_object(
    'course',o.course,'learners',o.learners,'completedSix',o.completed_six,'inactiveIncomplete',o.inactive_incomplete,
    'firstObjective',coalesce(a.first_objective,0),'firstCorrect',coalesce(a.first_correct,0),
    'retries',coalesce(a.retries,0),'retryCorrect',coalesce(a.retry_correct,0),
    'writtenSubmitted',coalesce(a.written_submitted,0),'writtenSettled',coalesce(a.written_settled,0)
  ) order by o.course),'[]'::json))
from outcomes o left join attempts a using(course) where o.learners>=10;
rollback;
