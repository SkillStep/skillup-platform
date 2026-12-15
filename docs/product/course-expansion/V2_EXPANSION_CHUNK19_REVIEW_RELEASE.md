# Chunk 19 — reviewer workflow and release evidence

PR #364 remains draft. Neither expansion nor any financial or production feature has been enabled.

## Reviewer assignment and grading

On an explicitly authorized staging deployment with expansion flag enabled, the existing release publisher may assign a currently authorized content reviewer to a frozen, released bank with a bounded 1–168 hour grant via POST /v1/assessments/expansion/banks/:bankId/reviewers. Input: reviewerId (verified UUID), hours, confirmation ASSIGN_EXPANSION_REVIEWER. Authenticated publisher, trusted origin and release ownership required. The grant is bank-scoped, not a global role or an automatic assignment to a learner. Existing grant rows cannot be overwritten or reactivated by this endpoint. Revocation/renewal administration remains an owner-authorized operational process; no real grant has been created.

Assigned reviewers use /en/admin/expansion-reviews (English, staging flag only). GET reviews returns at most 50 eligible pending attempts; GET reviews/:attemptId returns only scenario, learner response, reference and all six anchors for each criterion, never learner identity or the complete private evaluator. All API reads and writes check bank grant, expiry/revocation, current reviewer and publisher roles, frozen bank, active release, no self-review and no existing settlement. No store/cache. POST reviews/:attemptId/settle requires the current evaluator version and all five 0–5 scores, trusted origin and authenticated reviewer. The immutable manual-review row records attempt, reviewer, scores, total and timestamp. Transaction locks, serializable isolation and unique attempt review enforce at-most-once settlement; a duplicate/stale request is unavailable/conflict. Reload the queue after ambiguous network failure. Historical grading never revives a locked or superseded run.

Synthetic PostgreSQL tests exercise assignment authorization, unassigned/revoked reviewer access, detail shape, six anchors, stale evaluator, concurrent settlement and unchanged legacy tables. Browser rehearsal covers pilot and expansion reviewer UI on desktop/mobile. Real staging accounts and actual screen-reader/accessibility approval remain external.

## Production protection

The existing APP_ENV configuration and API registration deliberately reject enabled expansion in production; the web page is staging-only. Keep that hard deny in this candidate. Any eventual production activation requires separate explicitly approved change, verified operational authorization and deployment, not simply a feature flag.

The owner-only offline validator tools/validate-v2-expansion-release-evidence.mjs checks a manifest pinned to exact platform/content commits, inventory and CI/clone/QA/rollback evidence digests, 60 distinct canonical modules and versions across ten six-module courses, final bank digests, and independent subject/accessibility/grading approvals separate from publisher. Invoke with absolute protected manifest path and the expected platform and private content commit SHA. Its synthetic tests include twelve negatives. It cannot authenticate supplied identities, approval signatures, provenance or actual access; even a structurally valid manifest returns publicationAllowed=false and activationAllowed=false. No production bypass, automatic release, database mutation or permission grant is possible through this validator. A release owner must independently authenticate and check each evidence artifact and current approval status. A real manifest has not been constructed.

## Remaining gates

Exact-head platform CI, private contract provenance for changed runtime candidate, actual authorized mapping of all 60 modules (37 existing, 23 additions), independent reviews, real curriculum-bound disposable clone rehearsal, owner-approved QA accounts and staging certification. Release remains NO-GO. See V2_EXPANSION_CHUNK18_RELEASE_HANDOFF.md for rollback and campaign reconciliation.
