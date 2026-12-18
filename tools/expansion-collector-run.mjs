import assert from "node:assert/strict";
import { mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { readProtected, ownerDir, replaceState } from "./expansion-ops-io.mjs";
import { collectMonitor } from "./expansion-monitor-collect.mjs";
import { heartbeatReport } from "./expansion-monitor-heartbeat.mjs";
import {
  notificationPlan,
  deliver,
  flushOutbox,
  unavailableReport,
} from "./expansion-notification.mjs";
const json = (p) => JSON.parse(readProtected(p));

async function main() {
  const [mode, environment, releaseSha, input, stateDir] = process.argv.slice(2);
  assert.ok(
    ["collect", "watchdog"].includes(mode) &&
      environment === "staging" &&
      /^[a-f0-9]{40}$/.test(releaseSha),
  );
  ownerDir(stateDir);
  const lock = join(stateDir, "lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    let state;
    try {
      state = json(join(stateDir, "state.json"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      state = { schemaVersion: 1, environment, releaseSha, sequence: 0, active: {}, outbox: [] };
    }
    assert.equal(state.environment, environment);
    assert.equal(state.releaseSha, releaseSha);
    const persist = (x) => replaceState(stateDir, x);
    const send = (event) =>
      deliver(event, {
        adapter: process.env.SKILLUP_MONITOR_ADAPTER ?? "journal",
        url: process.env.SKILLUP_MONITOR_WEBHOOK_URL,
        approvedOrigin: process.env.SKILLUP_MONITOR_APPROVED_ORIGIN,
        token: process.env.SKILLUP_MONITOR_WEBHOOK_TOKEN,
      });
    if (state.outbox?.length) state = await flushOutbox(state, persist, send);
    let report;
    if (mode === "collect") {
      try {
        const config = json(input);
        assert.equal(config.environment, environment);
        assert.equal(config.releaseSha, releaseSha);
        report = collectMonitor(config);
      } catch {
        report = unavailableReport(environment, releaseSha);
      }
    } else {
      let hb = null;
      try {
        hb = json(input);
      } catch {}
      report = heartbeatReport(hb, environment, releaseSha);
    }
    const plan = notificationPlan(report, state);
    const pending = { ...plan.next, outbox: plan.events };
    persist(pending);
    replaceState(stateDir, { ...report, notificationDelivery: "PENDING" }, "monitor.json");
    await flushOutbox(pending, persist, send);
    replaceState(stateDir, { ...report, notificationDelivery: "ACKNOWLEDGED" }, "monitor.json");
    if (mode === "collect")
      replaceState(
        stateDir,
        {
          schemaVersion: "skillup-monitor-heartbeat-v1",
          environment,
          releaseSha,
          completedAt: new Date().toISOString(),
          notificationDelivery: "ACKNOWLEDGED",
          decision: report.decision,
        },
        "heartbeat.json",
      );
    console.log(
      JSON.stringify({
        event: mode === "collect" ? "assessment_monitor_heartbeat" : "assessment_monitor_watchdog",
        environment,
        releaseSha,
        decision: report.decision,
      }),
    );
    process.exitCode = ["CRITICAL", "BLOCKED"].includes(report.decision)
      ? 2
      : report.decision === "WARNING"
        ? 1
        : 0;
  } finally {
    rmdirSync(lock);
  }
}
main().catch(() => {
  console.error("Assessment monitoring execution blocked.");
  process.exitCode = 2;
});
