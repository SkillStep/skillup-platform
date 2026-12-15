import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assessReleaseEvidence } from "./validate-v2-expansion-release-evidence.mjs";

const digestPattern = /^[0-9a-f]{64}$/;
function readOwnerFile(path) {
  assert.ok(isAbsolute(path));
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid());
    assert.equal(stat.mode & 0o077, 0);
    assert.ok(stat.size > 0 && stat.size <= 16 * 1024 * 1024);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function verifyEvidenceBytes(manifest, platform, content, evidenceRoot) {
  const summary = assessReleaseEvidence(manifest, platform, content);
  assert.ok(isAbsolute(evidenceRoot));
  const dir = lstatSync(evidenceRoot);
  assert.ok(dir.isDirectory() && !dir.isSymbolicLink() && dir.uid === process.getuid());
  assert.equal(dir.mode & 0o077, 0);
  const seen = new Set();
  function verify(digest) {
    assert.match(digest, digestPattern);
    const bytes = readOwnerFile(join(evidenceRoot, digest));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
    seen.add(digest);
    return bytes;
  }
  const primary = [
    manifest.inventoryDigest,
    manifest.ciEvidenceDigest,
    manifest.cloneRehearsalEvidenceDigest,
    manifest.stagingQaEvidenceDigest,
    manifest.rollbackEvidenceDigest,
  ];
  assert.equal(new Set(primary).size, primary.length);
  for (const digest of primary) verify(digest);
  const approvals = new Set();
  for (const bank of manifest.banks) {
    verify(bank.contentDigest);
    for (const approval of bank.approvals) {
      assert.ok(!approvals.has(approval.evidenceDigest));
      approvals.add(approval.evidenceDigest);
      const record = JSON.parse(verify(approval.evidenceDigest).toString("utf8"));
      assert.equal(record.kind, approval.kind);
      assert.equal(record.status, "approved");
      assert.equal(record.reviewerId, approval.reviewerId);
      assert.equal(record.contentDigest, bank.contentDigest);
      assert.equal(record.canonicalModuleId, bank.canonicalModuleId);
      assert.equal(record.moduleVersionId, bank.moduleVersionId);
      assert.equal(record.inventoryDigest, manifest.inventoryDigest);
      assert.equal(record.platformCommit, platform);
      assert.equal(record.contentCommit, content);
    }
  }
  assert.equal(seen.size, 245);
  return {
    ...summary,
    status: "evidence_bytes_verified_requires_independent_authority_verification",
    filesVerified: seen.size,
    approvalRecordsVerified: approvals.size,
    publicationAllowed: false,
    activationAllowed: false,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [manifestPath, platform, content, evidenceRoot] = process.argv.slice(2);
    const manifest = JSON.parse(readOwnerFile(manifestPath).toString("utf8"));
    console.log(JSON.stringify(verifyEvidenceBytes(manifest, platform, content, evidenceRoot)));
  } catch {
    console.error("Evidence bytes or approval records rejected. Activation remains disabled.");
    process.exitCode = 1;
  }
}
