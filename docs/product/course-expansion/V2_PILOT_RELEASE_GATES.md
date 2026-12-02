# V2 assessment pilot release gates

Status: engineering candidate only. No migration registration, production route mounting, role grants, real learner data, or AI provider dispatch is authorized by this document.

## Observed evidence

- Integration PR #329; previous head f01b532abaf37a7e43ab2453b5895ebed68aef91.
- Quality CI 46865375567: isolated migration/import and combined learner, worker and human review smoke passed; formatting, lint, typecheck and workspace tests passed.
- Repeatable Seed 46865375530: passed.
- Chromium learner flow reached reviewer form, but exact rubric label lookup timed out. Explicit accessible labels are corrected in the next candidate; rerun required.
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
