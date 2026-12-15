# Staging handover automation

This branch is separate from PR #364. No staging or production deployment is performed here.

## Billing workflow

The obsolete account-specific reconciliation workflow had a YAML block indentation error (unindented Python lines 183–187), causing failed push runs before a job was scheduled. It also minted authentication sessions and logged account-specific data. It is retired with a dispatch-only fail-closed notice; no staging reconciliation was run. Use normal approved authenticated billing QA with a designated test account and sandbox. Historical source remains in Git history; this change does not purge past logs or history.

## Merge verification

- PR #364 candidate: 2b66dd5e496488ec6a75ef6680d3f5f754fb1e4b.
- Staging head checked: f4744e032c19970b687e284c2ae620588f3c9edb.
- Common ancestor: 6ce0bba2df42f2c89a771270a774c7a5f0c70640.
- GitHub merge preview: 2dcde651bfc7ac6b51bf7f023a62ccc0f6ce2638.
- 61 candidate files and 18 staging files changed; no overlap. Full merged blob tree equals the union of both independent changes. GitHub reports mergeable. Not a merge or certification of the integrated SHA; repeat verification if staging changes and certify the actual deployed revision.

## After authorized staging deployment

Use the Staging handover automation workflow with exact deployed SHA and expected flag mode (disabled first). The new workflow is dispatchable once available through the repository's approved workflow configuration; alternatively use the checked-out tool locally with Node 24:

    node tools/staging-handover-check.mjs smoke <deployed-sha> disabled <new-output-dir>

It only makes unauthenticated GETs to https://skillupshop.com. Six checks: web/API identity, DB readiness, catalogue, anonymous session privacy, expansion reviewer route status. No redirects, credentials, OTPs, billing, data mutations or provider calls. A SHA mismatch stops other probes. The enabled mode only checks anonymous rejection after separately authorized activation; it does not activate anything.

Outputs: smoke.json, smoke.sha256, qa-report.json, qa-report.md. Aggregate evidence only. The report always leaves manual QA and approvals pending. To combine the existing full staging certification report for the same exact SHA:

    node tools/staging-handover-check.mjs report <smoke.json> <certification.json> <new-output-dir>

Imported statuses are unverified report data, not approval. The existing full staging certification workflow remains the source of immutable artifact identity, authenticated browser tests and protected evidence. Do not upload raw Playwright auth state, OTPs, payment responses, learner records or private evaluator content. Production remains NO-GO until separate approval.
