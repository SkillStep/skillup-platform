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

## Private pilot quality follow-up

On 2 December the two existing private draft banks were reread: 24 unique item IDs and prompts, 20 MCQs, four practical tasks, 300 total marks. All 20 original choice sets passed key membership, four distinct labels and rationale-presence checks. AI review identified a material option-length cue in 15 of 16 single-answer questions. The private draft branch was revised at commit 5e97e3b91e0a0de4ca174cc9bbc170ad4a1061fe: all 20 choice sets revised, practical tasks and answer-key membership preserved, rationales aligned. The final length screen still flags eight of sixteen correct options as longest (ties included), and none as shortest. This is improved but not an unbiased or validated assessment; independent reviewers must challenge all remaining cues, verify semantic accuracy and distractor plausibility, and approve the exact revised private evidence. Draft digests changed; previously prepared mappings must be refreshed before any import. No private item content is recorded here.

Quality CI 46876710078 passed synthetic SQL, migration/import and authenticated HTTP integration before failing on an import formatting diagnostic. Repeatable Seed 46876710081 passed. The next candidate corrects that diagnostic. Do not claim full engineering success until the new exact SHA passes all checks.

## Calibration review handoff

The private pilot branch now contains 36 synthetic written responses and an independent review protocol at commit 4b336c602add90a4307ff5dc9e91429f3ebb9df1. Coverage is 30 ordinary and six proposed safety cases across all three pilot written rubrics; zero human ratings or model predictions are present. Two independent qualified reviewers and adjudication are required before conversion to the strict calibration intake format. The pooled initial set does not establish per-rubric, multilingual or real-world generalization. Provider approval and sandbox execution remain blocked. Existing pilot items and scoring are unchanged by this calibration addition.

Engineering run 46878037070 passed SQL, migration, import, authenticated HTTP integration, formatting and lint but failed TypeScript because a randomUUID-derived Map inferred a narrower key type than a session token string. Repeatable Seed 46878037055 passed. Explicitly type the synthetic token map as Map<string, string>; no runtime logic changed. Require both exact-SHA workflows green before any further expansion.

## Independent review forms and exact-SHA CI follow-up

Private commit f06ce382a5e40a0490d43a392b87f2204cb7139b adds blank, pinned subject and accessibility review forms (24 items each), an independent five-criterion grader form (36 cases), an adjudication form (36 cases), and the operator handoff protocol. The forms bind the exact source bank and calibration Git blob identifiers; operators must compute protected SHA-256 evidence digests separately. No grades or approvals are recorded. Keep completed copies independently restricted rather than committing them to the shared draft branch.

Quality run 46879762713 passed database integration, formatting, lint and typecheck. The API suite had 254 passing and three failing tests in v2-pilot-admin.test.ts because exhausted query mocks returned undefined rather than a promise on rollback and denial-audit calls. The next candidate supplies the missing explicit async responses and checks rollback/audit ordering, without changing application behavior or relaxing assertions. Repeatable Seed 46879762689 passed. The candidate remains unapproved until both new exact-SHA workflows pass.

The release handoff is ready for independent review. No additional discretionary features or mass assessment authoring should be undertaken before this candidate is green and the owner, editorial, provider and staging gates are resolved.

## Staging deployment integration

The registered additive migration 0036 installs the previously rehearsed V2 relations and functions; no seed, approval, release, grant or role assignment is performed. The CI check compares registered SQL byte-for-byte with the reviewed candidate files and runs the rollback smoke against the migrated database. Both runtime flags default off, and production activation is rejected. Staging may explicitly enable FEATURE_V2_ASSESSMENT_PILOT and separately FEATURE_V2_PILOT_ADMIN. Staging learner route: /en/assessment-pilot/<canonical-module-uuid>; reviewer route: /en/assessment-pilot/review. The API enforces existing session authentication, explicit paid cohort and independent frozen release approvals. The administrative API uses existing roles and atomic audits. No V2 worker or provider is mounted; written jobs enter manual review without a claim. The existing V1 routes, billing, progress and certificates remain unchanged.

Deployment must use the protected Staging Deploy workflow on the exact reviewed green candidate branch. Verify the actual database and backup/restore evidence, and use the real private bank digests and canonical published module mappings; do not grant access or publish content before actual independent approvals. No deployment has been executed by this commit.

### Protected staging import

Live public catalogue inspection confirmed staging SHA 69f0301505be83bff5ee5fc0ba36cc3c1b571201 and the two target modules: Digital Marketing → Measurement and Improvement (94ac9fee-1a34-4c65-8d7c-ac6f869e9631), Interview → Use Evidence in Interview Answers (aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3). Their source draft slugs differ, so resolve the current published module version by canonical ID, course and title. Topic alignment requires actual editorial review.

After both CI workflows pass, manually dispatch the protected Staging Deploy workflow on integration/v2-assessment-20261202. Do not merge to main or deploy production. Verify staging DB identity and recoverable backup independently. With the locked workspace dependencies, set APP_ENV=staging, V2_STAGING_DATABASE_URL, V2_STAGING_EXPECTED_DB_HOST, V2_STAGING_EXPECTED_DATABASE, V2_STAGING_EXPECTED_RELEASE_SHA, AIFS_V2_PRIVATE_PILOT_ROOT, and V2_MARKETING_PRIVATE_SHA256 / V2_INTERVIEW_PRIVATE_SHA256 from the protected preflight manifest. Run from packages/database:

```sh
pnpm exec node --import tsx ../../tools/v2-staging-pilot-import.mjs --dry-run
```

After the rollback rehearsal, set V2_STAGING_IMPORT_CONFIRM=IMPORT_DRAFTS_ONLY and rerun with --apply. This creates two frozen assessment candidates, not editorial approvals, publication, or cohort grants. Reject duplicate imported digests. Genuine independent approvals and controlled grants remain necessary before learner UAT. Never use production credentials. No live staging mutation executed yet.

Run 46884473206 passed registered migration, private import rehearsal and manual-grading integration before one formatting diagnostic. This change corrects that diagnostic and adds the protected importer and rollback coverage; fresh CI required.
