import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { assessReleaseEvidence } from "./validate-v2-expansion-release-evidence.mjs";

const platform = "a".repeat(40);
const content = "b".repeat(40);
const digest = "c".repeat(64);
function fixture() {
  return {
    platformCommit: platform,
    contentCommit: content,
    inventoryDigest: digest,
    ciEvidenceDigest: digest,
    cloneRehearsalEvidenceDigest: digest,
    stagingQaEvidenceDigest: digest,
    rollbackEvidenceDigest: digest,
    publicationAllowed: false,
    activationAllowed: false,
    banks: Array.from({ length: 60 }, (_, index) => {
      const contentDigest = index.toString(16).padStart(64, "0");
      return {
        courseSlug: "synthetic-course-" + Math.floor(index / 6),
        canonicalModuleId: randomUUID(),
        moduleVersionId: randomUUID(),
        inventoryDigest: digest,
        contentDigest,
        publisherId: randomUUID(),
        approvals: ["subject", "accessibility", "grading"].map((kind) => ({
          kind,
          status: "approved",
          contentDigest,
          reviewerId: randomUUID(),
          evidenceDigest: digest,
        })),
      };
    }),
  };
}
test("complete synthetic evidence still does not authorize release", () => {
  const result = assessReleaseEvidence(fixture(), platform, content);
  assert.equal(result.banks, 60);
  assert.equal(result.courses, 10);
  assert.equal(result.activationAllowed, false);
  assert.equal(result.publicationAllowed, false);
});
const negatives = {
  "wrong commit": (m) => {
    m.platformCommit = "f".repeat(40);
  },
  "missing bank": (m) => {
    m.banks.pop();
  },
  "duplicate module": (m) => {
    m.banks[1].canonicalModuleId = m.banks[0].canonicalModuleId;
  },
  "duplicate version": (m) => {
    m.banks[1].moduleVersionId = m.banks[0].moduleVersionId;
  },
  "missing grading approval": (m) => {
    m.banks[0].approvals.pop();
  },
  "stale approval": (m) => {
    m.banks[0].approvals[0].contentDigest = digest;
  },
  "publisher self-approval": (m) => {
    m.banks[0].approvals[0].reviewerId = m.banks[0].publisherId;
  },
  "duplicate reviewer": (m) => {
    m.banks[0].approvals[1].reviewerId = m.banks[0].approvals[0].reviewerId;
  },
  "pending approval": (m) => {
    m.banks[0].approvals[0].status = "pending";
  },
  "missing QA evidence": (m) => {
    delete m.stagingQaEvidenceDigest;
  },
  "wrong inventory digest": (m) => {
    m.banks[0].inventoryDigest = "d".repeat(64);
  },
  "unauthorized activation": (m) => {
    m.activationAllowed = true;
  },
};
for (const [name, mutate] of Object.entries(negatives)) {
  test("rejects " + name, () => {
    const manifest = fixture();
    mutate(manifest);
    assert.throws(() => assessReleaseEvidence(manifest, platform, content));
  });
}
