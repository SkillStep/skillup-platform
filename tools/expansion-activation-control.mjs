import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";

const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const approvalRoles = ["release_owner", "security_owner"];
const exact = (x, keys) => assert.deepEqual(Object.keys(x).sort(), [...keys].sort());
const canonical = (x) => {
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  if (x !== null && typeof x === "object") {
    return (
      "{" +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(x[k]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(x);
};
export function activationBytes(manifest) {
  return Buffer.from("skillup-v2-production-activation-v1\n" + canonical(manifest));
}

// This verifies a proposed authorization envelope, never enables a production route.
// Trust policy must be installed separately by the authorized infrastructure owner.
export function verifyActivation(envelope, policy, evidence, now = Date.now()) {
  exact(envelope, ["manifest", "signatures"]);
  const { manifest: m, signatures } = envelope;
  exact(m, [
    "schemaVersion",
    "environment",
    "platformCommit",
    "contentCommit",
    "evidenceSha256",
    "requestId",
    "issuedAt",
    "expiresAt",
    "cohort",
    "banks",
  ]);
  assert.equal(m.schemaVersion, "skillup-v2-production-activation-v1");
  assert.equal(m.environment, "production");
  assert.equal(policy.environment, "production");
  assert.equal(policy.enabled, true, "Default deny: policy not explicitly enabled");
  for (const k of ["platformCommit", "contentCommit"]) {
    assert.match(m[k], sha);
    assert.equal(m[k], policy[k]);
  }
  assert.match(m.requestId, uuid);
  assert.match(m.evidenceSha256, digest);
  assert.equal(m.evidenceSha256, createHash("sha256").update(evidence).digest("hex"));
  assert.equal(m.evidenceSha256, policy.evidenceSha256);
  assert.equal(policy.requestId, m.requestId);
  const issue = Date.parse(m.issuedAt),
    expiry = Date.parse(m.expiresAt);
  assert.ok(Number.isFinite(issue) && Number.isFinite(expiry));
  assert.ok(issue <= now && expiry > now && expiry > issue && expiry - issue <= 24 * 3600_000);
  assert.ok(Array.isArray(m.cohort) && m.cohort.length >= 1 && m.cohort.length <= 20);
  assert.ok(m.cohort.every((id) => uuid.test(id)) && new Set(m.cohort).size === m.cohort.length);
  assert.deepEqual([...m.cohort].sort(), [...policy.cohort].sort());
  assert.ok(Array.isArray(m.banks) && m.banks.length >= 1 && m.banks.length <= 60);
  const bankIds = new Set(),
    versions = new Set();
  for (const bank of m.banks) {
    exact(bank, ["bankId", "moduleVersionId", "contentDigest"]);
    assert.match(bank.bankId, uuid);
    assert.match(bank.moduleVersionId, uuid);
    assert.match(bank.contentDigest, digest);
    assert.ok(!bankIds.has(bank.bankId) && !versions.has(bank.moduleVersionId));
    bankIds.add(bank.bankId);
    versions.add(bank.moduleVersionId);
  }
  assert.equal(canonical(m.banks), canonical(policy.banks));
  assert.ok(Array.isArray(signatures) && signatures.length === 2);
  const keyFingerprints = new Set(),
    keyIds = new Set();
  for (const role of approvalRoles) {
    const matches = signatures.filter((s) => s.role === role);
    assert.equal(matches.length, 1);
    const s = matches[0],
      trusted = policy.keys?.[role];
    exact(s, ["role", "keyId", "signature"]);
    assert.ok(trusted && s.keyId === trusted.keyId && !keyIds.has(s.keyId));
    keyIds.add(s.keyId);
    const key = createPublicKey(trusted.publicKeyPem);
    assert.equal(key.asymmetricKeyType, "ed25519");
    const fingerprint = createHash("sha256")
      .update(key.export({ type: "spki", format: "der" }))
      .digest("hex");
    assert.ok(!keyFingerprints.has(fingerprint));
    keyFingerprints.add(fingerprint);
    assert.match(s.signature, /^[A-Za-z0-9+/]{86}==$/);
    const bytes = Buffer.from(s.signature, "base64");
    assert.equal(bytes.length, 64);
    assert.ok(verify(null, activationBytes(m), key, bytes), "Invalid signature");
  }
  return {
    schemaVersion: "skillup-activation-preflight-v1",
    status: "SIGNATURES_AND_PINS_VERIFIED",
    platformCommit: m.platformCommit,
    contentCommit: m.contentCommit,
    expiresAt: m.expiresAt,
    cohortSize: m.cohort.length,
    bankCount: m.banks.length,
    activationAllowed: false,
    productionAuthorized: false,
  };
}

// Independent checks are still required on each future request. This is an
// admission predicate, not a replacement for v2x_has_access or the hard runtime deny.
export function withinActivationScope(envelope, policy, evidence, actor, bank, now = Date.now()) {
  try {
    verifyActivation(envelope, policy, evidence, now);
    const manifest = envelope.manifest;
    return (
      manifest.cohort.includes(actor) &&
      manifest.banks.some(
        (b) =>
          b.bankId === bank.bankId &&
          b.moduleVersionId === bank.moduleVersionId &&
          b.contentDigest === bank.contentDigest,
      )
    );
  } catch {
    return false;
  }
}
