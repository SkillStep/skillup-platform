import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, summarizeLogs } from "./expansion-monitor.mjs";
const now = Date.parse("2026-12-15T10:00:00Z");
const db = {
  schemaVersion: "skillup-expansion-db-monitor-v1",
  asOf: new Date(now).toISOString(),
  pendingTotal: 0,
  pendingCurrent: 0,
  pendingHistoricalOrUnavailable: 0,
  pendingWithoutReviewer: 0,
  pendingOver24h: 0,
  oldestCurrentSeconds: 0,
  submissions15m: 0,
  reviews15m: 0,
};
const traffic = {
  requests: 100,
  errors5xx: 0,
  throttled: 0,
  conflicts: 0,
  incomplete: 0,
  malformed: 0,
};
const ctx = { environment: "staging", releaseSha: "a".repeat(40), logsComplete: true };
const check = (d = {}, t = {}, c = {}) =>
  evaluate({ ...db, ...d }, { ...traffic, ...t }, { ...ctx, ...c }, now);
const pending = (n, age = 0, unavailable = 0) => ({
  pendingTotal: n,
  pendingCurrent: n,
  oldestCurrentSeconds: age,
  pendingWithoutReviewer: unavailable,
  pendingOver24h: age >= 86400 ? n : 0,
});
test("healthy and no-traffic are distinct", () => {
  assert.equal(check().decision, "OK");
  assert.equal(check({}, { requests: 0 }).decision, "NO_TRAFFIC");
});
test("backlog age and size boundary", () => {
  assert.equal(check(pending(19, 86399)).decision, "OK");
  assert.equal(check(pending(20)).decision, "WARNING");
  assert.equal(check(pending(1, 86400)).decision, "WARNING");
  assert.equal(check(pending(1, 172800)).decision, "CRITICAL");
  assert.equal(check(pending(50)).decision, "CRITICAL");
});
test("missing eligible reviewer critical", () =>
  assert.equal(check(pending(1, 0, 1)).decision, "CRITICAL"));
test("historical pending does not inflate active queue", () =>
  assert.equal(check({ pendingTotal: 1, pendingHistoricalOrUnavailable: 1 }).decision, "WARNING"));
test("5xx count and rate thresholds", () => {
  assert.equal(check({}, { requests: 50, errors5xx: 1 }).decision, "WARNING");
  assert.equal(check({}, { requests: 60, errors5xx: 3 }).decision, "CRITICAL");
  assert.equal(check({}, { requests: 1000, errors5xx: 5 }).decision, "CRITICAL");
  assert.equal(check({}, { errors5xx: 1 }).decision, "OK");
});
test("throttle spike is separate from server errors", () =>
  assert.equal(check({}, { throttled: 10 }).decision, "WARNING"));
test("missing log coverage and incomplete requests block", () => {
  assert.equal(check({}, {}, { logsComplete: false }).decision, "BLOCKED");
  assert.equal(check({}, { incomplete: 1 }).decision, "BLOCKED");
  assert.equal(check({}, { malformed: 1 }).decision, "BLOCKED");
});
test("critical alert survives incomplete coverage", () =>
  assert.equal(check(pending(1, 0, 1), {}, { logsComplete: false }).decision, "CRITICAL"));
test("invalid, stale and inconsistent metrics rejected", () => {
  for (const d of [
    { asOf: new Date(now - 900001).toISOString() },
    { pendingTotal: 1 },
    { pendingWithoutReviewer: 1 },
    { pendingCurrent: -1 },
    { oldestCurrentSeconds: 5 },
  ])
    assert.throws(() => check(d));
  assert.throws(() => check({}, { errors5xx: 101 }));
  assert.throws(() => check({}, {}, { releaseSha: "abc" }));
});
test("only expansion request completions are counted; no raw identifiers or private fields", () => {
  const start = (id, url, time = now - 1000) => ({
    time,
    reqId: id,
    msg: "incoming request",
    req: { url, headers: { cookie: "PRIVATE" } },
  });
  const end = (id, status, time = now - 500) => ({
    time,
    reqId: id,
    msg: "request completed",
    res: { statusCode: status },
    private_response: "PRIVATE",
  });
  const log = [
    start("one", "/v1/assessments/expansion/runs/PRIVATE/submissions?token=PRIVATE"),
    end("one", 500),
    start("two", "/v1/assessments/expansion/reviews"),
    end("two", 401),
    start("three", "/v1/assessments/expansion/courses/x"),
    end("three", 409),
    start("other", "/v1/billing/status"),
    end("other", 500),
    start("old", "/v1/assessments/expansion/reviews", now - 900001),
    end("old", 500),
    start("incomplete", "/v1/assessments/expansion/reviews"),
  ]
    .map((x) => JSON.stringify(x))
    .join("\n");
  const result = summarizeLogs(log, now);
  assert.deepEqual(result, {
    requests: 3,
    errors5xx: 1,
    throttled: 0,
    conflicts: 1,
    incomplete: 1,
    malformed: 0,
  });
  assert.ok(!JSON.stringify(result).includes("PRIVATE"));
});
test("duplicate completions, malformed lines and invalid status are flagged", () => {
  const s = {
    time: now - 1000,
    reqId: "x",
    msg: "incoming request",
    req: { url: "/v1/assessments/expansion/reviews" },
  };
  const e = { time: now - 500, reqId: "x", msg: "request completed", res: { statusCode: 200 } };
  const result = summarizeLogs(
    [JSON.stringify(s), JSON.stringify(e), JSON.stringify(e), "bad"].join("\n"),
    now,
  );
  assert.equal(result.requests, 1);
  assert.equal(result.malformed, 2);
});
