import assert from "node:assert/strict";
import { readFileSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_LOG_BYTES = 25 * 1024 * 1024;
const shaPattern = /^[a-f0-9]{40}$/;
const keys = [
  "pendingTotal",
  "pendingCurrent",
  "pendingHistoricalOrUnavailable",
  "pendingWithoutReviewer",
  "pendingOver24h",
  "oldestCurrentSeconds",
  "submissions15m",
  "reviews15m",
];
const route = /^\/v1\/assessments\/expansion(?:\/|$)/;
const count = (n) => Number.isSafeInteger(n) && n >= 0;

// The caller must supply complete, single-release log exports for all API instances.
// Only bounded aggregate counts leave this function; raw paths and request IDs are discarded.
export function summarizeLogs(text, asOf) {
  assert.equal(typeof text, "string");
  assert.ok(Buffer.byteLength(text) <= MAX_LOG_BYTES, "Log limit exceeded");
  assert.ok(Number.isFinite(asOf));
  const starts = new Map();
  const completed = new Set();
  let malformed = 0,
    requests = 0,
    errors5xx = 0,
    throttled = 0,
    conflicts = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      malformed++;
      continue;
    }
    if (
      !x ||
      typeof x !== "object" ||
      typeof x.reqId !== "string" ||
      !Number.isFinite(x.time) ||
      x.time > asOf
    )
      continue;
    if (x.msg === "incoming request") {
      if (typeof x.req?.url !== "string") continue;
      const path = x.req.url.split("?")[0];
      if (route.test(path) && x.time >= asOf - WINDOW_MS) {
        if (starts.has(x.reqId)) malformed++;
        starts.set(x.reqId, x.time);
      }
    } else if (x.msg === "request completed" && starts.has(x.reqId)) {
      if (completed.has(x.reqId)) {
        malformed++;
        continue;
      }
      const status = x.res?.statusCode;
      if (
        !Number.isInteger(status) ||
        status < 100 ||
        status > 599 ||
        x.time < starts.get(x.reqId)
      ) {
        malformed++;
        continue;
      }
      completed.add(x.reqId);
      requests++;
      if (status >= 500) errors5xx++;
      if (status === 429) throttled++;
      if (status === 409) conflicts++;
    }
  }
  return {
    requests,
    errors5xx,
    throttled,
    conflicts,
    incomplete: starts.size - completed.size,
    malformed,
  };
}

