import assert from "node:assert/strict";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sha = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const approvalKinds = ["subject", "accessibility", "grading"];

export function assessReleaseEvidence(manifest, expectedPlatform, expectedContent) {
  assert.match(expectedPlatform, sha);
  assert.match(expectedContent, sha);
  assert.equal(manifest.platformCommit, expectedPlatform);
  assert.equal(manifest.contentCommit, expectedContent);
  assert.match(manifest.inventoryDigest, digest);
  assert.match(manifest.ciEvidenceDigest, digest);
  assert.match(manifest.cloneRehearsalEvidenceDigest, digest);
  assert.match(manifest.stagingQaEvidenceDigest, digest);
  assert.match(manifest.rollbackEvidenceDigest, digest);
  assert.equal(manifest.publicationAllowed, false);
  assert.equal(manifest.activationAllowed, false);
  assert.equal(manifest.banks.length, 60);
  const courses = new Map();
  const modules = new Set();
  const versions = new Set();
  const contentDigests = new Set();
  for (const bank of manifest.banks) {
    assert.match(bank.courseSlug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.match(bank.canonicalModuleId, uuid);
    assert.match(bank.moduleVersionId, uuid);
    assert.match(bank.contentDigest, digest);
    assert.match(bank.publisherId, uuid);
    assert.equal(bank.inventoryDigest, manifest.inventoryDigest);
    assert.ok(!modules.has(bank.canonicalModuleId));
    assert.ok(!versions.has(bank.moduleVersionId));
    assert.ok(!contentDigests.has(bank.contentDigest));
    modules.add(bank.canonicalModuleId);
    versions.add(bank.moduleVersionId);
    contentDigests.add(bank.contentDigest);
    courses.set(bank.courseSlug, (courses.get(bank.courseSlug) ?? 0) + 1);
    assert.equal(bank.approvals.length, approvalKinds.length);
    const reviewers = new Set([bank.publisherId]);
    for (const kind of approvalKinds) {
      const matches = bank.approvals.filter((approval) => approval.kind === kind);
      assert.equal(matches.length, 1);
      const approval = matches[0];
      assert.equal(approval.status, "approved");
      assert.equal(approval.contentDigest, bank.contentDigest);
      assert.match(approval.reviewerId, uuid);
      assert.match(approval.evidenceDigest, digest);
      assert.ok(!reviewers.has(approval.reviewerId));
      reviewers.add(approval.reviewerId);
    }
  }
  assert.equal(courses.size, 10);
  assert.ok([...courses.values()].every((count) => count === 6));
  // Structural evidence validation is never release authority. Authenticate all
  // identities, signatures, digests and current approvals outside this checker.
  return {
    status: "structural_evidence_complete_requires_authority_verification",
    banks: modules.size,
    courses: courses.size,
    publicationAllowed: false,
    activationAllowed: false,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [path, platform, content] = process.argv.slice(2);
    assert.ok(typeof path === "string" && isAbsolute(path));
    const stat = lstatSync(path);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
    assert.equal(stat.uid, process.getuid());
    assert.equal(stat.mode & 0o077, 0);
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    console.log(JSON.stringify(assessReleaseEvidence(manifest, platform, content)));
  } catch {
    console.error("Release evidence incomplete or invalid. Activation remains disabled.");
    process.exitCode = 1;
  }
}
