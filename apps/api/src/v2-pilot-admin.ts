import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { requireAuthenticatedLearner, requireTrustedRequestOrigin } from "./request-auth.js";

const uuid = z.string().uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const grant = { userId: uuid, durationHours: z.number().int().min(1).max(720) };
const commandSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("approve"),
      kind: z.enum(["subject", "accessibility"]),
      approvedDigest: digest,
      evidenceDigest: digest,
    })
    .strict(),
  z.object({ action: z.literal("publish"), approvedDigest: digest }).strict(),
  z.object({ action: z.literal("grant_learner"), ...grant }).strict(),
  z.object({ action: z.literal("grant_reviewer"), ...grant }).strict(),
  z.object({ action: z.literal("revoke_learner"), userId: uuid }).strict(),
  z.object({ action: z.literal("revoke_reviewer"), userId: uuid }).strict(),
  z.object({ action: z.literal("withdraw") }).strict(),
  z
    .object({
      action: z.literal("emergency_withdraw"),
      reasonCode: z.enum(["privacy", "integrity", "security", "availability"]),
    })
    .strict(),
]);
type Command = z.infer<typeof commandSchema>;

class PilotAdminError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const unavailable = () => new PilotAdminError(404, "Pilot administration unavailable.");

async function execute(client: PoolClient, actor: string, version: string, command: Command) {
  if (command.action === "approve") {
    await client.query("select v2_record_editorial_approval($1, $2, $3, $4, $5)", [
      version,
      command.kind,
      actor,
      command.approvedDigest,
      command.evidenceDigest,
    ]);
    return;
  }
  if (command.action === "publish") {
    const result = await client.query(
      `insert into v2_assessment_pilot_releases
        (assessment_version_id, approved_digest, subject_reviewer_id,
         accessibility_reviewer_id, publisher_id, published_at)
        select $1, $2, s.reviewer_id, a.reviewer_id, $3, now()
        from v2_assessment_editorial_approvals s
        join v2_assessment_editorial_approvals a on a.assessment_version_id = s.assessment_version_id
        where s.assessment_version_id = $1 and s.review_kind = 'subject'
          and a.review_kind = 'accessibility'`,
      [version, command.approvedDigest, actor],
    );
    if (result.rowCount !== 1) throw unavailable();
    return;
  }
  // An active security administrator can only withdraw, never publish or grant.
  if (command.action === "emergency_withdraw") {
    const changed = await client.query(
      `update v2_assessment_pilot_releases set withdrawn_at = now()
        where assessment_version_id = $1 and withdrawn_at is null and published_at <= now()`,
      [version],
    );
    if (changed.rowCount !== 1) throw unavailable();
    return;
  }
  // Only the original publisher can manage this release; no role escalation.
  const release = await client.query(
    `select assessment_version_id from v2_assessment_pilot_releases
      where assessment_version_id = $1 and publisher_id = $2
        and withdrawn_at is null and published_at <= now() for update`,
    [version, actor],
  );
  if (release.rowCount !== 1) throw unavailable();
  if (command.action === "withdraw") {
    await client.query(
      "update v2_assessment_pilot_releases set withdrawn_at = now() where assessment_version_id = $1",
      [version],
    );
    return;
  }
  if (command.action === "grant_learner" || command.action === "grant_reviewer") {
    const active = await client.query("select id from users where id = $1 and status = 'active'", [
      command.userId,
    ]);
    if (active.rowCount !== 1 || command.userId === actor) throw unavailable();
    if (command.action === "grant_learner") {
      await client.query(
        `insert into v2_assessment_pilot_grants(assessment_version_id, user_id, expires_at)
          values ($1, $2, now() + make_interval(hours => $3))`,
        [version, command.userId, command.durationHours],
      );
    } else {
      const allowed = await client.query<{ allowed: boolean }>(
        "select v2_has_editorial_role($1, 'content_reviewer') as allowed",
        [command.userId],
      );
      if (allowed.rows[0]?.allowed !== true) throw unavailable();
      await client.query(
        `insert into v2_written_reviewer_grants
          (assessment_version_id, reviewer_id, granted_by, expires_at)
          values ($1, $2, $3, now() + make_interval(hours => $4))`,
        [version, command.userId, actor, command.durationHours],
      );
    }
    return;
  }
  const sql =
    command.action === "revoke_learner"
      ? `update v2_assessment_pilot_grants set revoked_at = now()
         where assessment_version_id = $1 and user_id = $2 and revoked_at is null`
      : `update v2_written_reviewer_grants set revoked_at = now()
         where assessment_version_id = $1 and reviewer_id = $2 and revoked_at is null`;
  const changed = await client.query(sql, [version, command.userId]);
  if (changed.rowCount !== 1) throw unavailable();
}

