# V2 assessment pilot release gates

Status: engineering candidate only. No migration registration, production route mounting, role grants, real learner data, or AI provider dispatch is authorized by this document.

## Observed evidence

- Integration PR #329; verified green head d35e30a4d77f89da288d8e2329abef40f31a2220.
- Quality CI 46873588294 and Repeatable Seed 46873588277: fully passed, including synthetic learner/worker/reviewer, Chromium and production container checks.
- Subsequent emergency administration candidate 3dcd71e passed isolated SQL/HTTP worker integration and seed, then stopped at formatting (46875629275). New exact SHA must pass again.
- No real curriculum approval, live provider calibration or staging certification has been established.

## Release sequence

| Gate | Required evidence | Status |
| --- | --- | --- |
| Engineering (#310–315) | Both CI runs green on exact integration SHA; synthetic browser QA; no V1 regression | Pending exact SHA |
| Inventory (#309) | Read-only staging catalogue, migration baseline, active versions, legacy credit/award reconciliation | Pending access and owner review |
| Editorial (#313, #316) | Private pilot digest, verified source and rationale, independent subject and accessibility reviews, publisher approval | Pending human approval |
| Grading (#312) | Provider privacy approval, trusted revision, bounded costs, independently calibrated gold set, review routing, retry and fallback evidence | Pending; no live provider |
| Access | Verified reviewer and learner identity, least-privilege DB roles, grant/revoke audit and approved entitlement/session policy | Pending |
| Staging (#320) | Explicit staged rollout approval, exact SHA, actual deployed route and browser smoke, security and rollback review | Pending |
| Production (#321) | Written release GO after staging, migration and recovery evidence | Blocked |
| Expansion (#317–319) | Approved pilot quality and completion metrics, then remaining content generation and review; certificate/reward policy separately approved | Blocked |

## Rollout and rollback

1. Reconcile deployed baseline; take and verify a recoverable database snapshot before any approved additive migration.
2. Keep legacy route, scoring, XP, certificates and billing behavior unchanged. Install only reviewed candidate schema and least-privilege grants after approval.
3. Stage opt-in cohort only; verify both learner and reviewer access, immutable assessment versions and pending grades.
4. Keep AI output advisory; human authorization is required for written settlement. Do not send real learner text to a provider before privacy and calibration approval.
5. If a gate fails, disable candidate entry and dispatch, revoke cohort access through authorized operations, preserve evidence and route users to legacy experience. Do not delete assessment history or automatically reverse awards.
6. Require explicit production sign-off on the exact staged SHA; monitor errors, pending queue age, review throughput and legacy reconciliation.

All provisional policy choices (60-minute sessions, paid entitlement plus explicit pilot grant, three worker claims, 70% module pass) need product-owner confirmation before activation. V1 certificate rules are unchanged.

## Worker privilege boundary

The restricted facade is candidate DDL only. Rehearsal grants EXECUTE to a transaction-scoped NOLOGIN test role with no access to learner answers, rubric tables, settlements or reviewer operations. Production must verify function ownership by a dedicated least-privilege non-superuser NOLOGIN role, safe schema ownership, effective role memberships, credential rotation, and the deployment network boundary before granting EXECUTE. The CI superuser is not an acceptable production owner. Runtime role grants are not installed by this candidate.

Written submissions without a server-pinned model revision fail closed and roll back. Once configured, the submission and queue insert are atomic; exact retries preserve the original model pin. No real provider is connected.

## Editorial evidence and operations

The candidate now requires two separate immutable, digest-bound approval attestations (subject and accessibility) from distinct active users before a release record can be inserted. Exact replay is allowed; replacing the reviewer or evidence digest is rejected. Evidence digests reference restricted, independently reviewed materials; they do not prove that review actually occurred. The database now checks active existing content_reviewer and publisher assignments before approval and release. Authenticated editorial route integration, accessibility reviewer qualification and actual independent review remain activation gates. A failed review requires revision and a new assessment version.

A restricted aggregate snapshot reports release/cohort/session counts, completed and passed sessions, pending and manual-fallback jobs, oldest pending age, and orphan written attempts. No identifiers, raw content, or per-person grades are returned. No monitoring threshold or external notification is enabled until operations approves the SLA. No production grant is installed.

## Calibration evidence intake

An offline aggregate-only evaluator accepts a private JSON evidence pack through stdin. It validates exact keys, revision pins, unique case identifiers, two independent human scores with bounded agreement, review flags and score ranges. Missing predictions count as misses. The report includes a SHA-256 digest of the supplied pack and aggregate metrics only. It does not call a provider or authorize deployment; an independently approved, representative gold set and verified model output provenance are still required.

## Pilot administration candidate

Test-only administration commands cover subject/accessibility attestation, publication using existing approval rows, time-bounded learner/reviewer grants, irreversible revocation and withdrawal. Actor identity comes from the authenticated session; active roles and the original publisher are verified in a serializable transaction. Successful changes and privileged audit evidence are atomic. A 30-day grant ceiling is provisional. No real role, grant, publication, or route is enabled. The candidate now records denied actions separately after rollback and permits an active security_admin to withdraw a release using a bounded reason code, without publishing or granting access. Successful emergency withdrawal and its audit record are atomic. Production activation, emergency authority and grant renewal policy require independent review. The temporary migration rehearsal verifies all fourteen relations, fourteen core procedures and zero auto-created approvals, releases or access grants.

## Authenticated integration evidence

The disposable database smoke now composes the actual V2 HTTP handlers and services, using only synthetic session identities. It tests anonymous/foreign access denial, simultaneous session resume, concurrent identical submissions with authoritative replay (serialization conflicts are permitted, double credit is not), reviewer-only detail and settlement, and access denial after revocation. This is not a deployed staging certification. The live authentication store, proxy and cohort policy remain separate staging checks.

Stop further feature expansion until the exact candidate CI is green and the independent release prerequisites are satisfied.
