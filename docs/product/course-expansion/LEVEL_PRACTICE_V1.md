# V2 level practice — phases 1–4 candidate (#320)

**Development only.** Baseline is staging commit `6831437e7e5051b3c0204e701e5270be5a8284f0`.
No content import, deployment, publication, live database write or production operation is authorized by this branch.

## Scope and contract

The normal Skills journey is the target, not the 60 separately versioned module-assessment banks.
The 28 Dec public catalogue contained 10 skills, 60 modules and 258 levels (24 + 4×21 + 5×30).
Target 2,580 unique questions; 1,290 is the absolute 5-per-level minimum, not the delivery target.
The 100-item review pilot is one actual published level per skill. Its questions, private evaluator data and per-level audit are maintained only in the organization's private assessment repository.

- Private evaluation `policy: level_practice_v1` and matching public-payload metadata `practicePolicy: level_practice_v1` opt a **new version** into strict formative practice. A mismatched marker is unavailable, not silently downgraded.
- Choice/scenario: five distinct plausible options, one best answer; stable option IDs. Shuffle independently per version/session, with reload/resume determinism. Boolean stays binary. Ordering starts permuted; matching targets are shuffled.
- Ordering uses explicit valid sequences (including optional alternatives); matching requires a complete bijection, never duplicate keys. Evaluator validates unknown and repeated keys. Written responses accept bounded normalized variants or finite decimal values within authored tolerance. No keyword-substring grading, external model, or manual pending state for this policy.
- Feedback includes expected answer and explanation **after** submission only. Configuration failure returns retryable generic failure before an attempt insert; a same-idempotency-key retry protects ambiguous HTTP failures. Keep legacy evaluation behavior untouched for legacy versions and module assessments.
- New content must not overwrite a published version. Active old-version sessions resume on normal start after a new version exists; explicit version requests retain their original boundary. Preserve historical session/attempt/progress rows. No DB migration or reward change is performed in this candidate.

## Read-only reconciliation / publication gates

`tools/sql/level-practice-audit.sql` is a metadata-only repeatable-read query to be run by an authorized operator against a separately verified staging database. Public catalogue IDs are not canonical objective/version bindings. Compare exact IDs, titles, module ancestry, locale, objective IDs, existing scoring policies, challenge counts and max points. Version-specific certificate requirement sets and progress/reward behavior must be reconciled on a sanitized clone before any later publication; preserve issued certificates, historical progress and XP; ensure old active versions remain available and no duplicate unlock/reward. The import/publisher is intentionally out of scope until review, and a rollback must be rehearsed.

## Authoring and approval

Private pilot contract: 10 items per level, all seven formats (2 MCQ, 2 scenarios, 1 T/F, 1 ordering, 1 matching, 1 fill, 2 short response). 8+ contextual/application items per level, plausible alternatives, no option-label leaks, evidence/explanation and correct/incorrect/invalid fixtures. Source/level objective, stable IDs, deterministic grading rule and difficulty are documented per item. Global exact and lexical similarity tests are measurable; semantic near-duplicate adjudication and subject/accessibility/grading reviews are separate. AI authoring is not independent approval.

Product owner reviews the private 100-question pilot before Phase 5. Reviewers sign the exact bank digest under separate authorized identities. Before any later authorized staging import, require direct DB binding, review/publisher gates, immutable published versions, backup/rollback rehearsal and authenticated all-level QA. Full AC01–AC08 and JazzCash sandbox regression remain release gates. The prior module assessments remain distinct, including their existing grading policies.

## Candidate CI

The branch-only CI job uses fixture tests, local package builds and no environment or deployment secrets. Use the public synthetic fixture tests and private validator against the exact candidate engine. Results are **offline**, not staging certification. See issue #320 for exact commit and test status.
