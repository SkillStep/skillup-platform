# Chunk 20 — operator QA and release closure

No merge, deployment, live grant or activation is authorized. Production expansion remains hard-denied.

## Operator reviewer lifecycle (staging only after authorization)
- Existing publisher assigns via POST /v1/assessments/expansion/banks/:bankId/reviewers.
- PATCH /v1/assessments/expansion/banks/:bankId/reviewers/:reviewerId accepts either {"action":"renew","hours":48,"confirmation":"RENEW_EXPANSION_REVIEWER"} or {"action":"revoke","confirmation":"REVOKE_EXPANSION_REVIEWER"}.
- Publisher must own the release and hold a current publisher role. Renewal requires an active release and current reviewer role, increases expiry within 168 hours from the server clock, and cannot revive revoked grants. Revocation is terminal for this grant row. No reactivation by editing SQL. Reassignment after revocation requires a separately reviewed policy.
- Grant changes and metadata-only privileged audit records commit atomically. Reviewer settlement locks the grant and run; serializable conflicts are fail-closed. Never log submitted learner text, evaluator content, credentials or full response bodies.
- Review the runtime DB principal's required read/write rights to grants and insert-only audit rights before authorizing staging; do not grant broad administrator privileges.

## Staging handoff (all steps pending execution)
1. Obtain written authorization identifying exact target host, database, candidate SHA, owner and backup. Confirm no production connection. Existing staging deploy triggers on staging branch pushes, so do not merge or push staging merely to prepare QA.
2. Have owner export metadata using tools/sql/v2-expansion-curriculum-map.sql, read-only, no credentials or PII in evidence. Run private verify-existing-inventory.mjs on the protected JSON. Reconcile 37 existing modules/189 levels and approve 23 proposed modules before actual binding. Use private CHUNK18_PRIVATE_RELEASE_HANDOFF.md for protected plan, bindings, conversion and rehearsal commands. Never substitute synthetic IDs.
3. Assign independent subject, accessibility and grading reviewers. Approve final source and bank digests; capture authentic evidence. Verify reviewer identity, role, scope, approval freshness and separation from publisher. Rehearse all 60 final banks in owner-authorized disposable sanitized clone. Validate actual content and mapping, not just counts.
4. Release owner reviews immutable web/API/worker artifacts, final CI, release identity, backup, rollback compatibility and 18-case private QA matrix. Only after explicit separate approval deploy to staging with expansion off and verify legacy baseline. Authorize QA-specific enablement and synthetic release/entitlement/reviewer grants separately.
5. Execute QA on desktop and phone, keyboard-only and real screen reader. Test unauthorized learner/reviewer, revoked/expired grants, grant renewal/terminal revocation, publisher ownership, duplicate settlement, stale evaluator, pending written review, PKT cooldown, progress, retry, campaign source filtering, exports, premium and legacy flows. Capture evidence per case; no real customer records or payment transactions. Test rollback gate with owner approval.
6. Complete final evidence manifest pinned to both commits and bank digests. Structural checker and byte verifier do not authenticate signatures, roles or owner consent. Require DB owner, QA lead, independent reviewers and release owner sign-off. Production activation needs a separate approved design/change.

## Evidence
Chunk 19 full Quality CI 49463408256 and repeatable seed 49463408144 passed; synthetic Chromium reviewer desktop/mobile passed. Private run 49462411894 remains content baseline. New exact-head CI must pass before certification. No actual mapping or independent approval claimed.

### Evidence byte verification
After all external gates have genuinely been satisfied, put the exact 60 final bank files, 180 distinct JSON approval records and five inventory/CI/clone/QA/rollback evidence files in an owner-only directory outside Git. Name each file by its exact SHA-256 digest (no extension). Each approval JSON must identify kind, approved status, reviewerId, contentDigest, canonicalModuleId, moduleVersionId, inventoryDigest, platformCommit and contentCommit. Use an independently authenticated approval record; the verifier does not authenticate identity, signatures or claims. Run:

```sh
node tools/verify-v2-expansion-evidence-bytes.mjs /absolute/private/manifest.json PLATFORM_SHA CONTENT_SHA /absolute/private/evidence
```

The checker validates all 245 expected exact files, rejects mismatched bytes, stale approval metadata, cross-bank approval reuse, unsafe permissions, missing or symlinked files. It never creates grants, publication or activation authority. Keep all real evidence and responses out of public repositories. No real evidence package has been created.
