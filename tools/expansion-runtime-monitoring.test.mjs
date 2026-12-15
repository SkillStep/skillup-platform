import assert from "node:assert/strict";
import test from "node:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activationBytes } from "./expansion-activation-control.mjs";
import { withRuntimeAdmission } from "./expansion-runtime-control.mjs";
import { collectMonitor, redactJournal } from "./expansion-monitor-collect.mjs";
import { heartbeatReport } from "./expansion-monitor-heartbeat.mjs";
import { notificationPlan } from "./expansion-notification.mjs";
const now = Date.parse("2026-12-15T12:00:00Z"),
  sha = "a".repeat(40),
  content = "b".repeat(40);
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
function fixture() {
  const evidence = Buffer.from("synthetic"),
    evidenceSha256 = createHash("sha256").update(evidence).digest("hex");
  const m = {
    schemaVersion: "skillup-v2-production-activation-v1",
    environment: "production",
    platformCommit: sha,
    contentCommit: content,
    evidenceSha256,
    requestId: id(1),
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 60000).toISOString(),
    cohort: [id(2)],
    banks: [{ bankId: id(3), moduleVersionId: id(4), contentDigest: "c".repeat(64) }],
  };
  const policy = {
    environment: "production",
    enabled: true,
    platformCommit: sha,
    contentCommit: content,
    evidenceSha256,
    requestId: m.requestId,
    cohort: [...m.cohort],
    banks: structuredClone(m.banks),
    keys: {},
    generation: "2",
  };
  const signatures = [];
  for (const role of ["release_owner", "security_owner"]) {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    policy.keys[role] = {
      keyId: role,
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
    };
    signatures.push({
      role,
      keyId: role,
      signature: sign(null, activationBytes(m), privateKey).toString("base64"),
    });
  }
  const context = {
    environment: "production",
    releaseSha: sha,
    actorId: id(2),
    bank: m.banks[0],
    envelope: { manifest: m, signatures },
    policy,
    evidence,
  };
  const row = {
    generation: "2",
    enabled: true,
    revoked_at: null,
    platform_commit: sha,
    request_id: m.requestId,
    envelope_digest: createHash("sha256").update(activationBytes(m)).digest("hex"),
  };
  const calls = [];
  let access = 1;
  const client = {
    query: async (s) => {
      calls.push(s);
      return s.includes("v2x_activation_authority")
        ? { rowCount: 1, rows: [row] }
        : s.includes("v2x_has_access")
          ? { rowCount: access }
          : { rowCount: 0 };
    },
    release: () => calls.push("release"),
  };
  return {
    context,
    row,
    calls,
    pool: { connect: async () => client },
    denyAccess: () => {
      access = 0;
    },
  };
}
test("runtime admission checks live authority and existing DB access before operation", async () => {
  const x = fixture();
  assert.equal(
    await withRuntimeAdmission(
      x.pool,
      x.context,
      async () => 42,
      () => now,
    ),
    42,
  );
  assert.ok(x.calls[1].includes("for share"));
  assert.ok(x.calls.includes("commit"));
});
for (const [name, mutate] of [
  ["revocation", (x) => (x.row.revoked_at = new Date(now))],
  ["disabled", (x) => (x.row.enabled = false)],
  ["replayed generation", (x) => (x.row.generation = "3")],
  ["replayed request", (x) => (x.row.request_id = id(8))],
  ["wrong digest", (x) => (x.row.envelope_digest = "0".repeat(64))],
  ["wrong actor", (x) => (x.context.actorId = id(8))],
  ["wrong bank", (x) => (x.context.bank = { ...x.context.bank, bankId: id(8) })],
  ["existing access denied", (x) => x.denyAccess()],
])
  test(name + " denies operation and rolls back", async () => {
    const x = fixture();
    mutate(x);
    let called = false;
    await assert.rejects(
      withRuntimeAdmission(
        x.pool,
        x.context,
        async () => {
          called = true;
        },
        () => now,
      ),
    );
    assert.equal(called, false);
    assert.ok(x.calls.includes("rollback"));
  });
