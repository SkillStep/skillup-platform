# V2 read-only inventory operator runbook (#309)

**Status: inventory query pack prepared; production/staging results not yet collected.**
Audited main: `69f0301505be83bff5ee5fc0ba36cc3c1b571201`. Staging deploy [46725957306](https://github.com/SkillStep/skillup-platform/actions/runs/46725957306) succeeded; corresponding [certification 46726970112](https://github.com/SkillStep/skillup-platform/actions/runs/46726970112) failed at mandatory certification. Its history audit was skipped. Do not use the older successful test suite as the current release's proof.

## Run (authorized operator only)
1. Verify environment and actual deployed artifact SHA/image digest with the deployment owner. Use a separately provisioned least-privilege **read-only** PostgreSQL role, not an app/migration credential. Configure PG service credentials locally without shell history or logs.
2. In a protected working directory, execute:
   `psql -X -v ON_ERROR_STOP=1 -d 'service=skillup_audit_readonly' -f tools/sql/v2-readonly-inventory.sql > v2-inventory.private.txt`
   Use the matching service per environment; confirm you are connected to the intended database. SQL starts a repeatable-read read-only transaction, has a statement/lock timeout, and rolls back. No migration/seed/import.
3. Run against sanitized staging first. Check canonical skills vs playable graph; compare published version selection with public catalog API and real authenticated routes. Confirm assessment kind, objective count, actual standalone practice sections, per-level/session max points, published keys/evaluator existence (never inspect/output key values).
4. Review **only aggregates and content IDs** for issue updates; do not post private DB artifacts, actual responses or user identifiers. Metadata fingerprint is change detection, not a security/content signature. Validate the raw entitlement status/windows against actual access service, including grace and cancellation; don't infer Premium access solely from the raw SQL. Capture separately actual application-level entitled Free/Premium/expired/cancelled paths and unsubscribe regression evidence.
5. Preserve baseline artifact securely, compare same snapshot/definitions after staging migration, and obtain product decisions (six-module definition; extra assessed sections; 70% module threshold versus 80% V1 certificate; cohort/legacy mapping; best valid item credit and XP policy; V2 certificate boundary; authorized provider and human reviewer assignments).

## Current blockers
- Actual authorized DB connection, live production SHA and application-level aggregate evidence unavailable from repository access alone.
- Private repository metadata confirms private visibility and connector access; actual ACL/backup/restore security approval and content quality review remain necessary.
- Latest staging certification failure needs investigation before accepting any new V2 candidate.
- No signed product/security decisions recorded by this runbook. #309 remains open; additive pure contracts and tests can be developed as isolated proposals without deployment or changing real data.
