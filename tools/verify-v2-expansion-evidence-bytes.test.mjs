import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verifyEvidenceBytes } from "./verify-v2-expansion-evidence-bytes.mjs";

const platform = "a".repeat(40);
const content = "b".repeat(40);
function fixture(root) {
  function put(value) {
    const bytes = JSON.stringify(value);
    const digest = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(root, digest), bytes, { mode: 0o600 });
    return digest;
  }
  const inventoryDigest = put({ synthetic: "inventory" });
  const manifest = {
    platformCommit: platform,
    contentCommit: content,
    inventoryDigest,
    ciEvidenceDigest: put({ synthetic: "CI" }),
    cloneRehearsalEvidenceDigest: put({ synthetic: "clone" }),
    stagingQaEvidenceDigest: put({ synthetic: "QA" }),
    rollbackEvidenceDigest: put({ synthetic: "rollback" }),
    publicationAllowed: false,
    activationAllowed: false,
    banks: Array.from({ length: 60 }, (_, i) => {
      const bank = {
        courseSlug: "synthetic-course-" + Math.floor(i / 6),
        canonicalModuleId: randomUUID(),
        moduleVersionId: randomUUID(),
        contentDigest: put({ syntheticBank: i }),
        publisherId: randomUUID(),
        inventoryDigest,
      };
      return {
        ...bank,
        approvals: ["subject", "accessibility", "grading"].map((kind) => {
          const record = {
            kind,
            status: "approved",
            reviewerId: randomUUID(),
            contentDigest: bank.contentDigest,
            canonicalModuleId: bank.canonicalModuleId,
            moduleVersionId: bank.moduleVersionId,
            inventoryDigest,
            platformCommit: platform,
            contentCommit: content,
          };
          return { ...record, evidenceDigest: put(record) };
        }),
      };
    }),
  };
  return { manifest, put };
}
test("verifies 245 exact private evidence files, never authorizes release", () => {
  const root = mkdtempSync(join(tmpdir(), "expansion-evidence-"));
  try {
    chmodSync(root, 0o700);
    const { manifest, put } = fixture(root);
    const verify = () => verifyEvidenceBytes(manifest, platform, content, root);
    const result = verify();
    assert.equal(result.filesVerified, 245);
    assert.equal(result.approvalRecordsVerified, 180);
    assert.equal(result.activationAllowed, false);
    const a = manifest.banks[0].approvals[0];
    const original = a.evidenceDigest;
    a.evidenceDigest = put({ ...a, reviewerId: randomUUID() });
    assert.throws(verify);
    a.evidenceDigest = manifest.banks[1].approvals[0].evidenceDigest;
    assert.throws(verify);
    a.evidenceDigest = original;
    const file = join(root, original);
    chmodSync(file, 0o644);
    assert.throws(verify);
    chmodSync(file, 0o600);
    writeFileSync(file, "tampered");
    assert.throws(verify);
    rmSync(file);
    assert.throws(verify);
    symlinkSync(join(root, manifest.inventoryDigest), file);
    assert.throws(verify);
    chmodSync(root, 0o755);
    assert.throws(verify);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
