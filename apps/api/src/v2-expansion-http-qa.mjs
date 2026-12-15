import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

import Fastify from "fastify";
import { readApiConfig } from "./config.ts";
import { registerExpansionRoutes } from "./v2-expansion-service.ts";

export async function exerciseExpansionHttp({ pool, service, target, bank, plan, subject }) {
  const url = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.APP_ENV, "test");
  assert.equal(process.env.CI, "true");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/skillup_v2_ci");
  const app = Fastify({ logger: false });
  const config = readApiConfig();
  const sessions = new Map();
  const origins = new URL(config.PUBLIC_APP_URL).origin;
  const authService = {
    resolveSession: async (token) => {
      const id = sessions.get(token);
      return id ? { id } : null;
    },
  };
  registerExpansionRoutes(app, { enabled: true, config, authService, service });
  const base = "/v1/assessments/expansion";
  const measurements = [];
  const cases = [];
  const statusCounts = {};
  let recoveredConflicts = 0;
  let maxRecoveryRetries = 0;
  function headers(actor) {
    const token = randomUUID();
    sessions.set(token, actor);
    return { cookie: config.SESSION_COOKIE_NAME + "=" + token, origin: origins };
  }
  async function request(method, path, headers, payload) {
    const started = performance.now();
    const result = await app.inject({ method, url: base + path, headers, payload });
    measurements.push(performance.now() - started);
    statusCounts[result.statusCode] = (statusCounts[result.statusCode] ?? 0) + 1;
    assert.ok(result.statusCode < 500, "Unexpected synthetic HTTP server error");
    return result;
  }
  // Independent learner operations may collide on SERIALIZABLE predicate locks.
  // Only retry the same operation after a 409, with a hard bound. Never use this
  // for intentional stale-variant or competing-submission rejection assertions.
  async function recover(method, path, headers, payload, lane) {
    for (let attempt = 0; attempt <= 12; attempt++) {
      const result = await request(method, path, headers, payload);
      if (result.statusCode !== 409) {
        maxRecoveryRetries = Math.max(maxRecoveryRetries, attempt);
        assert.equal(result.statusCode, 200, "Independent learner operation must recover");
        return result;
      }
      recoveredConflicts++;
      if (attempt < 12) await delay(Math.min(200, 10 * (attempt + 1)) + lane * 7);
    }
    assert.fail("Independent learner operation exhausted conflict recovery");
  }
  async function check(name, expected, method, path, headers, payload) {
    const result = await request(method, path, headers, payload);
    assert.equal(result.statusCode, expected, name);
    assert.equal(result.headers["cache-control"], "private, no-store");
    cases.push(name);
    return result;
  }
  try {
    const learners = [];
    for (let i = 0; i < 50; i++) {
      const actor = (await pool.query("insert into users default values returning id")).rows[0].id;
      await pool.query(
        `insert into entitlements(user_id,plan_version_id,status,starts_at,ends_at)
           values($1,$2,'active',now()-interval '1 hour',now()+interval '1 hour')`,
        [actor, plan],
      );
      await pool.query(
        "insert into v2x_grants(bank_id,user_id,expires_at) values($1,$2,now()+interval '1 hour')",
        [bank, actor],
      );
      learners.push({ actor, headers: headers(actor) });
    }
    const startPath = "/modules/" + target.module_id + "/runs";
    const payload = { locale: target.locale };
    const owner = learners[0].headers;
    await check("anonymous start", 401, "POST", startPath, { origin: origins }, payload);
    await check("missing origin", 403, "POST", startPath, { cookie: owner.cookie }, payload);
    await check(
      "cross origin",
      403,
      "POST",
      startPath,
      { ...owner, origin: "https://invalid.example" },
      payload,
    );
    await check(
      "expired session",
      401,
      "POST",
      startPath,
      { ...owner, cookie: config.SESSION_COOKIE_NAME + "=unknown" },
      payload,
    );
    const reviewer = headers(subject);
    await check("reviewer without learner grant", 404, "POST", startPath, reviewer, payload);
    // Fifty independent synthetic identities; four-way batches bound the pool load.
    for (let offset = 0; offset < learners.length; offset += 4) {
      await Promise.all(
        learners.slice(offset, offset + 4).map(async (learner, lane) => {
          const result = await recover("POST", startPath, learner.headers, payload, lane);
          assert.equal(result.statusCode, 200);
          learner.run = result.json();
          assert.ok(learner.run.next);
          assert.doesNotMatch(result.body, /correctOptionKeys|private_payload|evaluatorVersion/);
        }),
      );
    }
    assert.equal(new Set(learners.map((l) => l.run.runId)).size, learners.length);
    cases.push("50 isolated learner starts with bounded conflict recovery");
    const run = learners[0].run;
    const runPath = "/runs/" + run.runId;
    const submitPath = runPath + "/submissions";
    const answer = {
      slotId: run.next.slotId,
      variantId: run.next.variantId,
      requestKey: randomUUID(),
      response: { type: "choice", selected: ["a"] },
    };
    await check("anonymous read", 401, "GET", runPath, {});
    await check("foreign read", 404, "GET", runPath, learners[1].headers);
    await check("foreign submit", 404, "POST", submitPath, learners[1].headers, answer);
    const invalidAnswers = [
      ["unknown option", { ...answer, response: { type: "choice", selected: ["x"] } }],
      ["duplicate option", { ...answer, response: { type: "choice", selected: ["a", "a"] } }],
      ["wrong response type", { ...answer, response: { type: "written", value: "synthetic" } }],
      ["empty selection", { ...answer, response: { type: "choice", selected: [] } }],
      ["forged points", { ...answer, points: 10 }],
      ["malformed request key", { ...answer, requestKey: "invalid" }],
    ];
    for (const [name, raw] of invalidAnswers) {
      await check(name, 400, "POST", submitPath, owner, raw);
    }
    const count = async (id) =>
      (await pool.query("select count(*)::int as n from v2x_attempts where run_id=$1", [id]))
        .rows[0].n;
    assert.equal(await count(run.runId), 0);
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        request("POST", submitPath, owner, { ...answer, requestKey: randomUUID() }),
      ),
    );
    assert.equal(burst.filter((r) => r.statusCode === 200).length, 1);
    assert.ok(burst.every((r) => [200, 409].includes(r.statusCode)));
    assert.equal(await count(run.runId), 1);
    cases.push("eight competing submissions; one durable attempt");
    for (let offset = 1; offset < learners.length; offset += 4) {
      await Promise.all(
        learners.slice(offset, offset + 4).map(async (learner, lane) => {
          const current = learner.run;
          const path = "/runs/" + current.runId;
          const body = {
            slotId: current.next.slotId,
            variantId: current.next.variantId,
            requestKey: randomUUID(),
            response: { type: "choice", selected: ["a"] },
          };
          learner.submission = body;
          const result = await recover("POST", path + "/submissions", learner.headers, body, lane);
          assert.equal(result.statusCode, 200);
          const replay = await recover("POST", path + "/submissions", learner.headers, body, lane);
          assert.deepEqual(replay.json(), result.json());
          assert.equal(await count(current.runId), 1);
          const read = await recover("GET", path, learner.headers, undefined, lane);
          assert.equal(read.statusCode, 200);
          assert.equal(read.json().score.earned, 10);
        }),
      );
    }
    cases.push("49 parallel learner submission/replay/read sequences");
    const resumed = learners[1];
    const resumePath = "/runs/" + resumed.run.runId;
    const oldHeaders = resumed.headers;
    sessions.delete(oldHeaders.cookie.split("=")[1]);
    await check("interrupted session denied", 401, "GET", resumePath, oldHeaders);
    resumed.headers = headers(resumed.actor);
    const restored = await check(
      "new session resumes",
      200,
      "POST",
      startPath,
      resumed.headers,
      payload,
    );
    assert.equal(restored.json().runId, resumed.run.runId);
    assert.equal(restored.json().score.earned, 10);
    const replay = await check(
      "recovered session replays original request",
      200,
      "POST",
      resumePath + "/submissions",
      resumed.headers,
      resumed.submission,
    );
    assert.equal(replay.json().points, 10);
    await check(
      "request key changed payload denied",
      409,
      "POST",
      resumePath + "/submissions",
      resumed.headers,
      { ...resumed.submission, response: { type: "choice", selected: ["b"] } },
    );
    for (const [learner, column] of [
      [learners[2], "expires_at"],
      [learners[3], "revoked_at"],
    ]) {
      // This is the disposable database only; two fixed, synthetic test actors.
      await pool.query(
        `update v2x_grants set ${column}=clock_timestamp()-interval '1 second'
           where bank_id=$1 and user_id=$2`,
        [bank, learner.actor],
      );
      const path = "/runs/" + learner.run.runId;
      await check(column + " denies read", 404, "GET", path, learner.headers);
      await check(column + " denies start", 404, "POST", startPath, learner.headers, payload);
      await check(
        column + " denies replay",
        404,
        "POST",
        path + "/submissions",
        learner.headers,
        learner.submission,
      );
    }
    const ids = learners.map((learner) => learner.run.runId);
    const integrity = (
      await pool.query(
        `select count(*)::int as attempts,count(distinct run_id)::int as runs,
           sum(points)::int as points
           from v2x_attempts where run_id=any($1::uuid[])`,
        [ids],
      )
    ).rows[0];
    assert.deepEqual(integrity, { attempts: 50, runs: 50, points: 500 });
    cases.push("all 50 runs retain exactly one 10-point attempt");
    await check("anonymous reviewer queue", 401, "GET", "/reviews", {});
    const result = await check("unassigned queue", 200, "GET", "/reviews", owner);
    assert.deepEqual(result.json(), []);
    const ordered = measurements.sort((a, b) => a - b);
    const report = {
      status: "passed_synthetic_http_only",
      syntheticLearners: learners.length,
      concurrentSubmissionBurst: burst.length,
      requests: ordered.length,
      statusCounts,
      recoveredConflicts,
      maxRecoveryRetries,
      durableAttempts: integrity.attempts,
      durablePoints: integrity.points,
      latencyMs: {
        p50: Math.round(ordered[Math.ceil(ordered.length * 0.5) - 1]),
        p95: Math.round(ordered[Math.ceil(ordered.length * 0.95) - 1]),
        max: Math.round(ordered.at(-1)),
      },
      passedCases: cases,
      publicationAllowed: false,
    };
    const output = new URL("../../../artifacts/", import.meta.url);
    await mkdir(output, { recursive: true });
    await writeFile(
      new URL("expansion-api-qa.json", output),
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report));
  } finally {
    await app.close();
  }
}