test("expiry before commit rolls back", async () => {
  const x = fixture();
  let clock = now;
  await assert.rejects(
    withRuntimeAdmission(
      x.pool,
      x.context,
      async () => {
        clock += 60000;
      },
      () => clock,
    ),
  );
  assert.ok(!x.calls.includes("commit"));
});
const instance = {
  unit: "skillup-api.service",
  invocationId: "d".repeat(32),
  releaseSha: sha,
  startedAt: new Date(now - 3600000).toISOString(),
};
const journal = (items) =>
  items
    .map((item) =>
      JSON.stringify({
        _SYSTEMD_UNIT: instance.unit,
        _SYSTEMD_INVOCATION_ID: instance.invocationId,
        MESSAGE: JSON.stringify(item),
      }),
    )
    .join("\n");
const logs = journal([
  {
    time: now - 1000,
    reqId: "private-id",
    msg: "incoming request",
    req: { url: "/v1/assessments/expansion/runs/secret?token=private", cookie: "secret" },
  },
  {
    time: now - 500,
    reqId: "private-id",
    msg: "request completed",
    res: { statusCode: 500 },
    private: "secret",
  },
]);
test("journal collector redacts paths, IDs, headers and payload", () => {
  const rows = redactJournal(logs, instance, now);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].reqId, rows[1].reqId);
  assert.ok(
    !JSON.stringify(rows).includes("secret") && !JSON.stringify(rows).includes("private-id"),
  );
});
test("collector rejects wrong invocation and malformed telemetry", () => {
  assert.throws(() => redactJournal(logs, { ...instance, invocationId: "e".repeat(32) }, now));
  assert.throws(() => redactJournal("not json", instance, now));
});
test("read-only collector checks DB identity and invocation; incomplete coverage blocks", () => {
  const dir = mkdtempSync(join(tmpdir(), "collector-"));
  try {
    const pgServiceFile = join(dir, "pg_service.conf");
    writeFileSync(pgServiceFile, "[test]\n", { mode: 0o600 });
    const config = {
      environment: "staging",
      releaseSha: sha,
      pgService: "test",
      pgServiceFile,
      databaseName: "skillup",
      databaseServerAddress: "127.0.0.1",
      instances: [instance],
      coverageVerified: true,
      coverageExpiresAt: new Date(now + 60000).toISOString(),
    };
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
    const runner = (command, args, opts) => {
      if (command.endsWith("psql")) {
        assert.ok(opts.env.PGOPTIONS.includes("read_only=on"));
        assert.ok(args.includes("-c") && args.includes("-f"));
        return (
          JSON.stringify({ database: "skillup", server: "127.0.0.1", readOnly: "on" }) +
          "\n" +
          JSON.stringify(db)
        );
      }
      if (command.endsWith("systemctl")) return instance.invocationId;
      return logs;
    };
    assert.equal(collectMonitor(config, runner, now).decision, "WARNING");
    assert.equal(
      collectMonitor({ ...config, coverageVerified: false }, runner, now).decision,
      "BLOCKED",
    );
    assert.throws(() => collectMonitor({ ...config, databaseName: "wrong" }, runner, now));
    assert.throws(() => collectMonitor({ ...config, environment: "production" }, runner, now));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("watchdog detects missing, stale, wrong release and delivery failure", () => {
  const hb = {
    schemaVersion: "skillup-monitor-heartbeat-v1",
    environment: "staging",
    releaseSha: sha,
    completedAt: new Date(now).toISOString(),
    notificationDelivery: "ACKNOWLEDGED",
  };
  assert.equal(heartbeatReport(hb, "staging", sha, now).decision, "OK");
  for (const x of [
    null,
    { ...hb, completedAt: new Date(now - 720001).toISOString() },
    { ...hb, releaseSha: content },
    { ...hb, notificationDelivery: "PENDING" },
  ])
    assert.equal(heartbeatReport(x, "staging", sha, now).decision, "CRITICAL");
  const state = {
    schemaVersion: 1,
    environment: "staging",
    releaseSha: sha,
    sequence: 0,
    active: {},
  };
  const a = notificationPlan(heartbeatReport(null, "staging", sha, now), state, now);
  assert.equal(a.events[0].code, "MONITOR_HEARTBEAT_MISSED");
  assert.equal(
    notificationPlan(heartbeatReport(null, "staging", sha, now), a.next, now + 1000).events.length,
    0,
  );
  assert.equal(
    notificationPlan(heartbeatReport(hb, "staging", sha, now), a.next, now + 1000).events[0].kind,
    "RESOLVED",
  );
});