export function evaluate(snapshot, traffic, context, now = Date.now()) {
  assert.ok(["staging", "production"].includes(context.environment));
  assert.match(context.releaseSha, shaPattern);
  assert.equal(typeof context.logsComplete, "boolean");
  assert.equal(snapshot.schemaVersion, "skillup-expansion-db-monitor-v1");
  const time = Date.parse(snapshot.asOf);
  assert.ok(
    Number.isFinite(time) && time <= now + 30000 && now - time <= WINDOW_MS,
    "Stale snapshot",
  );
  for (const key of keys) assert.ok(count(snapshot[key]), "Invalid database count");
  assert.equal(
    snapshot.pendingTotal,
    snapshot.pendingCurrent + snapshot.pendingHistoricalOrUnavailable,
  );
  assert.ok(
    snapshot.pendingWithoutReviewer <= snapshot.pendingCurrent &&
      snapshot.pendingOver24h <= snapshot.pendingCurrent,
  );
  assert.ok(snapshot.pendingCurrent > 0 || snapshot.oldestCurrentSeconds === 0);
  for (const key of ["requests", "errors5xx", "throttled", "conflicts", "incomplete", "malformed"])
    assert.ok(count(traffic[key]));
  assert.ok(traffic.errors5xx + traffic.throttled + traffic.conflicts <= traffic.requests);
  const alerts = [];
  const add = (code, severity, action) => alerts.push({ code, severity, action });
  if (!context.logsComplete || traffic.malformed > 0 || traffic.incomplete > 0) {
    add("TELEMETRY_INCOMPLETE", "BLOCKED", "Verify complete release-scoped logs and rerun.");
  }
  if (snapshot.pendingWithoutReviewer > 0) {
    add(
      "REVIEWER_UNAVAILABLE",
      "CRITICAL",
      "Check authorized reviewer coverage; do not bypass grant controls.",
    );
  }
  if (snapshot.oldestCurrentSeconds >= 172800 || snapshot.pendingCurrent >= 50) {
    add("GRADING_BACKLOG", "CRITICAL", "Stop cohort expansion and investigate reviewer capacity.");
  } else if (snapshot.oldestCurrentSeconds >= 86400 || snapshot.pendingCurrent >= 20) {
    add("GRADING_BACKLOG", "WARNING", "Review queue age and reviewer capacity.");
  }
  if (snapshot.pendingHistoricalOrUnavailable > 0) {
    add(
      "HISTORICAL_PENDING",
      "WARNING",
      "Review historical or withdrawn-bank attempts without rewriting history.",
    );
  }
  const rate = traffic.requests ? traffic.errors5xx / traffic.requests : 0;
  if (traffic.errors5xx >= 5 || (traffic.errors5xx >= 3 && rate >= 0.05)) {
    add(
      "EXPANSION_5XX",
      "CRITICAL",
      "Investigate release-scoped errors; consider authorized feature rollback.",
    );
  } else if (traffic.errors5xx > 0 && rate >= 0.02) {
    add("EXPANSION_5XX", "WARNING", "Investigate server errors.");
  }
  if (traffic.throttled >= 10 && traffic.throttled / traffic.requests >= 0.1) {
    add("THROTTLE_SPIKE", "WARNING", "Inspect capacity and rate-limit patterns.");
  }
  const decision = alerts.some((x) => x.severity === "CRITICAL")
    ? "CRITICAL"
    : alerts.some((x) => x.severity === "BLOCKED")
      ? "BLOCKED"
      : alerts.some((x) => x.severity === "WARNING")
        ? "WARNING"
        : traffic.requests === 0
          ? "NO_TRAFFIC"
          : "OK";
  return {
    schemaVersion: "skillup-expansion-monitor-v1",
    environment: context.environment,
    releaseSha: context.releaseSha,
    asOf: new Date(time).toISOString(),
    windowMinutes: 15,
    database: Object.fromEntries(keys.map((k) => [k, snapshot[k]])),
    traffic: Object.fromEntries(
      ["requests", "errors5xx", "throttled", "conflicts", "incomplete", "malformed"].map((k) => [
        k,
        traffic[k],
      ]),
    ),
    alerts,
    decision,
    productionAuthorized: false,
    thresholds: "proposed-v1-owner-approval-required",
  };
}
function protectedText(file, max) {
  assert.ok(isAbsolute(file) && process.getuid);
  const s = lstatSync(file);
  assert.ok(
    s.isFile() &&
      !s.isSymbolicLink() &&
      s.nlink === 1 &&
      s.uid === process.getuid() &&
      !(s.mode & 0o077) &&
      s.size <= max,
  );
  return readFileSync(file, "utf8");
}
function main() {
  const [environment, releaseSha, snapshotPath, logPath, coverage, output] = process.argv.slice(2);
  assert.ok(output && isAbsolute(output) && ["complete", "incomplete"].includes(coverage));
  const snapshot = JSON.parse(protectedText(snapshotPath, 100000));
  const traffic = summarizeLogs(protectedText(logPath, MAX_LOG_BYTES), Date.parse(snapshot.asOf));
  const report = evaluate(snapshot, traffic, {
    environment,
    releaseSha,
    logsComplete: coverage === "complete",
  });
  mkdirSync(output, { mode: 0o700 });
  const stat = lstatSync(output);
  assert.ok(
    stat.isDirectory() &&
      !stat.isSymbolicLink() &&
      stat.uid === process.getuid() &&
      !(stat.mode & 0o077),
  );
  writeFileSync(join(output, "assessment-monitor.json"), JSON.stringify(report, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  // Local machine-readable alert delivery. No secrets, recipient addresses or external actions.
  console.log(
    JSON.stringify({ decision: report.decision, environment, releaseSha, alerts: report.alerts }),
  );
  process.exitCode =
    report.decision === "CRITICAL" || report.decision === "BLOCKED"
      ? 2
      : report.decision === "WARNING"
        ? 1
        : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch {
    console.error("Assessment monitor blocked: invalid, stale or unavailable input.");
    process.exitCode = 2;
  }
}