/** Isolated candidate administration service; no runtime registration. */
export function createV2PilotAdminService(
  options: Readonly<{ pool: Pool; enabled?: boolean; releaseSha: string }>,
) {
  return {
    async apply(actorId: string, versionId: string, raw: unknown, correlationId: string) {
      if (options.enabled !== true) throw unavailable();
      const actor = uuid.parse(actorId);
      const version = uuid.parse(versionId);
      const command = commandSchema.parse(raw);
      const role =
        command.action === "approve"
          ? "content_reviewer"
          : command.action === "emergency_withdraw"
            ? "security_admin"
            : "publisher";
      let client: PoolClient | undefined;
      try {
        client = await options.pool.connect();
        await client.query("begin isolation level serializable");
        const allowed = await client.query<{ allowed: boolean }>(
          "select v2_has_editorial_role($1, $2) as allowed",
          [actor, role],
        );
        if (allowed.rows[0]?.allowed !== true) throw unavailable();
        const target = await client.query(
          "select id from v2_module_assessment_versions where id = $1 and state = 'frozen' for update",
          [version],
        );
        if (target.rowCount !== 1) throw unavailable();
        await execute(client, actor, version, command);
        // Audit and state transition commit together. No learner answer or free-text evidence.
        await client.query(
          `insert into privileged_audit_events
            (actor_user_id, actor_role, action, target_type, target_id, result,
             reason, correlation_id, release_sha, metadata)
            values ($1,$2,$3,'v2_assessment_version',$4,'succeeded',
              'V2 pilot administration',$5,$6,$7::jsonb)`,
          [
            actor,
            role,
            `v2.pilot.${command.action}`,
            version,
            correlationId,
            options.releaseSha,
            JSON.stringify(
              "userId" in command
                ? { targetUserId: command.userId }
                : command.action === "emergency_withdraw"
                  ? { reasonCode: command.reasonCode }
                  : {},
            ),
          ],
        );
        await client.query("commit");
        return { assessmentVersionId: version, action: command.action, recorded: true };
      } catch (error) {
        if (client) await client.query("rollback").catch(() => undefined);
        const code =
          typeof error === "object" && error !== null && "code" in error ? error.code : null;
        // A denied event must survive rollback, without recording untrusted command fields.
        if (
          client &&
          ((error instanceof PilotAdminError && error.statusCode === 404) || code === "42501")
        ) {
          try {
            await client.query(
              `insert into privileged_audit_events
                (actor_user_id, action, target_type, target_id, result, reason,
                 correlation_id, release_sha, metadata)
                values ($1,$2,'v2_assessment_version',$3,'denied',
                  'V2 pilot authorization denied',$4,$5,'{}'::jsonb)`,
              [actor, `v2.pilot.${command.action}`, version, correlationId, options.releaseSha],
            );
          } catch {
            throw new PilotAdminError(503, "Pilot administration unavailable.");
          }
        }
        if (error instanceof PilotAdminError) throw error;
        if (code === "42501") throw unavailable();
        if (["23505", "23514", "55000", "40001"].includes(String(code))) {
          throw new PilotAdminError(409, "Pilot administration conflict.");
        }
        throw new PilotAdminError(503, "Pilot administration unavailable.");
      } finally {
        client?.release();
      }
    },
  };
}

export function registerV2PilotAdminRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    config: ApiConfig;
    authService: AuthService;
    service: Pick<ReturnType<typeof createV2PilotAdminService>, "apply">;
  }>,
): void {
  if (options.enabled !== true) return;
  if (
    options.config.APP_ENV !== "test" &&
    !(options.config.APP_ENV === "staging" && options.config.FEATURE_V2_PILOT_ADMIN === true)
  ) {
    throw new Error("Synthetic pilot administration only.");
  }
  app.post("/v1/admin/assessments/v2/:versionId/commands", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    if (!request.headers.origin) throw new PilotAdminError(403, "Trusted origin required.");
    const { versionId } = z.object({ versionId: uuid }).parse(request.params);
    const command = commandSchema.parse(request.body);
    return options.service.apply(learner.id, versionId, command, request.id);
  });
}
