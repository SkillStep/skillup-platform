import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { summarize } from "./staging-handover-check.mjs";
const sha = /^[a-f0-9]{40}$/;
const required = [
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
const fresh = (s, now, age) =>
  Number.isFinite(Date.parse(s)) && Date.parse(s) <= now + 30000 && now - Date.parse(s) <= age;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function consolidate(
  { releaseSha, gateBytes, smokeBytes, certificationBytes, monitorBytes },
  now = Date.now(),
) {
  assert.match(releaseSha, sha);
  const g = JSON.parse(gateBytes);
  const gateSha = g.platformCommit ?? g.candidateCommit;
  assert.equal(gateSha, releaseSha, "Different engineering release");
  assert.ok(Array.isArray(g.checks) && g.checks.length === required.length);
  assert.deepEqual(g.checks.map((x) => x.gate).sort(), [...required].sort());
  assert.ok(g.checks.every((x) => ["PASS", "BLOCKED"].includes(x.status)));
  assert.equal(
    g.engineeringDecision,
    g.checks.every((x) => x.status === "PASS") ? "PASS" : "BLOCKED",
  );
  assert.equal(g.productionDecision, "NO-GO");
  const smoke = smokeBytes ? JSON.parse(smokeBytes) : null;
  const certification = certificationBytes ? JSON.parse(certificationBytes) : null;
  const monitor = monitorBytes ? JSON.parse(monitorBytes) : null;
  assert.ok(!certification || smoke, "Certification requires smoke evidence");
  if (smoke) assert.equal(smoke.expectedSha, releaseSha);
  const handover = smoke ? summarize(smoke, certification) : null;
  if (monitor) {
    assert.equal(monitor.schemaVersion, "skillup-expansion-monitor-v1");
    assert.equal(monitor.environment, "staging");
    assert.equal(monitor.releaseSha, releaseSha);
    assert.ok(["OK", "NO_TRAFFIC", "WARNING", "CRITICAL", "BLOCKED"].includes(monitor.decision));
  }
  const smokeStatus =
    smoke && fresh(smoke.generatedAt, now, 24 * 3600_000) ? smoke.decision : "NOT_CURRENT";
  const monitorStatus =
    monitor && fresh(monitor.asOf, now, 15 * 60_000) ? monitor.decision : "NOT_CURRENT";
  const checks = [
    { name: "engineering_evidence", status: g.engineeringDecision },
    { name: "staging_readonly_smoke", status: smokeStatus },
    { name: "staging_flag_disabled", status: smoke?.mode === "disabled" ? "PASS" : "NOT_VERIFIED" },
    { name: "monitoring", status: monitorStatus },
    {
      name: "authenticated_staging_certification",
      status:
        certification &&
        fresh(certification.generatedAt, now, 24 * 3600_000) &&
        handover.importedCertification.every((x) => x.status === "PASS")
          ? "RECORDED_UNVERIFIED"
          : "PENDING",
    },
  ];
  const blocked =
    g.engineeringDecision !== "PASS" ||
    smokeStatus !== "PASS" ||
    smoke?.mode !== "disabled" ||
    monitorStatus !== "OK" ||
    handover?.decision === "BLOCKED";
  const inputs = {
    engineering: gateBytes,
    smoke: smokeBytes,
    stagingCertification: certificationBytes,
    monitoring: monitorBytes,
  };
  return {
    schemaVersion: "skillup-consolidated-qa-v1",
    generatedAt: new Date(now).toISOString(),
    releaseSha,
    decision: blocked ? "BLOCKED_OR_INCOMPLETE" : "RECORDED_EVIDENCE_REQUIRES_OWNER_REVIEW",
    checks,
    engineeringChecks: g.checks.map((x) => ({ name: x.gate, status: x.status })),
    smokeChecks: handover?.smokeChecks ?? [],
    importedCertification: handover?.importedCertification ?? [],
    pending: [
      "Actual staging release identity and QA sign-off",
      "Canonical mappings and independent approvals",
      "Production activation and owner authorization",
    ],
    inputDigests: Object.fromEntries(
      Object.entries(inputs)
        .filter(([, bytes]) => bytes)
        .map(([name, bytes]) => [name, hash(bytes)]),
    ),
    publicationAllowed: false,
    activationAllowed: false,
    deploymentAuthorized: false,
    productionDecision: "NO-GO",
    limitations:
      "Local evidence aggregation only; digests bind input bytes but do not authenticate approvals or verify external systems.",
  };
}
export function reportMarkdown(r) {
  return [
    "# SkillUp consolidated deployment and QA evidence",
    "",
    "Release: " + r.releaseSha,
    "Decision: " + r.decision,
    "Production: NO-GO",
    "",
    "| Check | Status |",
    "| --- | --- |",
    ...[...r.checks, ...r.engineeringChecks, ...r.smokeChecks, ...r.importedCertification].map(
      (x) => "| " + x.name + " | " + x.status + " |",
    ),
    "",
    "Pending:",
    ...r.pending.map((x) => "- " + x),
    "",
    r.limitations,
    "",
  ].join("\n");
}
