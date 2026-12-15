import assert from "node:assert/strict";
export function heartbeatReport(heartbeat, environment, releaseSha, now = Date.now()) {
  assert.ok(["staging", "production"].includes(environment));
  assert.match(releaseSha, /^[a-f0-9]{40}$/);
  const at = Date.parse(heartbeat?.completedAt);
  const healthy =
    heartbeat?.schemaVersion === "skillup-monitor-heartbeat-v1" &&
    heartbeat.environment === environment &&
    heartbeat.releaseSha === releaseSha &&
    heartbeat.notificationDelivery === "ACKNOWLEDGED" &&
    Number.isFinite(at) &&
    at <= now + 30_000 &&
    now - at <= 12 * 60_000;
  return {
    environment,
    releaseSha,
    asOf: new Date(now).toISOString(),
    decision: healthy ? "OK" : "CRITICAL",
    alerts: healthy ? [] : [{ code: "MONITOR_HEARTBEAT_MISSED", severity: "CRITICAL" }],
  };
}
