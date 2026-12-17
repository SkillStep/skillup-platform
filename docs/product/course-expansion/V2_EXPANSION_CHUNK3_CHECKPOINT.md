# V2 expansion — chunk 3 checkpoint (14 Dec 2026)

## Branch and scope
PR #364, staging base 6ce0bba2df42f2c89a771270a774c7a5f0c70640. Main e695b4d8e892789c7ceecd736403ed14dcedb7a5; common ancestor 9da5320c761ad3aa00063514e2e79f72efdb4051. Prior run 49228910009 reached repository formatting after database candidate rehearsal; repeatable seed 49228910148 passed. Applied exact two formatting diagnostics. Fresh CI must certify this new commit, not the earlier candidate.

## Main / staging reconciliation audit
53 of 66 changed paths already identical; remaining 13 manually compared. Retain staging versions rather than overwrite unrelated current functionality:
- admin-campaign-routes/service and campaign-manager: staging adds attribution API/report and paid TikTok filtering.
- premium-workspace: staging intentionally restructures selected campaign Basic/Detailed reports; retain current wallet-link Success semantics, regression test with campaign owner.
- API index: staging adds V2 pilot registration; keep and add expansion registration separately.
- home, path, skill, home-content, live-catalog and post-premium-return test: import order/formatting differences only.
- next-env: generated Next development types versus production types; don't replace generated environment blindly.
- journal: staging includes registered 0039 pilot migration; append 0040, do not renumber or rewrite the existing ledger.
No merge of main or staging performed. Campaign owner regression still required before any release.

## Backend candidate
0040 registered on this isolated branch (candidate SQL byte-identical). Default-off FEATURE_V2_EXPANSION, permitted in staging/test only, route registration in API construction, existing pilot preserved. Added SQL manual-review guard checks approved reviewer grant and criteria total. CI runs disposable database import dry-run/commit, duplicate rejection, independent synthetic role fixtures, retry/replay and concurrent second attempt, module lock, manual settlement, access and legacy counts. Exact midnight boundary is exercised by prior SQL/engine tests; an actual next-day restart integration run remains required. Actual roles, grants, database backup/restore and staging deployment not performed.

## Curriculum and private content
Live catalogue remains 37 modules / 189 levels. Private restricted repo branch draft/v2-expansion-content-20261214 at 9f5f8c9dac3507f1063e3fb565669a851ed6f15b contains 23 proposed missing-module drafts (69 objective statements and 69 lesson headings), five starter banks across #358–362 (50 primary MCQs +10 written tasks). These are real draft texts, not import-ready V3 banks or actual published database modules. Existing two pilot banks remain unchanged. Drafts require canonical objective/version IDs, stronger distractors, balanced key positions, semantic critique, equivalent retry variants, full rubric anchors and independent approval. No placeholder canonical IDs are treated as real.

## Remaining dependencies
- Current live database-only curriculum mapping via verified least-privilege read-only execution of tools/sql/v2-expansion-curriculum-map.sql; authorize and implement 23 actual unpublished curriculum records only after review.
- Full bank authoring, variants and genuine approvals. All five work packages started; 5 of 58 new primary banks drafted only, 53 not yet drafted, all 58 require final validation.
- Exact CI, authenticated HTTP and next-day rollover tests, reviewer list/detail, cohort and reward/progression integration, restricted database ACL/security verification and regular course frontend. No live write, staging activation, main/staging merge or production deployment.
