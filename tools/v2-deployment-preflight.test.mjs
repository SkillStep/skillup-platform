import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { preflight } from "./v2-deployment-preflight.mjs";
const now = Date.parse("2026-12-15T12:00:00Z");
const sha = "a".repeat(40),
  base = "b".repeat(40),
  hex = "c".repeat(64),
  at = new Date(now - 1000).toISOString();
const evidence = Buffer.from(
  JSON.stringify({
    platformCommit: sha,
    stagingCommit: base,
    engineeringDecision: "PASS",
    productionDecision: "NO-GO",
    checks: [
      "latest_staging_and_pr",
      "merge_preview_tree_identity",
      "rehearsal_harness_parent",
      "private_exact_contract_pin",
      "quality",
      "seed",
      "private_integration",
      "content_mapping",
      "rollback",
    ].map((gate) => ({ gate, status: "PASS" })),
  }),
);
const fixture = () => ({
  schemaVersion: "skillup-deployment-preflight-v1",
  environment: "staging",
  expansionEnabled: false,
  aiGradingEnabled: false,
  candidateSha: sha,
  baselineSha: base,
  observedStagingSha: base,
  observedAt: at,
  engineeringEvidenceSha256: createHash("sha256").update(evidence).digest("hex"),
  databaseIdentity: "synthetic",
  backup: {
    databaseIdentity: "synthetic",
    baselineSha: base,
    archiveSha256: hex,
    restoredArchiveSha256: hex,
    createdAt: at,
    restoreVerifiedAt: at,
    tablesCompared: 113,
    mismatchedTables: 0,
  },
  migrations: {
    additiveOnly: true,
    baselineJournalSha256: hex,
    observedJournalSha256: hex,
    candidateJournalSha256: hex,
  },
  candidateImages: {
    releaseSha: sha,
    apiDigest: "sha256:" + hex,
    webDigest: "sha256:" + "d".repeat(64),
  },
  previousImages: {
    releaseSha: base,
    apiDigest: "sha256:" + "e".repeat(64),
    webDigest: "sha256:" + "f".repeat(64),
  },
  rollback: {
    forwardSchemaCompatible: true,
    restoreAutomatically: false,
    candidateSha: sha,
    previousSha: base,
  },
  unresolvedCriticalOrHigh: [],
});
test("structural pass never authorizes deployment", () => {
  const x = preflight(fixture(), evidence, now);
  assert.equal(x.deploymentAuthorized, false);
  assert.equal(x.productionAuthorized, false);
});
for (const [name, change] of [
  ["wrong environment", (x) => (x.environment = "production")],
  ["enabled expansion", (x) => (x.expansionEnabled = true)],
  ["live grading", (x) => (x.aiGradingEnabled = true)],
  ["staging drift", (x) => (x.observedStagingSha = sha)],
  ["stale observation", (x) => (x.observedAt = new Date(now - 900001).toISOString())],
  ["changed evidence", (x) => (x.engineeringEvidenceSha256 = hex)],
  ["wrong backup DB", (x) => (x.backup.databaseIdentity = "other")],
  ["restore mismatch", (x) => (x.backup.restoredArchiveSha256 = "d".repeat(64))],
  ["table mismatch", (x) => (x.backup.mismatchedTables = 1)],
  ["old backup", (x) => (x.backup.createdAt = new Date(now - 86400001).toISOString())],
  ["journal drift", (x) => (x.migrations.observedJournalSha256 = "d".repeat(64))],
  ["destructive migration", (x) => (x.migrations.additiveOnly = false)],
  ["image mismatch", (x) => (x.previousImages.releaseSha = sha)],
  ["automatic restore", (x) => (x.rollback.restoreAutomatically = true)],
  ["unresolved critical", (x) => (x.unresolvedCriticalOrHigh = ["P0"])],
])
  test(name + " rejected", () => {
    const x = fixture();
    change(x);
    assert.throws(() => preflight(x, evidence, now));
  });
