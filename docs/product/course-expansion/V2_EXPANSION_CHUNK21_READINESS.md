# Chunk 21 — release readiness and independent QA gate

Status: candidate draft, release NO-GO. No merge, staging or production deployment, live grant or feature activation.

## Verified baseline
- Private run 49462411894: 1,922 assessment items, 60 banks, 720 slots, 258 scoring arithmetic checks, 41 migrations, zero automated editorial flags, ten reviewer packs. Synthetic curriculum only. No independent approvals.
- Platform run 49463408256 and seed 49463408144: full quality and desktop/mobile synthetic review smoke passed for Chunk 19.
- Chunk 20 run 49464714168: isolated database lifecycle and 245-file digest/approval record validation passed; full CI stopped at a single API route formatting failure. Repeatable seed 49464714174 passed. Formatter correction applied in Chunk 21; new exact-head CI mandatory.
- Nine private pinned schema/importer/migration/scoring files unchanged through Chunk 20; reviewer runtime has changed since private rehearsal, so that rehearsal is content/schema evidence only.

## Database permission rehearsal
CI creates two temporary NOLOGIN roles only in the disposable skillup_v2_ci database. An untrusted role is denied all eleven expansion relations and the editorial-role function. A limited trusted reviewer API role receives only expansion reads, specific grant and run updates, review/audit inserts, and role lookup columns. It cannot write evaluator/release/attempt/approval data, delete grants, mutate grant ownership, read or alter privileged audit records, or modify users. Run the actual assignment, renewal, revocation, scoped queue/detail, concurrent settlement, and final learner score scenario through this restricted reviewer pool. Owner checks immutable audit rows. Close connections and remove test privileges/roles in finally. Role tests are synthetic only, not a live ACL deployment or proof of complete platform runtime least privilege.

Important: the reviewer API is trusted server code and can read private evaluators/responses for authorized grading. Never expose its database credentials to browsers, learners or reviewers. SQL permissions do not substitute for HTTP actor checks. The shared app pool's real database role, grants, RLS, trigger privileges, and secret management must be reviewed with the DB owner before staging authorization.

## Manual release gate checklist (all external checks pending)
| Owner | Required evidence | Pass condition |
|---|---|---|
| Engineering | Exact head CI and repeat seed; restricted-role DB integration; security/keyboard/browser regressions | All green, no unresolved defect or private leakage |
| DB owner | Authorized read-only inventory; 37 existing + 23 approved additions; 60 module version/objective bindings | Real IDs verified; no placeholder/synthetic IDs |
| DB owner | Sanitized disposable clone rehearsal and rollback | All 60 final banks validated; legacy data preserved; no releases/grants created by importer |
| Subject reviewers | 60 bank approvals with digest-bound evidence | Accuracy and equivalence approved |
| Accessibility reviewers | 60 bank approvals; keyboard and screen reader on real staging | Accessible assessment/review content and interface |
| Grading reviewers | 60 independent grading approvals; calibrated exemplars | Consistent independent grading; reviewer identities distinct from publisher/other approvals |
| Security and DB owner | Actual runtime permissions and grant lifecycle | Scoped privileges; no browser DB access, no unrestricted role, audit append-only |
| QA lead | Authorized accounts and 18-case QA matrix plus renewal/revocation, stale grading, campaign filters/export and regressions | Real staging evidence, no production data/payment test |
| Release owner | Verified artifacts, authenticated approvals, backup, rollback, staging QA and signed decision | Explicit approval for next authorized action only |

Use V2_EXPANSION_CHUNK20_OPERATOR_HANDOFF.md and private CHUNK18_PRIVATE_RELEASE_HANDOFF.md for exact procedures. Verify 245 owner-only evidence files, including 180 separate approval records; do not mistake byte equality for authenticated approval or release authority. Maintain production hard deny; activation design and approval remain separate. A final freeze is only appropriate after exact-head CI passes and candidate commit is explicitly recorded.
