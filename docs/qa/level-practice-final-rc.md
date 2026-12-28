# Level practice: final isolated release candidate

Scope: candidate based on the exact cohort/XP branch with the final bank digest pinned in the private fixture harness. This is a developer handoff, not a release approval.

## Safety boundary
- Public code branch contains only implementation/tests and digest metadata, never private lesson/question answers.
- Actual bank test executes on the private bank repository's authorized GitHub-hosted runner, guarded by repository, APP_ENV, exact loopback DB URL/user/database, and disposable confirmation. No staging/production credentials, remote DB, deployment, SSH, external payment calls, or merge.
- The actual bank 10 skills/60 courses/258 levels is reconstructed under artificial IDs for skill/course/level ancestry and test-only requirements. All actual questions, options, private evaluation, points and original question IDs are verified unchanged on the fixture DB. These are not canonical protected objective/version bindings.
- First apply within a savepoint, verify round-trip and publication constraints, rollback and verify parent snapshot; replay/commit only on temporary test DB so real HTTP and browser processes can use it. Always destroy the test DB volume. Never apply this rehearsal script to any other DB.
- Actual HTTP success/incorrect/retry/resume/idempotency/ownership/XP/certificates use local real services and private bank. Browser coverage is one level per skill plus the same level at three viewports; 120 browser questions, seven formats on each viewport. Distinguish this from full 258-level HTTP coverage. Automated keyboard/WCAG checks do not equal manual assistive-technology certification.
- Simulated payment tests use fixtures and mocked gateway responses, not merchant sandbox or money movement.

## Developer release sequence (not authorized by this candidate)
1. Freeze exact final code and private bank digests. Review/test results and unmerged code changes. The stable-level XP policy uses lowest historical published points budget; historical cohort policies and evidence remain immutable.
2. Obtain separate independent subject, accessibility and grading decisions on all 258 exact level digests. Validate 258 protected canonical bindings, objective alignment and version/order counters using read-only staging metadata. Verify old requirement sets and retain old published versions and user history. No draft may be published without all gates.
3. On an explicitly authorized disposable clone of protected staging metadata, rehearse actual import, approval and activation transaction; record successor approval time at actual atomic cutover, use rollback rehearsal before commit. Capture prior snapshot/backup, row counts, digests and history. Never backfill XP or overwrite historical evidence.
4. After separate staging authorization only, execute exact-SHA staging migration/import with operator checkpoint and real full UAT incl. accessible manual assistive tech and JazzCash sandbox. Record evidence on issue #320. Product owner review required before any production approval.
5. Rollback: inside a rehearsal transaction use savepoint/transaction rollback before any live publication. After an approved real activation, **do not delete immutable versions or historical learner evidence**. Disable expansion selection/route availability, restore prior version/cohort selection as authorized via forward-only policy changes, preserve issued/revoked awards, and use provider/DB snapshots only under separate operator-approved restore procedure. Do not run a destructive down migration with new learner evidence. Reconcile XP/cert evidence and verify legacy smoke before reopening.

No deploy, no merge, no production change. Runtime certification derives from exact isolated CI logs, not from this document alone.
