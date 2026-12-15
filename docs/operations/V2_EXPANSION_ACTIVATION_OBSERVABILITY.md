# V2 production activation and assessment observability — design, not authorization

## 1. Activation architecture

The certified candidate continues to reject FEATURE_V2_EXPANSION in production. Do not remove this protection during staging QA. Production enablement requires a separate reviewed runtime change; no such change is included here.

- **Release owner:** exact deployed source/immutable image digests, current migration journal, restorable backup, previous compatible image references; actual staging QA signed off.
- **Content owner:** all 60 canonical module/version/objective mappings verified, private exact bank digests, independent subject/accessibility and grading approvals. Separate publisher; no self-review. Use existing immutable approval/release tables and explicit bounded grants.
- **Security:** production deny by default, fail closed on missing or expired release authorization, allowlisted bank versions and explicitly opted-in cohorts, separate authenticated admin controls, no public evaluator keys, no raw answer telemetry. Verify reviewer assignments and role separation server-side. No production grant or automated publication from a report.
- **Proposed future production control:** two independent owner approvals for a digest-pinned activation manifest, audited change request, explicit environment/cohort/release SHA and expiry, verified in protected release tooling. The app must reject unapproved configuration and stale content pins. Separate runtime implementation and exact candidate certification required.
- **Rollout:** deploy with expansion OFF; verify release identity, legacy payment/OTP/progress/certificates and backups. Once all gates and a separately approved production-safe change pass, authorize a small named cohort only (proposed 10–20 test learners); observe at least 24h before any cohort increase. Stop on a critical alert or failed QA. No automatic ramp-up.
- **Rollback:** disable expansion, revoke future access under authorized procedures, preserve attempts, review evidence and audit history; use known-good compatible immutable images if needed. Never automatically drop additive tables or restore a database. Confirm recovery and legacy regression. Existing financial feature flags must not change.

## 2. Monitoring implementation

SQL tools/sql/v2-expansion-monitor.sql reads only bounded aggregate metadata in a repeatable-read READ ONLY transaction with timeouts. It distinguishes current active written attempts from historical/withdrawn ones, detects absent eligible reviewers, counts queue age and recent submissions/reviews. No answer text, evaluator data, scores or identifiers are output. Reviewer availability matches bank grant/publisher/role and non-self checks; it does not prove all learner entitlement conditions. Use owner-authorized read-only DB credentials; restrict grants to the necessary columns/function, never private payload columns. No role/grant creation included.

The Node monitor consumes a protected local SQL JSON snapshot plus complete Fastify JSON request logs covering the same deployed SHA and preceding 15 minutes (all instances, including request pairs). It filters expansion paths, aggregates completion status codes, does not emit raw logs/paths/IDs/PII. The operator must independently verify environment, release, log scope and completeness; the tool cannot authenticate them. It fails closed on stale/malformed data, incomplete request pairs or missing coverage. For no observed requests it reports NO_TRAFFIC rather than health evidence.

Example on an authorized host, using an existing protected read-only PostgreSQL connection and separately obtained protected release-scoped logs:

    umask 077
    psql -X -qAt -v ON_ERROR_STOP=1 -f tools/sql/v2-expansion-monitor.sql > /private/monitor-snapshot.json
    node tools/expansion-monitor.mjs staging <exact-sha> /private/monitor-snapshot.json /private/release-logs.jsonl complete /private/new-monitor-report

Proposed initial thresholds (owner review required):
- Critical: any current written attempt with no eligible reviewer; oldest >=48h or current backlog >=50; 5+ server errors or >=3 at >=5% in 15 minutes.
- Warning: oldest >=24h or backlog >=20; historical pending; >=1 server error at >=2%; >=10 throttles at >=10%.
- Blocked: incomplete telemetry, stale/invalid input. NO_TRAFFIC is not a passed live test.
- Alerts carry environment, release, condition, severity and response action only. JSON report plus stdout aggregate alert event and exit codes: 2 critical/blocked, 1 warning, 0 OK/no traffic.

## 3. Operational wiring after authorization

Run every 5 minutes from an approved restricted job, with a single-release log export, owner-managed read-only connection and protected short retention. Route aggregate events to the existing monitoring/incident channel, deduplicate by environment/release/condition and alert on missing runs. Validate delivery and acknowledgement with synthetic alerts before enabling live notification. Suggested owners: release engineering (5xx/telemetry), content operations (review capacity), QA lead (cohort and regression evidence). Actual owners, SLA, telemetry credentials/provider, delivery destination and schedule require owner approval. No live scheduler, notification channel or production activation is configured in this draft. CI uses disposable databases and synthetic logs only.
