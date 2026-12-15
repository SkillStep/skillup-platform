# SkillUp V2 — engineering closure and staging handover
Status: 15 December 2026 | engineering candidate certified | production NO-GO

## Which candidate to deploy
- PR #368 is the single recommended staging QA candidate, pending owner-authorized deployment. Source `0a2c501a90944a1275d8442a2caf4bbf1fac3073`; staging baseline `f4744e032c19970b687e284c2ae620588f3c9edb`; source tree `5ee17c9f786ca85f84f79d5eac3979752405db75`.
- #364, #365 and #366 are source workstreams represented in #368. Do not merge them independently into staging. #367 has an identical complete source tree and base; superseded by #368. Its branch/history is retained.
- #369 is an optional subsequent guarded-operations draft, head `18abaa4509891d13b99a17b185700144c092eecb`. All three CI checks passed. It is NOT the already certified #368 candidate and is not part of the staging handover by default. Do not fold it in without renewed exact-revision certification.
- Both staging and production remain unchanged. Expansion OFF for initial authorized staging deployment. Live AI grading stays disabled; written work uses authorized manual review. Preserve legacy certificates, entitlements, payment code and historical learner data.

## Evidence index
| Scope | Evidence | Result |
| --- | --- | --- |
| #368 Quality CI / seed | [Quality](https://github.com/SkillStep/skillup-platform/actions/runs/49550255248), [seed](https://github.com/SkillStep/skillup-platform/actions/runs/49550255412) | PASS |
| Exact private integration / content audit | [Integration](https://github.com/SkillStep/aifs-private-assessment-bank/actions/runs/49550983637), [content and mapping](https://github.com/SkillStep/aifs-private-assessment-bank/actions/runs/49550983672) | 60 banks, 720 primary slots, 1,922 variants, 119 written items, 357 provisional examples; 35 adversarial tests, zero evaluator field leaks in 10,894 responses |
| Database and recovery | [Rehearsal](https://github.com/SkillStep/skillup-platform/actions/runs/49551095199) | 101 legacy tables preserved; 113 restored and unchanged across four post-warmup comparisons |
| Engineering gate automation | [21 tests](https://github.com/SkillStep/aifs-private-assessment-bank/actions/runs/49551614288), [final certificate](https://github.com/SkillStep/aifs-private-assessment-bank/blob/e801792590b6a669316ecc790c6f0b186ae69306/certification/2026-12-15/consolidated-final-engineering-certification.json) | Nine engineering gates PASS; direct connector verification, CLI mock tests |
| #369 additional operations | [42 tests](https://github.com/SkillStep/skillup-platform/actions/runs/49553943898), [Quality](https://github.com/SkillStep/skillup-platform/actions/runs/49553954237), [seed](https://github.com/SkillStep/skillup-platform/actions/runs/49553954214) | PASS on PR test revision; separate certification required |
| #369 runbook | [Guarded operations](https://github.com/SkillStep/skillup-platform/blob/18abaa4509891d13b99a17b185700144c092eecb/docs/operations/V2_GUARDED_OPERATIONS.md) | Dual-signature preflight, scheduler templates, notification outbox, QA aggregation; no live installation |

Private links require authorized access. CI uses disposable synthetic curriculum and infrastructure. PR merge-preview test source may be identical to the candidate tree but is not proof of actual deployed image identity. The rollback rehearsal starts strict comparisons after normal startup maintenance. No independent human approvals were manufactured.

## Epic issue reconciliation
| Issue | Engineering status | Keep open because |
| --- | --- | --- |
| #309 | Inventory query and validator prepared | Actual approved live read-only inventory, canonical IDs, owner decisions |
| #310 | Versioned contracts, additive migration and synthetic compatibility verified | Real staging clone/release evidence |
| #311 | Deterministic scoring, retry/cooldown and manual settlement implemented and tested | Owner decisions and authenticated journey verification |
| #312 | Provisional calibration examples for 119 written items | Independent grading calibration; live AI evaluator is separate future scope |
| #313 | Private import/validation and protected bank workflow tested | Real canonical bindings, independent reviews and protected staging import |
| #314 | Learner/reviewer flow implemented; automated HTTP and browser coverage | Authenticated manual journey/accessibility QA |
| #315 | Legacy session/progress/entitlement regression and rollback verified synthetically | Actual staging compatibility and owner-approved cohort/reward mappings |
| #316 | Pilot banks revalidated mechanically within full expansion | Independent exact-digest pilot review and usability acceptance |
| #317 | All 60 private draft banks mechanically validated | Independent reviews, canonical mapping and approved import |
| #318 | Legacy certificate compatibility checks passed | V2 certificate policy and actual staging verification |
| #319 | Catalogue/progress implementation and aggregate monitoring tooling | Live catalogue verification and learning-quality analytics acceptance |
| #320 | Consolidated automated certification PASS | Actual staging deployment identity, authenticated UAT and sign-off |
| #321 | Isolated rollback PASS and guarded-operations draft | Owner-authorized rollout, live monitoring wiring, runtime activation and production sign-off |
| #358–362 | Five private content packs authored, included in 60-bank validation | Each pack still requires actual canonical module binding, independent review and protected staging acceptance |
| #308 | Engineering milestone complete for certified #368 scope | Parent remains open through actual acceptance |

## Handover sequence
1. DevOps: confirm current staging head and PR #368 source tree, approved target and immutable images; take protected backup and obtain staging deployment authorization. If SHA/base changes, revalidate the actual deployed revision. Do not deploy to production.
2. Deploy approved candidate with expansion OFF; check release identity, health, legacy login, subscriptions, JazzCash sandbox, progress and certificates. Record only approved aggregate test evidence. The read-only smoke helper uses the configured canonical staging URL; verify environment/host ownership first (historical #320 host and current smoke configuration differ). Do not assume either hostname is staging based on name alone.
3. Obtain verified canonical inventory (37 existing / 23 proposed module targets), independently review exact private bank digests and map actual objectives. No guessed IDs, no auto-publish. Authorize restricted test cohort and reviewer grants under approved procedures.
4. QA: test all ten course journeys, 60 module banks, objective and written assessment flows, retry, cooldown, resume, concurrency, progress, accessibility, legacy/entitlement/payment regressions. Record defect retests and approval evidence.
5. Keep production NO-GO until all #320/#321 gates are signed. Separate #369 runtime integration, trusted signing keys, owner-managed monitoring collector/scheduler/destination and real delivery checks are pending. No automatic feature enablement or production changes.

## Closure policy
Close only the narrow automated engineering milestone, not the original acceptance issues whose written definitions of done still require real-world evidence. No merge, branch deletion, publication, grant, deployment or activation is authorized by this document.
