import type { PoolClient } from "pg";

/** Conservative, opt-in pilot verifier. Call only within the submission transaction. */
export async function verifyV2PilotAccess(
  client: PoolClient,
  actorId: string,
  assessmentVersionId: string,
): Promise<boolean> {
  const result = await client.query<{ allowed: boolean }>(
    "select v2_has_pilot_access($1, $2) as allowed",
    [actorId, assessmentVersionId],
  );
  return result.rows[0]?.allowed === true;
}
