import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { evaluate, summarizeLogs } from "./expansion-monitor.mjs";

const codes = new Set([
  "TELEMETRY_INCOMPLETE",
  "REVIEWER_UNAVAILABLE",
  "GRADING_BACKLOG",
  "HISTORICAL_PENDING",
  "EXPANSION_5XX",
  "THROTTLE_SPIKE",
  "INPUT_UNAVAILABLE",
  "MONITOR_HEARTBEAT_MISSED",
]);
const severities = new Set(["BLOCKED", "CRITICAL", "WARNING"]);
const sha = /^[a-f0-9]{40}$/;
const reminderMs = 60 * 60_000;
const hash = (s) => createHash("sha256").update(s).digest("hex");
export function snapshotReport(input, logs, environment, releaseSha, now = Date.now()) {
  assert.equal(input.environment, environment);
  assert.equal(input.releaseSha, releaseSha);
  assert.equal(typeof input.logsComplete, "boolean");
  const snapshot = input.snapshot;
  return evaluate(
    snapshot,
    summarizeLogs(logs, Date.parse(snapshot.asOf)),
    { environment, releaseSha, logsComplete: input.logsComplete },
    now,
  );
}
export function unavailableReport(environment, releaseSha, now = Date.now()) {
  return {
    environment,
    releaseSha,
    asOf: new Date(now).toISOString(),
    decision: "BLOCKED",
    alerts: [{ code: "INPUT_UNAVAILABLE", severity: "BLOCKED" }],
  };
}
export function notificationPlan(report, old, now = Date.now()) {
  assert.ok(["staging", "production"].includes(report.environment));
  assert.match(report.releaseSha, sha);
  assert.ok(["OK", "NO_TRAFFIC", "WARNING", "CRITICAL", "BLOCKED"].includes(report.decision));
  assert.equal(old.schemaVersion, 1);
  assert.equal(old.environment, report.environment);
  assert.equal(old.releaseSha, report.releaseSha);
  assert.ok(old.active && typeof old.active === "object" && !Array.isArray(old.active));
  const active = {};
  for (const [code, entry] of Object.entries(old.active)) {
    assert.ok(codes.has(code) && severities.has(entry.severity));
    assert.ok(Number.isSafeInteger(entry.lastSent) && entry.lastSent <= now);
    active[code] = { severity: entry.severity, lastSent: entry.lastSent };
  }
  const current = new Map();
  for (const alert of report.alerts) {
    assert.ok(codes.has(alert.code) && severities.has(alert.severity) && !current.has(alert.code));
    current.set(alert.code, alert.severity);
  }
  assert.ok(Number.isSafeInteger(old.sequence) && old.sequence >= 0);
  let sequence = old.sequence;
  const events = [];
  const emit = (code, severity, kind, previous) => {
    sequence++;
    assert.ok(Number.isSafeInteger(sequence));
    const id = hash(
      [
        report.environment,
        report.releaseSha,
        code,
        severity,
        kind,
        previous ?? "initial",
        sequence,
      ].join("|"),
    );
    events.push({
      id,
      environment: report.environment,
      releaseSha: report.releaseSha,
      code,
      severity,
      kind,
    });
  };
  for (const [code, severity] of current) {
    const prior = active[code];
    if (!prior || prior.severity !== severity || now - prior.lastSent >= reminderMs) {
      emit(
        code,
        severity,
        prior ? (prior.severity === severity ? "REMINDER" : "CHANGED") : "OPEN",
        prior?.lastSent,
      );
      active[code] = { severity, lastSent: now };
    }
  }
  // An incomplete or no-traffic observation never clears earlier incidents.
  const reliable =
    !["BLOCKED", "NO_TRAFFIC"].includes(report.decision) &&
    !current.has("TELEMETRY_INCOMPLETE") &&
    !current.has("INPUT_UNAVAILABLE");
  if (reliable) {
    for (const [code, entry] of Object.entries(active)) {
      if (!current.has(code)) {
        emit(code, entry.severity, "RESOLVED", entry.lastSent);
        delete active[code];
      }
    }
  }
  return {
    events,
    next: {
      schemaVersion: 1,
      environment: report.environment,
      releaseSha: report.releaseSha,
      sequence,
      active,
    },
  };
}
export async function deliver(event, options, fetcher = fetch, logger = console.log) {
  assert.ok(codes.has(event.code) && severities.has(event.severity) && sha.test(event.releaseSha));
  assert.ok(["staging", "production"].includes(event.environment));
  assert.ok(["OPEN", "CHANGED", "REMINDER", "RESOLVED"].includes(event.kind));
  assert.match(event.id, /^[a-f0-9]{64}$/);
  const body = JSON.stringify({
    id: event.id,
    environment: event.environment,
    releaseSha: event.releaseSha,
    code: event.code,
    severity: event.severity,
    kind: event.kind,
  });
  if (options.adapter === "journal") {
    logger(body);
    return;
  }
  assert.equal(options.adapter, "https");
  const url = new URL(options.url);
  assert.equal(url.protocol, "https:");
  assert.ok(!url.username && !url.password && !url.search && !url.hash);
  assert.equal(url.origin, options.approvedOrigin);
  assert.ok(typeof options.token === "string" && options.token.length >= 16);
  const r = await fetcher(url.href, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + options.token,
      "idempotency-key": event.id,
    },
    body,
  });
  await r.body?.cancel();
  assert.ok(r.status >= 200 && r.status < 300, "Notification rejected");
}

// Persist the full outbox before delivery; a crash or partial delivery can only replay the same IDs.
export async function flushOutbox(state, persist, send) {
  assert.ok(Array.isArray(state.outbox) && state.outbox.length <= 16);
  for (const event of state.outbox) {
    assert.equal(event.environment, state.environment);
    assert.equal(event.releaseSha, state.releaseSha);
    await send(event);
  }
  const next = { ...state, outbox: [] };
  await persist(next);
  return next;
}
