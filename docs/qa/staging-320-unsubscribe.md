# SkillUp Premium cancellation on Codistan staging

## Learner experience

The account action and the JazzCash number form both use the signed-in learner's account. Guests sign in and return to the form. They must confirm the cancellation. No phone number goes into the return URL. The learner can use Account if the checkout number differs from the verified phone or an active wallet link.

A successful cancellation stops renewal and immediately ends active and grace access. Learning history stays intact. Wallet unlinking is separate from cancellation. A learner who purchases again receives a new subscription ID.

## API contract

All three POST routes require a trusted origin and an authenticated learner. The account calls `/v1/commercial/premium/unsubscribe` once. The form calls its `/lookup` and `/confirm` subroutes with the number and sends `confirm: true` on the second request. Callers cannot select another account or supply a provider subscription ID. A missing session returns 401. An unmatched number follows the same path as no plan, with 404 on lookup and 409 on confirmation.

With external billing enabled, read the learner's status, validate the plan and cancel open renewals. Confirm closure of every target against a fresh provider response. A concurrent 404 alone is insufficient. Conflicting state, missing status data, unknown plans or upstream failure return 503. Retry by reading status again. A partial provider cancellation may already have succeeded. Never issue a replacement subscription to compensate.

Status refreshes, webhooks and cancellation use the same per-learner transaction lock. The existing commercial event log stores a one-way key for each cancelled subscription so stale activation cannot unlock access. Retain this evidence for the life of the subscription record. A successful response requires `cancelled: true`. An inactive account returns 409 without revoking an unrelated linked wallet.

## Staging verification and recovery

Use disposable learners. Check both paths on desktop and touch, including keeping a plan, another learner's number, repeated confirmation, reload, stale activation and a new plan. Test payment failure and replay with a controlled provider. Separately verify the hosted sandbox with its operator. Record only counts and masked outcomes.

Stop rollout for any ownership violation, renewed debit, unexpected entitlement change, false success, missing audit evidence or recurring 503. Preserve provider events. Compare the provider state, local access and latest cancellation marker before retrying. Escalate discrepancies to billing support.

No schema migration, price change or new flag is required. If recovery is needed, suspend cancellation traffic and reconcile in-flight requests first. Restore both prior staging images from the verified release record and keep the database and cancellation history intact. The old build lacks the stale-event guard. Keep affected actions restricted until a corrected build passes the full checks again. Never restore an old database over current learner or payment records.
