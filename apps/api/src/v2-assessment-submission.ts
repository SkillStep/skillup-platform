import { ModuleAssessmentItemV2Schema } from "@skillup/content-schema";
import { exactChoiceScore, numericMatches } from "@skillup/gameplay-engine";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { requireAuthenticatedLearner, requireTrustedRequestOrigin } from "./request-auth.js";

const uuid = z.string().uuid();
const decimal = z.string().regex(/^-?\d{1,12}(?:\.\d{1,6})?$/);
const responseSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("choice"),
      selected: z.array(z.string().min(1).max(128)).min(1).max(4),
    })
    .strict(),
  z.object({ type: z.literal("numeric"), value: decimal, unit: z.string().max(32) }).strict(),
  z.object({ type: z.literal("written"), value: z.string().trim().min(1).max(10000) }).strict(),
]);
const submissionSchema = z
  .object({ itemId: uuid, idempotencyKey: uuid, response: responseSchema })
  .strict();
type Submission = z.infer<typeof submissionSchema>;
const receiptSchema = z
  .object({
    attemptId: uuid,
    status: z.enum(["settled", "pending"]),
    awardedPoints: z.number().int().min(0).max(25).nullable(),
    maxPoints: z.union([z.literal(10), z.literal(25)]),
  })
  .strict();

class AssessmentError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Private evaluator is read only inside the server transaction. Never return it. */
export function evaluateV2Submission(
  publicPayload: unknown,
  privatePayload: unknown,
  response: unknown,
): number | null {
  const item = ModuleAssessmentItemV2Schema.parse(publicPayload);
  const answer = responseSchema.parse(response);
  if (item.type === "choice" && answer.type === "choice") {
    const rule = z
      .object({ correctOptionKeys: z.array(z.string()).min(1).max(4) })
      .parse(privatePayload);
    const available = item.options.map((option) => option.id);
    if (
      new Set(answer.selected).size !== answer.selected.length ||
      answer.selected.length > item.selectionLimit ||
      answer.selected.some((key) => !available.includes(key))
    ) {
      throw new AssessmentError(400, "Invalid answer selection.");
    }
    return exactChoiceScore(
      answer.selected,
      rule.correctOptionKeys,
      available,
      item.selectionLimit,
    );
  }
  if (item.type === "numeric" && answer.type === "numeric") {
    const rule = z
      .object({
        expected: decimal,
        tolerance: decimal,
        unit: z.string().max(32),
        places: z.number().int().min(0).max(6),
      })
      .parse(privatePayload);
    if (rule.unit !== item.unit || rule.tolerance.startsWith("-"))
      throw new Error("Invalid evaluator");
    if ((answer.value.split(".")[1]?.length ?? 0) > rule.places) {
      throw new AssessmentError(400, "Too many decimal places.");
    }
    return numericMatches(answer, rule) ? 25 : 0;
  }
  if (
    item.type === "written" &&
    answer.type === "written" &&
    answer.value.length <= item.maxLength
  ) {
    return null;
  }
  throw new AssessmentError(400, "Response does not match assessment item.");
}

type AccessVerifier = (
  client: PoolClient,
  actorId: string,
  assessmentVersionId: string,
) => Promise<boolean>;
type ItemRow = {
  assessment_version_id: string;
  public_payload: unknown;
  private_evaluation: unknown;
  evaluator_version: string;
  max_points: number;
  response_type: string;
};
type AttemptRow = { id: string; awarded_points: number | null; max_points: number };

/** Candidate service. Default-off, requires trusted access verifier using the SAME
 * transaction, and must not be installed in the live application before gates. */
