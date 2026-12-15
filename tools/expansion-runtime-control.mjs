import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { activationBytes, verifyActivation } from "./expansion-activation-control.mjs";

// The trusted control record is read and locked in the SAME DB transaction as
// the guarded operation. The owner-only authority writer must serialize updates
// against this row. Never accept an envelope, policy, actor or bank from a request body.
export async function withRuntimeAdmission(pool, context, operation, now = Date.now) {
  assert.equal(context.environment, "production");
  assert.match(context.releaseSha, /^[a-f0-9]{40}$/);
  assert.equal(typeof operation, "function");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await client.query(
      "select generation, request_id, envelope_digest, platform_commit, enabled, revoked_at from v2x_activation_authority where singleton=true for share",
    );
    assert.equal(result.rowCount, 1);
    const row = result.rows[0];
    assert.equal(row.enabled, true);
    assert.equal(row.revoked_at, null);
    assert.equal(row.platform_commit, context.releaseSha);
    assert.match(String(row.generation), /^[1-9][0-9]{0,17}$/);
    assert.equal(String(row.generation), String(context.policy.generation));
    const verified = verifyActivation(context.envelope, context.policy, context.evidence, now());
    const manifest = context.envelope.manifest;
    assert.equal(verified.platformCommit, context.releaseSha);
    assert.equal(row.request_id, manifest.requestId);
    assert.equal(
      row.envelope_digest,
      createHash("sha256").update(activationBytes(manifest)).digest("hex"),
    );
    assert.ok(manifest.cohort.includes(context.actorId));
    const bank = context.bank;
    assert.ok(
      manifest.banks.some(
        (b) =>
          b.bankId === bank.bankId &&
          b.moduleVersionId === bank.moduleVersionId &&
          b.contentDigest === bank.contentDigest,
      ),
    );
    // Check actual frozen release pins and existing learner eligibility in the same transaction.
    const access = await client.query(
      "select 1 from v2x_banks b join v2x_releases r on r.bank_id=b.id where b.id=$1 and b.module_version_id=$2 and b.content_digest=$3 and b.state='frozen' and r.content_digest=b.content_digest and r.withdrawn_at is null and v2x_has_access($4,b.id) for share of b,r",
      [bank.bankId, bank.moduleVersionId, bank.contentDigest, context.actorId],
    );
    assert.equal(access.rowCount, 1);
    const value = await operation(client);
    // A long-running request must not commit after the approval expires.
    assert.ok(Date.parse(manifest.expiresAt) > now());
    await client.query("commit");
    return value;
  } catch {
    await client.query("rollback").catch(() => {});
    throw new Error("Expansion runtime admission denied.");
  } finally {
    client.release();
  }
}
