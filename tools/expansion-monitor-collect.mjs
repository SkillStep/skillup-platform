import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readProtected } from "./expansion-ops-io.mjs";
import { summarizeLogs, evaluate } from "./expansion-monitor.mjs";

const sha = /^[a-f0-9]{40}$/;
const maxBytes = 25 * 1024 * 1024;
const windowMs = 15 * 60_000;
const profile = /^[a-zA-Z0-9_-]{1,64}$/;
const invocation = /^[a-f0-9]{32}$/;
const path = /^\/v1\/assessments\/expansion(?:\/|$)/;
function execute(command, args, options) {
  const r = spawnSync(command, args, {
    ...options,
    encoding: "utf8",
    timeout: 25_000,
    maxBuffer: maxBytes,
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.ok(!r.error && r.status === 0 && r.stdout.length <= maxBytes, "Collector command failed");
  return r.stdout;
}

export function redactJournal(text, instance, asOf) {
  assert.ok(Buffer.byteLength(text) <= maxBytes);
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    assert.equal(entry._SYSTEMD_INVOCATION_ID, instance.invocationId);
    assert.equal(entry._SYSTEMD_UNIT, instance.unit);
    let item;
    try {
      item = JSON.parse(entry.MESSAGE);
    } catch {
      throw Error("Non-JSON API journal entry");
    }
    if (!["incoming request", "request completed"].includes(item.msg)) continue;
    assert.ok(
      typeof item.reqId === "string" && item.reqId.length <= 256 && Number.isFinite(item.time),
    );
    if (item.time < asOf - windowMs || item.time > asOf) continue;
    const reqId = createHash("sha256")
      .update(instance.invocationId + "\0" + item.reqId)
      .digest("hex");
    if (item.msg === "incoming request") {
      assert.equal(typeof item.req?.url, "string");
      if (!path.test(item.req.url.split("?")[0])) continue;
      rows.push({
        time: item.time,
        reqId,
        msg: item.msg,
        req: { url: "/v1/assessments/expansion/aggregate" },
      });
    } else {
      assert.ok(Number.isInteger(item.res?.statusCode));
      rows.push({
        time: item.time,
        reqId,
        msg: item.msg,
        res: { statusCode: item.res.statusCode },
      });
    }
  }
  return rows;
}

export function collectMonitor(config, run = execute, now = Date.now()) {
  assert.equal(config.environment, "staging"); // Production needs a separately reviewed collector policy.
  assert.match(config.releaseSha, sha);
  assert.match(config.pgService, profile);
  assert.match(config.databaseName, profile);
  assert.ok(
    typeof config.databaseServerAddress === "string" && config.databaseServerAddress.length <= 64,
  );
  assert.ok(
    Array.isArray(config.instances) && config.instances.length > 0 && config.instances.length <= 20,
  );
  assert.equal(new Set(config.instances.map((x) => x.unit)).size, config.instances.length);
  assert.equal(new Set(config.instances.map((x) => x.invocationId)).size, config.instances.length);
  const sql = fileURLToPath(new URL("./sql/v2-expansion-monitor.sql", import.meta.url));
  // Use an owner-only libpq service profile. No credentials in command arguments or outputs.
  readProtected(config.pgServiceFile, 65536);
  const env = {
    PATH: "/usr/bin:/bin",
    PGSERVICEFILE: config.pgServiceFile,
    PGSERVICE: config.pgService,
    PGCONNECT_TIMEOUT: "5",
    PGOPTIONS:
      "-c default_transaction_read_only=on -c statement_timeout=15000 -c lock_timeout=2000",
  };
  const rawSnapshot = run(
    "/usr/bin/psql",
    [
      "-X",
      "-w",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "select json_build_object('database',current_database(),'server',coalesce(inet_server_addr()::text,'local'),'readOnly',current_setting('transaction_read_only'))",
      "-f",
      sql,
    ],
    { env },
  );
  const records = rawSnapshot.trim().split("\n");
  assert.equal(records.length, 2, "Unexpected snapshot output");
  const identity = JSON.parse(records[0]);
  assert.deepEqual(identity, {
    database: config.databaseName,
    server: config.databaseServerAddress,
    readOnly: "on",
  });
  const snapshot = JSON.parse(records[1]);
  const asOf = Date.parse(snapshot.asOf);
  assert.ok(Number.isFinite(asOf) && Math.abs(now - asOf) <= 60_000);
  const entries = [];
  let complete = config.coverageVerified === true && Date.parse(config.coverageExpiresAt) > now;
  for (const instance of config.instances) {
    assert.match(instance.unit, /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,99}\.service$/);
    assert.match(instance.invocationId, invocation);
    assert.equal(instance.releaseSha, config.releaseSha);
    const current = run(
      "/usr/bin/systemctl",
      ["show", "--property=InvocationID", "--value", "--", instance.unit],
      { env: { PATH: "/usr/bin:/bin" } },
    ).trim();
    assert.equal(current, instance.invocationId);
    // A restarted unit or truncated journal cannot be called complete. The owner
    // must attest the inventory and retention; the collector cannot prove it.
    if (
      Date.parse(instance.startedAt) > asOf - windowMs ||
      !Number.isFinite(Date.parse(instance.startedAt))
    )
      complete = false;
    const raw = run(
      "/usr/bin/journalctl",
      [
        "--no-pager",
        "--quiet",
        "--output=json",
        "--since=@" + Math.floor((asOf - windowMs) / 1000),
        "--until=@" + Math.ceil(asOf / 1000),
        "_SYSTEMD_UNIT=" + instance.unit,
        "_SYSTEMD_INVOCATION_ID=" + instance.invocationId,
      ],
      { env: { PATH: "/usr/bin:/bin" } },
    );
    entries.push(...redactJournal(raw, instance, asOf));
    assert.ok(entries.length <= 200000);
  }
  entries.sort((a, b) => a.time - b.time);
  const traffic = summarizeLogs(entries.map((x) => JSON.stringify(x)).join("\n"), asOf);
  return evaluate(
    snapshot,
    traffic,
    { environment: config.environment, releaseSha: config.releaseSha, logsComplete: complete },
    now,
  );
}
