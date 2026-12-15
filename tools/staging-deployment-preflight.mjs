import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readProtected, writeNew } from "./expansion-ops-io.mjs";

const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const recent = (s, now, max) =>
  Number.isFinite(Date.parse(s)) && Date.parse(s) <= now && now - Date.parse(s) <= max;

export function preflight(plan, now = Date.now()) {
  assert.equal(plan.environment, "staging");
  assert.match(plan.candidateSha, sha);
  assert.match(plan.stagingSha, sha);
  assert.match(plan.observedStagingSha, sha);
  const checks = [];
  const check = (name, passed) => checks.push({ name, passed: Boolean(passed) });
  check("staging-head", plan.stagingSha === plan.observedStagingSha);
  check("engineering-evidence", plan.engineering?.candidateSha === plan.candidateSha &&
    plan.engineering?.decision === "PASS" && digest.test(plan.engineering?.evidenceDigest ?? ""));
  check("candidate-images", ["api", "web"].every((k) =>
    digest.test(plan.images?.[k]?.digest ?? "") && plan.images[k].revision === plan.candidateSha));
  check("previous-images", ["api", "web"].every((k) =>
    digest.test(plan.previous?.[k]?.digest ?? "") && plan.previous[k].revision === plan.previousSha) &&
    sha.test(plan.previousSha ?? ""));
  check("backup-restore", plan.backup?.databaseIdentity === plan.databaseIdentity &&
    typeof plan.databaseIdentity === "string" && plan.databaseIdentity.length > 0 &&
    digest.test(plan.backup?.digest ?? "") && plan.backup?.restoreVerified === true &&
    recent(plan.backup?.completedAt, now, 24 * 3600_000));
  check("rollback-compatibility", plan.rollback?.candidateSha === plan.candidateSha &&
    plan.rollback?.previousSha === plan.previousSha && plan.rollback?.forwardSchemaCompatible === true &&
    digest.test(plan.rollback?.evidenceDigest ?? ""));
  check("feature-flags", plan.flags?.expansion === false && plan.flags?.liveAiGrading === false &&
    plan.flags?.v2CertificateIssuance === false);
  check("sandbox", plan.paymentMode === "sandbox");
  check("critical-defects", plan.openCritical === 0 && plan.openHigh === 0);
  return { schemaVersion: "skillup-staging-preflight-v1", candidateSha: plan.candidateSha,
    generatedAt: new Date(now).toISOString(), checks,
    decision: checks.every((x) => x.passed) ? "STRUCTURAL_CHECKS_PASSED_OWNER_VERIFICATION_REQUIRED" : "BLOCKED",
    deploymentAuthorized: false, productionAuthorized: false,
    limitations: "Supplied metadata is not independently authenticated; no deployment or rollback is executed." };
}
if (process.argv[1]?.endsWith("/staging-deployment-preflight.mjs")) {
  try {
    const bytes = readProtected(process.argv[2]);
    const result = preflight(JSON.parse(bytes));
    writeNew(process.argv[3], { ...result, inputSha256: createHash("sha256").update(bytes).digest("hex") });
    console.log(result.decision);
    process.exitCode = result.decision === "BLOCKED" ? 1 : 0;
  } catch {
    console.error("Preflight blocked: invalid or unavailable metadata.");
    process.exitCode = 2;
  }
}
