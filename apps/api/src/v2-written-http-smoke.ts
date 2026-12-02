import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import Fastify from "fastify";
import { Pool } from "pg";

import { createV2SessionService } from "./v2-assessment-session.js";
import { createV2SubmissionService } from "./v2-assessment-submission.js";
import { verifyV2PilotAccess } from "./v2-pilot-access.js";
import { createV2PilotAdminService } from "./v2-pilot-admin.js";
import { createV2WrittenQueueService, registerV2WrittenQueueRoutes } from "./v2-written-queue.js";
import { createV2WrittenReviewReadService } from "./v2-written-review-read.js";
import { createV2WrittenReviewService } from "./v2-written-review.js";

const url = new URL(process.env["DATABASE_URL"] ?? "");
if (
  process.env["APP_ENV"] !== "test" ||
  process.env["CI"] !== "true" ||
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/skillup_v2_ci"
) {
  throw new Error("Isolated synthetic database required.");
}
const pool = new Pool({ connectionString: url.toString(), max: 3 });
const app = Fastify({ logger: false });
const credential = randomBytes(32).toString("hex");
const root = new URL("../../../", import.meta.url);
const run = promisify(execFile);

let stage = "fixture setup";
try {
  const legacyCounts = `select
    (select count(*)::int from challenge_attempts) as attempts,
    (select count(*)::int from learner_level_progress) as progress,
    (select count(*)::int from points_ledger) as points,
    (select count(*)::int from skill_certificate_awards) as awards`;
  const before = await pool.query(legacyCounts);
  const sql = await readFile(new URL("tools/sql/v2-written-http-fixture.sql", root), "utf8");
  await pool.query(sql);
  const target = await pool.query<{
    session_id: string;
    actor_id: string;
    reviewer_id: string;
    publisher_id: string;
    version_id: string;
    module_id: string;
    locale: "en" | "ur";
  }>(
    `select s.id as session_id, s.user_id as actor_id, g.reviewer_id,
      r.publisher_id, v.id as version_id, mv.module_id, mv.locale
      from v2_assessment_sessions s
      join v2_module_assessment_versions v on v.id = s.assessment_version_id
      join learning_module_versions mv on mv.id = v.module_version_id
      join v2_written_reviewer_grants g on g.assessment_version_id = v.id
      join v2_assessment_pilot_releases r on r.assessment_version_id = v.id
      where v.version = 9902`,
  );
  assert.equal(target.rows.length, 1);
  const row = target.rows[0];
  if (!row) throw new Error("Missing synthetic learner fixture.");

  stage = "learner start and resume";
  const sessions = createV2SessionService({ pool, enabled: true });
  const submissions = createV2SubmissionService({
    pool,
    enabled: true,
    verifyAccess: verifyV2PilotAccess,
    writtenModelRevision: "synthetic-model",
  });
  const session = await sessions.start(row.actor_id, row.module_id, row.locale);
  assert.equal(session.sessionId, row.session_id);
  assert.equal(session.items.length, 12);
  assert.equal(session.maximum, 150);
  assert.equal(session.earned, 0);
  assert.doesNotMatch(
    JSON.stringify(session),
    /Synthetic internal source|correctOptionKeys|synthetic-rubric/,
  );
  await assert.rejects(sessions.read(row.reviewer_id, row.session_id), { statusCode: 404 });

  stage = "learner choice and numeric submission";
  const choice = session.items[0];
  const written = session.items[10];
  const numeric = session.items[11];
  if (!choice || !written || !numeric) throw new Error("Missing synthetic items.");
  const choiceRequest = {
    itemId: choice.itemId,
    idempotencyKey: randomUUID(),
    response: { type: "choice", selected: ["a"] },
  };
  const first = await submissions.submit(row.actor_id, row.session_id, choiceRequest);
  assert.equal(first.awardedPoints, 10);
  assert.deepEqual(await submissions.submit(row.actor_id, row.session_id, choiceRequest), first);
  const numerical = await submissions.submit(row.actor_id, row.session_id, {
    itemId: numeric.itemId,
    idempotencyKey: randomUUID(),
    response: { type: "numeric", value: "20.05", unit: "PKR" },
  });
  assert.equal(numerical.awardedPoints, 25);

  stage = "written response and queue";
  const writtenRequest = {
    itemId: written.itemId,
    idempotencyKey: randomUUID(),
    response: { type: "written", value: "Synthetic answer" },
  };
  const unavailable = createV2SubmissionService({
    pool,
    enabled: true,
    verifyAccess: verifyV2PilotAccess,
  });
  await assert.rejects(unavailable.submit(row.actor_id, row.session_id, writtenRequest), {
    statusCode: 503,
  });
  assert.equal((await sessions.read(row.actor_id, row.session_id)).pendingAttempts, 0);
  const pending = await submissions.submit(row.actor_id, row.session_id, writtenRequest);
  assert.deepEqual(await submissions.submit(row.actor_id, row.session_id, writtenRequest), pending);
  assert.equal(pending.status, "pending");
  assert.equal(pending.awardedPoints, null);
  const snapshot = await sessions.read(row.actor_id, row.session_id);
  assert.equal(snapshot.earned, 35);
  assert.equal(snapshot.pendingAttempts, 1);
  const queued = await pool.query(
    "select model_revision, state from v2_written_grade_jobs where attempt_id = $1",
    [pending.attemptId],
  );
  assert.deepEqual(queued.rows, [{ model_revision: "synthetic-model", state: "queued" }]);
  const rotated = createV2SubmissionService({
    pool,
    enabled: true,
    verifyAccess: verifyV2PilotAccess,
    writtenModelRevision: "synthetic-next-model",
  });
  assert.deepEqual(await rotated.submit(row.actor_id, row.session_id, writtenRequest), pending);
  assert.deepEqual(
    (
      await pool.query(
        "select model_revision, state from v2_written_grade_jobs where attempt_id = $1",
        [pending.attemptId],
      )
    ).rows,
    queued.rows,
  );

  const pendingMetrics = await pool.query<{ snapshot: Record<string, number> }>(
    "select v2_pilot_operational_snapshot() as snapshot",
  );
  assert.equal(pendingMetrics.rows[0]?.snapshot["pendingWritten"], 1);
  assert.equal(pendingMetrics.rows[0]?.snapshot["orphanWrittenAttempts"], 0);

  stage = "worker HTTP claim and completion";
  registerV2WrittenQueueRoutes(app, {
    enabled: true,
    environment: "test",
    sharedSecret: credential,
    service: createV2WrittenQueueService({ pool, enabled: true }),
  });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  await run("python3", ["-m", "skillup_ai_worker.written_http_smoke_v2"], {
    cwd: fileURLToPath(root),
    timeout: 30000,
    env: {
      ...process.env,
      PYTHONPATH: fileURLToPath(new URL("services/ai-worker/src/", root)),
      V2_SYNTHETIC_QUEUE_URL: address,
      V2_SYNTHETIC_QUEUE_CREDENTIAL: credential,
    },
  });
  stage = "advisory evidence";
  const evidence = await pool.query(
    `select j.state, c.proposed_points, c.requires_review,
      exists(select 1 from v2_assessment_settlements z where z.attempt_id = j.attempt_id)
        as settled
      from v2_written_grade_jobs j
      join v2_written_grade_candidates c on c.attempt_id = j.attempt_id
      where j.attempt_id = $1`,
    [pending.attemptId],
  );
  assert.deepEqual(evidence.rows, [
    { state: "review", proposed_points: 15, requires_review: true, settled: false },
  ]);
  stage = "review detail and settlement";
  const reader = createV2WrittenReviewReadService({ pool, enabled: true });
  const detail = await reader.read(row.reviewer_id, pending.attemptId);
  assert.equal(detail.response, "Synthetic answer");
  const reviewer = createV2WrittenReviewService({ pool, enabled: true });
  const receipt = await reviewer.settle(row.reviewer_id, pending.attemptId, {
    evaluatorVersion: detail.evaluatorVersion,
    criteria: { accuracy: 4, reasoning: 4, completeness: 4, practical_relevance: 4, clarity: 4 },
  });
  assert.equal(receipt.awardedPoints, 20);
  const replay = await submissions.submit(row.actor_id, row.session_id, writtenRequest);
  assert.equal(replay.status, "settled");
  assert.equal(replay.awardedPoints, 20);
  assert.deepEqual(await reader.list(row.reviewer_id), []);
  stage = "learner final score and legacy isolation";
  const settled = await sessions.read(row.actor_id, row.session_id);
  assert.equal(settled.earned, 55);
  assert.equal(settled.pendingAttempts, 0);
  assert.equal(settled.complete, false);
  stage = "learner full module completion";
  for (const item of session.items.slice(1, 10)) {
    if (item.type !== "choice") throw new Error("Unexpected synthetic item.");
    const answer = { type: "choice", selected: item.selectionLimit === 2 ? ["a", "b"] : ["a"] };
    const receipt = await submissions.submit(row.actor_id, row.session_id, {
      itemId: item.itemId,
      idempotencyKey: randomUUID(),
      response: answer,
    });
    assert.equal(receipt.awardedPoints, 10);
  }
  const completed = await sessions.read(row.actor_id, row.session_id);
  assert.equal(completed.maximum, 150);
  assert.equal(completed.earned, 145);
  assert.equal(completed.complete, true);
  assert.equal(completed.passed, true);

  stage = "best-credit retry and legacy isolation";
  const retry = await submissions.submit(row.actor_id, row.session_id, {
    itemId: choice.itemId,
    idempotencyKey: randomUUID(),
    response: { type: "choice", selected: ["b"] },
  });
  assert.equal(retry.awardedPoints, 0);
  const best = await sessions.read(row.actor_id, row.session_id);
  assert.equal(best.earned, 145);
  assert.equal(best.passed, true);
  assert.equal(best.items[0]?.attemptsUsed, 2);
  const finalMetrics = await pool.query<{ snapshot: Record<string, number> }>(
    "select v2_pilot_operational_snapshot() as snapshot",
  );
  assert.deepEqual(finalMetrics.rows[0]?.snapshot, {
    activeReleases: 1,
    activeCohortGrants: 1,
    sessions: 1,
    completedSessions: 1,
    passedSessions: 1,
    pendingWritten: 0,
    manualFallback: 0,
    oldestPendingSeconds: 0,
    orphanWrittenAttempts: 0,
  });
  stage = "audited pilot administration and access revocation";
  const administration = createV2PilotAdminService({
    pool,
    enabled: true,
    releaseSha: "synthetic-only",
  });
  const deniedCorrelation = randomUUID();
  await assert.rejects(
    administration.apply(row.actor_id, row.version_id, { action: "withdraw" }, deniedCorrelation),
    { statusCode: 404 },
  );
  const deniedAudit = await pool.query(
    "select action, result from privileged_audit_events where correlation_id = $1",
    [deniedCorrelation],
  );
  assert.deepEqual(deniedAudit.rows, [{ action: "v2.pilot.withdraw", result: "denied" }]);
  const correlation = randomUUID();
  await administration.apply(
    row.publisher_id,
    row.version_id,
    { action: "revoke_learner", userId: row.actor_id },
    correlation,
  );
  await assert.rejects(sessions.read(row.actor_id, row.session_id), { statusCode: 404 });
  const audit = await pool.query(
    "select action, result from privileged_audit_events where correlation_id = $1",
    [correlation],
  );
  assert.deepEqual(audit.rows, [{ action: "v2.pilot.revoke_learner", result: "succeeded" }]);
  stage = "emergency withdrawal";
  const security = await pool.query<{ id: string }>("insert into users default values returning id");
  const securityId = security.rows[0]?.id;
  if (!securityId) throw new Error("Missing synthetic security administrator.");
  await pool.query("insert into admin_principals(user_id, status) values ($1, 'active')", [
    securityId,
  ]);
  await pool.query(
    "insert into admin_role_assignments(user_id, role, reason) values ($1, 'security_admin', 'Synthetic emergency fixture')",
    [securityId],
  );
  await assert.rejects(
    administration.apply(
      securityId,
      row.version_id,
      { action: "grant_learner", userId: row.actor_id, durationHours: 1 },
      randomUUID(),
    ),
    { statusCode: 404 },
  );
  await assert.rejects(
    administration.apply(
      row.publisher_id,
      row.version_id,
      { action: "emergency_withdraw", reasonCode: "security" },
      randomUUID(),
    ),
    { statusCode: 404 },
  );
  const emergencyCorrelation = randomUUID();
  await administration.apply(
    securityId,
    row.version_id,
    { action: "emergency_withdraw", reasonCode: "security" },
    emergencyCorrelation,
  );
  const emergencyAudit = await pool.query(
    "select action, result, metadata from privileged_audit_events where correlation_id = $1",
    [emergencyCorrelation],
  );
  assert.deepEqual(emergencyAudit.rows, [
    {
      action: "v2.pilot.emergency_withdraw",
      result: "succeeded",
      metadata: { reasonCode: "security" },
    },
  ]);
  const withdrawn = await pool.query<{ withdrawn: boolean }>(
    "select withdrawn_at is not null as withdrawn from v2_assessment_pilot_releases where assessment_version_id = $1",
    [row.version_id],
  );
  assert.equal(withdrawn.rows[0]?.withdrawn, true);
  await assert.rejects(
    administration.apply(securityId, row.version_id, { action: "withdraw" }, randomUUID()),
    { statusCode: 404 },
  );
  const after = await pool.query(legacyCounts);
  assert.deepEqual(after.rows, before.rows);
  console.log("V2 learner, loopback worker and independent human settlement smoke passed.");
} catch (error) {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  const diagnostic = typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "unknown";
  throw new Error(`Synthetic V2 smoke failed at ${stage} (${diagnostic}); no payload logged.`);
} finally {
  await app.close();
  await pool.end();
}