export function createV2SubmissionService(
  options: Readonly<{
    pool: Pool;
    enabled?: boolean;
    verifyAccess: AccessVerifier;
    writtenModelRevision?: string;
  }>,
) {
  const modelRevision = z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/)
    .optional()
    .parse(options.writtenModelRevision);
  return {
    async submit(actorId: string, sessionId: string, raw: unknown) {
      if (options.enabled !== true) throw new AssessmentError(404, "Assessment unavailable.");
      const input = submissionSchema.parse(raw);
      let client: PoolClient | undefined;
      try {
        client = await options.pool.connect();
        await client.query("begin isolation level serializable");
        const session = await client.query<{ assessment_version_id: string }>(
          "select assessment_version_id from v2_assessment_sessions where id = $1 and user_id = $2 and expires_at > clock_timestamp() for update",
          [uuid.parse(sessionId), uuid.parse(actorId)],
        );
        const version = session.rows[0]?.assessment_version_id;
        if (!version || !(await options.verifyAccess(client, actorId, version))) {
          throw new AssessmentError(404, "Assessment unavailable.");
        }
        const result = await client.query<ItemRow>(
          `select i.assessment_version_id, i.public_payload, i.max_points, i.response_type,
            e.private_evaluation, e.evaluator_version
            from v2_assessment_items i join v2_assessment_item_evaluators e on e.item_id = i.id
            where i.id = $1 and i.assessment_version_id = $2`,
          [input.itemId, version],
        );
        const item = result.rows[0];
        if (!item) throw new AssessmentError(404, "Assessment unavailable.");
        const definition = ModuleAssessmentItemV2Schema.parse(item.public_payload);
        if (definition.type !== item.response_type || definition.points !== item.max_points) {
          throw new Error("Invalid item manifest");
        }
        const points = evaluateV2Submission(
          item.public_payload,
          item.private_evaluation,
          input.response,
        );
        const recorded = await client.query<{ id: string }>(
          "select v2_record_submission($1, $2, $3, $4, $5::jsonb) as id",
          [actorId, sessionId, input.itemId, input.idempotencyKey, JSON.stringify(input.response)],
        );
        const attemptId = recorded.rows[0]?.id;
        if (!attemptId) throw new Error("Attempt unavailable");
        if (points !== null) {
          await client.query(
            `insert into v2_assessment_settlements(attempt_id, max_points, awarded_points, evaluator_version)
              values ($1, $2, $3, $4) on conflict (attempt_id) do nothing`,
            [attemptId, item.max_points, points, item.evaluator_version],
          );
        }
        const stored = await client.query<AttemptRow>(
          `select a.id, a.max_points, s.awarded_points from v2_assessment_attempts a
            left join v2_assessment_settlements s on s.attempt_id = a.id where a.id = $1`,
          [attemptId],
        );
        const row = stored.rows[0];
        if (!row) throw new Error("Attempt unavailable");
        if (row.awarded_points === null) {
          if (definition.type !== "written" || !modelRevision) {
            throw new AssessmentError(503, "Written evaluation is unavailable.");
          }
          // An existing job preserves its original model pin on exact replay.
          // Queue creation and attempt creation commit or roll back together.
          const queued = await client.query<{ id: string }>(
            `select v2_enqueue_written_job($1, coalesce(
              (select model_revision from v2_written_grade_jobs where attempt_id = $1), $2)) as id`,
            [attemptId, modelRevision],
          );
          if (queued.rows[0]?.id !== attemptId) throw new Error("Written queue unavailable");
        }
        const receipt = receiptSchema.parse({
          attemptId: row.id,
          status: row.awarded_points === null ? "pending" : "settled",
          awardedPoints: row.awarded_points,
          maxPoints: row.max_points,
        });
        await client.query("commit");
        return receipt;
      } catch (error) {
        if (client) await client.query("rollback").catch(() => undefined);
        if (error instanceof AssessmentError) throw error;
        // No Zod private payload diagnostics, PostgreSQL details or learner text escape.
        const code =
          typeof error === "object" && error !== null && "code" in error ? error.code : null;
        if (code === "23505" || code === "55000" || code === "40001" || code === "23514") {
          throw new AssessmentError(
            409,
            "Submission conflict. Reload and retry with the same request key.",
          );
        }
        if (code === "42501") throw new AssessmentError(404, "Assessment unavailable.");
        throw new AssessmentError(503, "Assessment temporarily unavailable.");
      } finally {
        client?.release();
      }
    },
  };
}

type SubmissionService = {
  submit(
    actorId: string,
    sessionId: string,
    input: Submission,
  ): Promise<z.infer<typeof receiptSchema>>;
};

/** Explicit opt-in registration; not called by index.ts or buildApi. */
export function registerV2SubmissionRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    config: ApiConfig;
    authService: AuthService;
    service: SubmissionService;
  }>,
): void {
  if (options.enabled !== true) return;
  app.post("/v1/assessments/v2/sessions/:sessionId/submissions", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    if (!request.headers.origin) throw new AssessmentError(403, "Trusted origin required.");
    const { sessionId } = z.object({ sessionId: uuid }).parse(request.params);
    const input = submissionSchema.parse(request.body);
    return receiptSchema.parse(await options.service.submit(learner.id, sessionId, input));
  });
}
