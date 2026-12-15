import assert from "node:assert/strict";
import test from "node:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  activationBytes,
  verifyActivation,
  withinActivationScope,
} from "./expansion-activation-control.mjs";
import {
  deliver,
  notificationPlan,
  snapshotReport,
  unavailableReport,
  flushOutbox,
} from "./expansion-notification.mjs";
import { consolidate, reportMarkdown } from "./expansion-consolidated-qa.mjs";
const now = Date.parse("2026-12-15T12:00:00Z"),
  sha = "a".repeat(40),
  content = "b".repeat(40);
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
function fixture() {
  const evidence = Buffer.from("synthetic evidence"),
    evidenceSha256 = createHash("sha256").update(evidence).digest("hex");
  const manifest = {
    schemaVersion: "skillup-v2-production-activation-v1",
    environment: "production",
    platformCommit: sha,
    contentCommit: content,
    evidenceSha256,
    requestId: id(1),
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 3600_000).toISOString(),
    cohort: [id(2)],
    banks: [{ bankId: id(3), moduleVersionId: id(4), contentDigest: "c".repeat(64) }],
  };
  const policy = {
    environment: "production",
    enabled: true,
    platformCommit: sha,
    contentCommit: content,
    evidenceSha256,
    requestId: manifest.requestId,
    cohort: [...manifest.cohort],
    banks: structuredClone(manifest.banks),
    keys: {},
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
      signature: sign(null, activationBytes(manifest), privateKey).toString("base64"),
    });
  }
  return { envelope: { manifest, signatures }, policy, evidence };
}
const verify = (x) => verifyActivation(x.envelope, x.policy, x.evidence, now);
test("valid dual signature preflight never authorizes activation", () => {
  const x = fixture(),
    r = verify(x);
  assert.equal(r.status, "SIGNATURES_AND_PINS_VERIFIED");
  assert.equal(r.activationAllowed, false);
  assert.equal(r.productionAuthorized, false);
  assert.equal(
    withinActivationScope(
      x.envelope,
      x.policy,
      x.evidence,
      id(2),
      x.envelope.manifest.banks[0],
      now,
    ),
    true,
  );
  assert.equal(
    withinActivationScope(
      x.envelope,
      x.policy,
      x.evidence,
      id(8),
      x.envelope.manifest.banks[0],
      now,
    ),
    false,
  );
  assert.equal(
    withinActivationScope(
      x.envelope,
      x.policy,
      x.evidence,
      id(2),
      x.envelope.manifest.banks[0],
      now + 3600_000,
    ),
    false,
  );
});
for (const [name, mutate] of [
  ["default deny", (x) => (x.policy.enabled = false)],
  ["missing signature", (x) => x.envelope.signatures.pop()],
  [
    "tampered signature",
    (x) => (x.envelope.signatures[0].signature = Buffer.alloc(64).toString("base64")),
  ],
  [
    "same key",
    (x) => (x.policy.keys.security_owner.publicKeyPem = x.policy.keys.release_owner.publicKeyPem),
  ],
  ["wrong SHA", (x) => (x.policy.platformCommit = content)],
  ["wrong evidence", (x) => (x.evidence = Buffer.from("changed"))],
  ["expired", (x) => (x.envelope.manifest.expiresAt = new Date(now).toISOString())],
  ["unapproved cohort", (x) => x.envelope.manifest.cohort.push(id(6))],
  ["unapproved bank digest", (x) => (x.envelope.manifest.banks[0].contentDigest = "d".repeat(64))],
  ["unexpected field", (x) => (x.envelope.manifest.wildcard = true)],
])
  test(name + " rejected", () => {
    const x = fixture();
    mutate(x);
    assert.throws(() => verify(x));
  });
const old = {
  schemaVersion: 1,
  environment: "staging",
  releaseSha: sha,
  sequence: 0,
  active: {},
  outbox: [],
};
const report = (decision, alerts = []) => ({
  environment: "staging",
  releaseSha: sha,
  decision,
  alerts,
});
const backlog = { code: "GRADING_BACKLOG", severity: "WARNING" };
test("open, dedup, stable retry, reminder, escalation, resolve", () => {
  const a = notificationPlan(report("WARNING", [backlog]), old, now);
  assert.equal(a.events[0].kind, "OPEN");
  assert.equal(
    notificationPlan(report("WARNING", [backlog]), old, now + 1).events[0].id,
    a.events[0].id,
  );
  assert.equal(notificationPlan(report("WARNING", [backlog]), a.next, now + 1000).events.length, 0);
  assert.equal(
    notificationPlan(report("WARNING", [backlog]), a.next, now + 3600_000).events[0].kind,
    "REMINDER",
  );
  assert.equal(
    notificationPlan(report("CRITICAL", [{ ...backlog, severity: "CRITICAL" }]), a.next, now + 1000)
      .events[0].kind,
    "CHANGED",
  );
  assert.equal(notificationPlan(report("OK"), a.next, now + 1000).events[0].kind, "RESOLVED");
});
test("missing telemetry and no traffic do not resolve", () => {
  const a = notificationPlan(report("WARNING", [backlog]), old, now);
  for (const decision of ["NO_TRAFFIC", "BLOCKED"])
    assert.ok(notificationPlan(report(decision), a.next, now + 1000).next.active.GRADING_BACKLOG);
  assert.equal(
    notificationPlan(unavailableReport("staging", sha, now), a.next, now).events[0].code,
    "INPUT_UNAVAILABLE",
  );
});
test("mismatched state and unknown code reject", () => {
  assert.throws(() => notificationPlan(report("OK"), { ...old, releaseSha: content }, now));
  assert.throws(() =>
    notificationPlan(
      report("WARNING", [{ code: "raw private text", severity: "WARNING" }]),
      old,
      now,
    ),
  );
});
test("snapshot identity is mandatory", () =>
  assert.throws(() =>
    snapshotReport({ environment: "production", releaseSha: sha }, "", "staging", sha, now),
  ));
