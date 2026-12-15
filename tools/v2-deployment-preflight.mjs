import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readProtected, writeNew } from "./expansion-ops-io.mjs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const hex = /^[a-f0-9]{64}$/;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fresh = (date, now, max) =>
  Number.isFinite(Date.parse(date)) && Date.parse(date) <= now && now - Date.parse(date) <= max;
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

export function preflight(plan, evidence, now = Date.now()) {
  assert.equal(plan.schemaVersion, "skillup-deployment-preflight-v1");
  assert.equal(plan.environment, "staging");
  assert.equal(plan.expansionEnabled, false);
  assert.equal(plan.aiGradingEnabled, false);
  for (const k of ["candidateSha", "baselineSha", "observedStagingSha"]) assert.match(plan[k], sha);
  assert.equal(plan.baselineSha, plan.observedStagingSha);
  assert.notEqual(plan.candidateSha, plan.baselineSha);
  const report = JSON.parse(evidence);
  assert.equal(hash(evidence), plan.engineeringEvidenceSha256);
  assert.equal(report.platformCommit ?? report.candidateCommit, plan.candidateSha);
  assert.equal(report.stagingCommit, plan.baselineSha);
  assert.equal(report.engineeringDecision, "PASS");
  assert.equal(report.productionDecision, "NO-GO");
  assert.deepEqual(report.checks.map((x) => x.gate).sort(), [...gates].sort());
  assert.ok(report.checks.every((x) => x.status === "PASS"));
  assert.ok(fresh(plan.observedAt, now, 15 * 60_000));
  assert.ok(typeof plan.databaseIdentity === "string" && plan.databaseIdentity.trim());
  assert.equal(plan.backup.databaseIdentity, plan.databaseIdentity);
  assert.equal(plan.backup.baselineSha, plan.baselineSha);
  assert.match(plan.backup.archiveSha256, hex);
  assert.ok(fresh(plan.backup.createdAt, now, 24 * 3600_000));
  assert.equal(plan.backup.restoredArchiveSha256, plan.backup.archiveSha256);
  assert.ok(fresh(plan.backup.restoreVerifiedAt, now, 24 * 3600_000));
  assert.ok(Date.parse(plan.backup.restoreVerifiedAt) >= Date.parse(plan.backup.createdAt));
  assert.ok(Number.isSafeInteger(plan.backup.tablesCompared) && plan.backup.tablesCompared > 0);
  assert.equal(plan.backup.mismatchedTables, 0);
  assert.equal(plan.migrations.additiveOnly, true);
  assert.match(plan.migrations.baselineJournalSha256, hex);
  assert.match(plan.migrations.observedJournalSha256, hex);
  assert.equal(plan.migrations.baselineJournalSha256, plan.migrations.observedJournalSha256);
  assert.match(plan.migrations.candidateJournalSha256, hex);
  for (const [pair, commit] of [
    [plan.candidateImages, plan.candidateSha],
    [plan.previousImages, plan.baselineSha],
  ]) {
    assert.equal(pair.releaseSha, commit);
    assert.match(pair.apiDigest, digest);
    assert.match(pair.webDigest, digest);
    assert.notEqual(pair.apiDigest, pair.webDigest);
  }
  assert.ok(
    plan.rollback.forwardSchemaCompatible === true && plan.rollback.restoreAutomatically === false,
  );
  assert.equal(plan.rollback.candidateSha, plan.candidateSha);
  assert.equal(plan.rollback.previousSha, plan.baselineSha);
  assert.ok(
    Array.isArray(plan.unresolvedCriticalOrHigh) && plan.unresolvedCriticalOrHigh.length === 0,
  );
  return {
    schemaVersion: "skillup-deployment-preflight-result-v1",
    generatedAt: new Date(now).toISOString(),
    candidateSha: plan.candidateSha,
    baselineSha: plan.baselineSha,
    evidenceSha256: hash(evidence),
    decision: "STRUCTURAL_PREFLIGHT_PASS_OWNER_VERIFICATION_REQUIRED",
    deploymentAuthorized: false,
    productionAuthorized: false,
    limitations:
      "Owner-supplied metadata is not independently authenticated. Verify live host, image digests, backup bytes, actual restored data and approvals before deployment.",
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [plan, evidence, output] = process.argv.slice(2);
    writeNew(output, preflight(JSON.parse(readProtected(plan)), readProtected(evidence)));
    console.log("Structural preflight passed; deployment not authorized.");
  } catch {
    console.error("Deployment preflight blocked.");
    process.exitCode = 2;
  }
}
