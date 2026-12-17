-- Aggregate-only expansion monitoring. Run only on an owner-authorized read-only connection.
-- No answers, evaluator payloads, identifiers, grant details or scores leave the database.
begin isolation level repeatable read read only;
set local statement_timeout = '15s';
set local lock_timeout = '2s';
with pending as (
  select a.created_at, a.bank_id, r.user_id,
    (r.state='active' and b.state='frozen' and rel.bank_id is not null
      and rel.withdrawn_at is null and b.content_digest=rel.content_digest) as current_queue,
    exists (
      select 1 from v2x_reviewer_grants g
      where g.bank_id=a.bank_id and g.granted_by=rel.publisher_id
        and g.reviewer_id<>r.user_id and g.revoked_at is null
        and g.expires_at>transaction_timestamp()
        and v2_has_editorial_role(g.reviewer_id,'content_reviewer')
        and v2_has_editorial_role(rel.publisher_id,'publisher')
    ) as reviewer_available
  from v2x_attempts a
  join v2x_runs r on r.id=a.run_id and r.bank_id=a.bank_id
  join v2x_slots s on s.bank_id=a.bank_id and s.slot_id=a.slot_id
  join v2x_banks b on b.id=a.bank_id
  left join v2x_releases rel on rel.bank_id=b.id
  where s.response_type='written' and a.points is null
    and not exists(select 1 from v2x_manual_reviews mr where mr.attempt_id=a.id)
)
select json_build_object(
  'schemaVersion','skillup-expansion-db-monitor-v1',
  'asOf',transaction_timestamp(),
  'pendingTotal',count(*)::int,
  'pendingCurrent',count(*) filter(where current_queue)::int,
  'pendingHistoricalOrUnavailable',count(*) filter(where not current_queue)::int,
  'pendingWithoutReviewer',count(*) filter(where current_queue and not reviewer_available)::int,
  'pendingOver24h',count(*) filter(where current_queue and created_at<=transaction_timestamp()-interval '24 hours')::int,
  'oldestCurrentSeconds',coalesce(greatest(0,floor(extract(epoch from transaction_timestamp()-min(created_at) filter(where current_queue)))),0)::bigint,
  'submissions15m',(select count(*)::int from v2x_attempts where created_at>=transaction_timestamp()-interval '15 minutes'),
  'reviews15m',(select count(*)::int from v2x_manual_reviews where reviewed_at>=transaction_timestamp()-interval '15 minutes')
) from pending;
rollback;
