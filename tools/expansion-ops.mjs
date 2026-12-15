import assert from "node:assert/strict";
import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verifyActivation } from "./expansion-activation-control.mjs";
import { readProtected, ownerDir, replaceState, writeNew } from "./expansion-ops-io.mjs";
import {
  snapshotReport,
  unavailableReport,
  notificationPlan,
  deliver,
  flushOutbox,
} from "./expansion-notification.mjs";
import { consolidate, reportMarkdown } from "./expansion-consolidated-qa.mjs";
const json = (p) => JSON.parse(readProtected(p));
async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "activation-preflight" && args.length === 3) {
    const result = verifyActivation(json(args[0]), json(args[1]), readProtected(args[2]));
    console.log(JSON.stringify(result));
    return;
  }
  if (mode === "monitor-tick" && args.length === 5) {
    const [environment, releaseSha, inputPath, logPath, stateDir] = args;
    assert.ok(["staging", "production"].includes(environment) && /^[a-f0-9]{40}$/.test(releaseSha));
    ownerDir(stateDir);
    const lock = join(stateDir, "lock");
    mkdirSync(lock, { mode: 0o700 }); // Fail closed if concurrent or stale lock; no automatic removal.
    try {
      let state;
      try {
        state = json(join(stateDir, "state.json"));
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
        state = { schemaVersion: 1, environment, releaseSha, sequence: 0, active: {}, outbox: [] };
      }
      let report;
      try {
        report = snapshotReport(
          json(inputPath),
          readProtected(logPath, 25 * 1024 * 1024).toString("utf8"),
          environment,
          releaseSha,
        );
      } catch {
        report = unavailableReport(environment, releaseSha);
      }
      assert.equal(state.environment, environment);
      assert.equal(state.releaseSha, releaseSha);
      const persist = (value) => replaceState(stateDir, value);
      const send = (event) =>
        deliver(event, {
          adapter: process.env.SKILLUP_MONITOR_ADAPTER ?? "journal",
          url: process.env.SKILLUP_MONITOR_WEBHOOK_URL,
          approvedOrigin: process.env.SKILLUP_MONITOR_APPROVED_ORIGIN,
          token: process.env.SKILLUP_MONITOR_WEBHOOK_TOKEN,
        });
      // An earlier pending delivery is retried before evaluating a new state transition.
      if (state.outbox?.length) state = await flushOutbox(state, persist, send);
      const result = notificationPlan(report, state);
      const pending = { ...result.next, outbox: result.events };
      persist(pending);
      replaceState(stateDir, { ...report, notificationDelivery: "PENDING" }, "monitor.json");
      await flushOutbox(pending, persist, send);
      replaceState(stateDir, { ...report, notificationDelivery: "ACKNOWLEDGED" }, "monitor.json");
      console.log(
        JSON.stringify({
          event: "assessment_monitor_heartbeat",
          environment,
          releaseSha,
          decision: report.decision,
          notifications: result.events.length,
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
    return;
  }
  if (mode === "qa-report" && args.length === 6) {
    const [releaseSha, gate, smoke, certification, monitor, out] = args;
    const optional = (p) => (p === "-" ? null : readProtected(p));
    const report = consolidate({
      releaseSha,
      gateBytes: readProtected(gate),
      smokeBytes: optional(smoke),
      certificationBytes: optional(certification),
      monitorBytes: optional(monitor),
    });
    ownerDir(out, true);
    writeNew(join(out, "consolidated-qa.json"), report);
    writeFileSync(join(out, "consolidated-qa.md"), reportMarkdown(report), {
      mode: 0o600,
      flag: "wx",
    });
    console.log(
      JSON.stringify({ decision: report.decision, productionDecision: report.productionDecision }),
    );
    process.exitCode = report.decision === "BLOCKED_OR_INCOMPLETE" ? 1 : 0;
    return;
  }
  throw Error("Invalid guarded operations command");
}
main().catch(() => {
  console.error(
    "Guarded operation blocked: invalid or unavailable inputs, lock or delivery failure.",
  );
  process.exitCode = 2;
});
