# SkillUp V2 consolidated staging release — 19 December 2026

**Offline candidate only. No deployment, staging DB change, curriculum publication, bank import, feature enablement, or production change is authorized by this package.** Issue #320 is the decision/evidence register.

## 1. Exact source and contents

- Candidate branch: `qa/v2-consolidated-rc-20261219`. Use the full candidate SHA and exact successful Actions runs recorded in #320; do not deploy a moving branch/tag.
- Last observed staging source baseline: `a9c897be7e2fa167726d0ad7274b3024773adbac` (includes GA4/GTM events). This is a repository head, not evidence of a running deployment. Previously certified pilot #368 was `0a2c501a90944a1275d8442a2caf4bbf1fac3073`.
- Prior V2 candidate: `65434b3811550bf20fdd5f9a08b8c2ac6a648d78`. Both histories are parents of the reconciled candidate; no cherry-pick loses staging's analytics work.
- Changes: signed-off source candidate and authored lesson presentation, migration 0041 (instruction limit 1,000 to 4,000), V2 guarded operations, GA4/GTM fixes, and semver 7.8.6 (GHSA-rfgr-cjwv-66j6). No private content/evaluator bytes in this public repo.
- Only non-deploying candidate CI runs: Quality CI, repeatable seed, security readiness, disposable rollback rehearsal. Private release candidate must be pinned to the exact final platform SHA and independently pass its isolated publication/import integration.

## 2. Required release evidence before any authorization

| Evidence | Who verifies | Required result |
| --- | --- | --- |
| Candidate and staging source | release owner | staging still at the observed source baseline (otherwise reconcile again); exact CI passes on final SHA |
| Actual currently running release | DevOps | Codistan web, API, worker identities and immutable previous artifact digests, DB identity and migration journal; no inferred values |
| Staging target | DevOps | approved Codistan host and isolated staging DB; live/production credentials inaccessible |
| Feature safety | DevOps + QA | expansion, AI grading, new bank grants, and real payment execution disabled; retain existing pilot only |
| Backup | database owner | protected encrypted backup and archive SHA; restore into isolated DB, validate schema/ACL and all relevant row fingerprints; approved fresh (within 24h) receipt |
| Database change | database owner | exact 41-entry baseline and 42-entry candidate journal, 0041 only; no other migration drift, no seed or destructive migration during upgrade |
| Rollback | release owner | previous immutable web/API/worker images available, prior code compatible with widened schema, restore never automatic |
| Authorization | release owner | independent approval of exact candidate and explicit staging-only maintenance window |

Use the existing fail-closed `tools/v2-deployment-preflight.mjs` and `docs/operations/V2_PREFLIGHT_LEARNING_QUALITY.md` contracts with genuine owner-verified protected evidence. Its structural pass is not deployment authority. Never fill missing live evidence with fixture results, never run staging deployment simply to obtain evidence, and never push to staging until authorized: that branch automatically triggers the Codistan deployment workflow. This package does not change that workflow or any protected environment.

The separate candidate rollback workflow creates a new PostgreSQL service in CI, migrates/seeds the exact repository staging baseline, exercises prior code, dumps and restores into a disposable database, compares every public table's row count/content fingerprint and schema/ACL, verifies the candidate migration is repeatable and row-preserving, then exercises previous gameplay/database code against the widened schema. It publishes only summary evidence, not backup data. CI cannot authenticate the actual Codistan state, backup, previous immutable images, or staging restore.

## 3. Later authorized staging-only execution (not executed)

1. Stop if any evidence/authorization above is missing. Close any open P0/P1; document remaining risk. Use an approved staged maintenance window with QA and rollback owners online.
2. Verify remote staging branch equals the reviewed baseline; inspect the exact running release and all three previous image digests. Record pre-change DB and health/analytics/payment baselines. Use encrypted, owner-controlled recovery storage. Confirm restore into separate database. Do not disclose tokens, answer keys, credentials or learner data.
3. Approve the exact candidate SHA, not a rebase/rebuild. Use the existing Codistan deployment pathway in `.github/workflows/deploy-staging.yml` only after approval. Build/push candidate artifacts tagged with exact SHA and verify immutable digests (web/API/AI worker). No direct server edits; no production dispatch. Record pipeline ID and rollback references.
4. Apply registered additive migration once and verify repeated migration is no-op. Do not run content publication, import, grant or activation in deployment. Verify API/web/worker metadata and digest concordance, migration journal, health/readiness, disabled expansion and AI grading, no accidental real payment calls, plus legacy/pilot smoke.
5. After initial staging readiness only: controlled private additive curriculum publication/binding and three independent digest-bound reviews for all 60 banks, signed clone rehearsal, overlap reconciliation if needed, protected staging import, separate release/grant/activation. Run full 10-course/60-module UAT and real JazzCash **sandbox** retest. Record results in #320; production remains NO-GO.

## 4. Rollback and recovery decision

Trigger rollback for wrong release/digest, schema or migration drift, failed health/readiness, any P0/P1 regression, learner progress/entitlement corruption, private data exposure, payment safety breach, or analytics double counting. Freeze expansion, AI grading, import, and activation. Stop changes and preserve audit evidence.

**Pre-content application rollback:** after verified 0041 forward migration, the old code can continue using the widened constraint. Keep 0041 in place; restore the verified previous API/web/worker immutable image references through the approved staging deployment mechanism. Do not downgrade the migration or rerun the old migrator. Recheck identity, legacy/pilot, progress, entitlement, analytics and safe payment boundaries; monitor until stable. This is the isolated rollback scenario rehearsed by CI.

**After publication/import or data corruption:** do not delete banks, revoke data, downgrade the constraint (long materials could violate 1,000 characters), or restore over a live DB automatically. Stop/restrict access, preserve a separate snapshot and verify the impact; obtain the database and release owners' written, scope-specific decision. Restore only into an isolated verified database first; compare contents and ACL, then use the approved incident recovery/traffic plan. Audit every decision and re-run exact staging certification.

No real staging backup, image digest, live DB fingerprint or independent sign-off is included until the responsible owner verifies it. Reference prior source-only rehearsals as synthetic evidence, not live certification.