test("HTTPS adapter sends only bounded fields, requires approved origin and rejects errors", async () => {
  const event = notificationPlan(report("WARNING", [backlog]), old, now).events[0];
  const opts = {
    adapter: "https",
    url: "https://alerts.example/notify",
    approvedOrigin: "https://alerts.example",
    token: "synthetic-token-only",
  };
  let sent = 0;
  await deliver({ ...event, private: "SECRET" }, opts, async (url, o) => {
    sent++;
    assert.equal(url, opts.url);
    assert.equal(o.redirect, "error");
    assert.equal(o.headers["idempotency-key"], event.id);
    assert.ok(!o.body.includes("SECRET"));
    return new Response(null, { status: 204 });
  });
  assert.equal(sent, 1);
  await assert.rejects(
    deliver(event, { ...opts, approvedOrigin: "https://other.example" }, async () => {
      throw Error("must not call");
    }),
  );
  await assert.rejects(deliver(event, opts, async () => new Response(null, { status: 503 })));
});
test("journal adapter redacts unexpected fields", async () => {
  const event = notificationPlan(report("WARNING", [backlog]), old, now).events[0];
  let log;
  await deliver(
    { ...event, private: "SECRET" },
    { adapter: "journal" },
    undefined,
    (x) => (log = x),
  );
  assert.ok(!log.includes("SECRET"));
});
const bytes = (x) => Buffer.from(JSON.stringify(x));
const gates = [
  "latest_staging_and_pr",
  "merge_preview_tree_identity",
  "rehearsal_harness_parent",
  "private_exact_contract_pin",
  "quality",
  "seed",
  "private_integration",
  "content_mapping",
  "rollback",
];
const g = {
  platformCommit: sha,
  engineeringDecision: "PASS",
  productionDecision: "NO-GO",
  checks: gates.map((gate) => ({ gate, status: "PASS" })),
};
const smoke = {
  schemaVersion: "skillup-readonly-smoke-v1",
  generatedAt: new Date(now).toISOString(),
  expectedSha: sha,
  origin: "https://skillupshop.com",
  mode: "disabled",
  decision: "PASS",
  checks: [
    "web_identity",
    "api_identity",
    "database_readiness",
    "catalogue",
    "anonymous_session_boundary",
    "expansion_route_boundary",
  ].map((name) => ({ name, status: "PASS" })),
};
const monitor = {
  schemaVersion: "skillup-expansion-monitor-v1",
  asOf: new Date(now).toISOString(),
  environment: "staging",
  releaseSha: sha,
  decision: "OK",
};
const input = {
  releaseSha: sha,
  gateBytes: bytes(g),
  smokeBytes: bytes(smoke),
  monitorBytes: bytes(monitor),
};
test("consolidated report preserves pending approvals, hashes and no authorization", () => {
  const r = consolidate(input, now);
  assert.equal(r.decision, "RECORDED_EVIDENCE_REQUIRES_OWNER_REVIEW");
  assert.equal(r.productionDecision, "NO-GO");
  assert.equal(r.deploymentAuthorized, false);
  assert.equal(Object.keys(r.inputDigests).length, 3);
  assert.ok(reportMarkdown(r).includes("NO-GO"));
});
test("missing, stale, no traffic and enabled evidence block", () => {
  for (const x of [
    { smokeBytes: null },
    { monitorBytes: null },
    { monitorBytes: bytes({ ...monitor, decision: "NO_TRAFFIC" }) },
    { monitorBytes: bytes({ ...monitor, asOf: new Date(now - 900001).toISOString() }) },
    { smokeBytes: bytes({ ...smoke, mode: "enabled" }) },
  ])
    assert.equal(consolidate({ ...input, ...x }, now).decision, "BLOCKED_OR_INCOMPLETE");
});
test("release mismatch, forged engineering status and missing check rejected", () => {
  assert.throws(() => consolidate({ ...input, releaseSha: content }, now));
  assert.throws(() =>
    consolidate({ ...input, gateBytes: bytes({ ...g, engineeringDecision: "BLOCKED" }) }, now),
  );
  assert.throws(() =>
    consolidate({ ...input, gateBytes: bytes({ ...g, checks: g.checks.slice(1) }) }, now),
  );
});

test("resolved incidents reopen with new event ID", () => {
  const opened = notificationPlan(report("WARNING", [backlog]), old, now);
  const resolved = notificationPlan(report("OK"), opened.next, now + 1000);
  const reopened = notificationPlan(report("WARNING", [backlog]), resolved.next, now + 2000);
  assert.notEqual(reopened.events[0].id, opened.events[0].id);
});
test("durable outbox replays same IDs after partial delivery", async () => {
  const planned = notificationPlan(
    report("CRITICAL", [{ code: "REVIEWER_UNAVAILABLE", severity: "CRITICAL" }, backlog]),
    old,
    now,
  );
  const pending = { ...planned.next, outbox: planned.events };
  let persisted = pending;
  const sent = [];
  const persist = (x) => {
    persisted = x;
  };
  await assert.rejects(
    flushOutbox(pending, persist, async (event) => {
      sent.push(event.id);
      if (sent.length === 2) throw Error("failed");
    }),
  );
  assert.deepEqual(persisted, pending);
  const retried = [];
  await flushOutbox(persisted, persist, async (event) => retried.push(event.id));
  assert.deepEqual(retried, sent);
  assert.deepEqual(persisted.outbox, []);
});
