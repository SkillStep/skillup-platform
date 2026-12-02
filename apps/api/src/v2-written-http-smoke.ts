import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import Fastify from "fastify";
import { Pool } from "pg";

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

try {
  const before = await pool.query("select count(*)::int as total from points_ledger");
  const sql = await readFile(new URL("tools/sql/v2-written-http-fixture.sql", root), "utf8");
  await pool.query(sql);
  const target = await pool.query<{ attempt_id: string; reviewer_id: string }>(
    `select j.attempt_id, g.reviewer_id from v2_written_grade_jobs j
      join v2_assessment_attempts a on a.id = j.attempt_id
      join v2_module_assessment_versions v on v.id = a.assessment_version_id
      join v2_written_reviewer_grants g on g.assessment_version_id = v.id
      where v.version = 9902 and j.state = 'queued'`,
  );
  assert.equal(target.rows.length, 1);
  const row = target.rows[0];
  if (!row) throw new Error("Missing synthetic queue fixture.");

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
  const evidence = await pool.query(
    `select j.state, c.proposed_points, c.requires_review,
      exists(select 1 from v2_assessment_settlements z where z.attempt_id = j.attempt_id)
        as settled
      from v2_written_grade_jobs j
      join v2_written_grade_candidates c on c.attempt_id = j.attempt_id
      where j.attempt_id = $1`,
    [row.attempt_id],
  );
  assert.deepEqual(evidence.rows, [
    { state: "review", proposed_points: 15, requires_review: true, settled: false },
  ]);
  const reader = createV2WrittenReviewReadService({ pool, enabled: true });
  const detail = await reader.read(row.reviewer_id, row.attempt_id);
  assert.equal(detail.response, "Synthetic answer");
  const reviewer = createV2WrittenReviewService({ pool, enabled: true });
  const receipt = await reviewer.settle(row.reviewer_id, row.attempt_id, {
    evaluatorVersion: detail.evaluatorVersion,
    criteria: { accuracy: 4, reasoning: 4, completeness: 4, practical_relevance: 4, clarity: 4 },
  });
  assert.equal(receipt.awardedPoints, 20);
  assert.deepEqual(await reader.list(row.reviewer_id), []);
  const after = await pool.query("select count(*)::int as total from points_ledger");
  assert.deepEqual(after.rows, before.rows);
  console.log("V2 loopback worker, PostgreSQL advisory evidence and human settlement passed.");
} catch {
  throw new Error("Synthetic V2 worker-to-review smoke failed; no private payload logged.");
} finally {
  await app.close();
  await pool.end();
}
