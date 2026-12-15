import assert from "node:assert/strict";
import test from "node:test";
import { preflight } from "./staging-deployment-preflight.mjs";

const now = Date.parse("2026-12-15T12:00:00Z");
const a = "a".repeat(40);
const b = "b".repeat(40);
const d = "sha256:" + "c".repeat(64);
const plan = () => ({
  environment: "staging", candidateSha: a, stagingSha: b, observedStagingSha: b,
  engineering: { candidateSha: a, decision: "PASS", evidenceDigest: d },
  images: { api: { digest: d, revision: a }, web: { digest: d, revision: a } },
  previousSha: b, previous: { api: { digest: d, revision: b }, web: { digest: d, revision: b } },
  databaseIdentity: "synthetic-db",
  backup: { databaseIdentity: "synthetic-db", digest: d, restoreVerified: true, completedAt: new Date(now).toISOString() },
  rollback: { candidateSha: a, previousSha: b, forwardSchemaCompatible: true, evidenceDigest: d },
  flags: { expansion: false, liveAiGrading: false, v2CertificateIssuance: false },
  paymentMode: "sandbox", openCritical: 0, openHigh: 0,
});
test("valid structural checks never authorize deployment", () => {
  const r = preflight(plan(), now);
  assert.equal(r.checks.every(x => x.passed), true);
  assert.equal(r.deploymentAuthorized, false);
  assert.equal(r.productionAuthorized, false);
});
for (const [name, change] of [
  ["stale staging", x => { x.observedStagingSha = a; }],
  ["wrong image", x => { x.images.web.revision = b; }],
  ["missing backup", x => { x.backup = null; }],
  ["stale backup", x => { x.backup.completedAt = new Date(now - 86400001).toISOString(); }],
  ["wrong DB", x => { x.backup.databaseIdentity = "other"; }],
  ["rollback incompatible", x => { x.rollback.forwardSchemaCompatible = false; }],
  ["expansion enabled", x => { x.flags.expansion = true; }],
  ["real payments", x => { x.paymentMode = "production"; }],
  ["critical defect", x => { x.openCritical = 1; }],
]) test(name + " blocks", () => {
  const p = plan(); change(p); assert.equal(preflight(p, now).decision, "BLOCKED");
});
