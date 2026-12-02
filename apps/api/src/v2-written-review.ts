import { RUBRIC_CRITERIA_V2, rubricPoints } from "@skillup/gameplay-engine";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { requireAuthenticatedLearner, requireTrustedRequestOrigin } from "./request-auth.js";

const uuid = z.string().uuid();
const score = z.number().int().min(0).max(5);
const criteria = z
  .object({
    accuracy: score,
    reasoning: score,
    completeness: score,
    practical_relevance: score,
    clarity: score,
  })
  .strict();
const inputSchema = z
  .object({
    evaluatorVersion: z.string().min(1).max(128),
    criteria,
  })
  .strict();
const receiptSchema = z
  .object({
    attemptId: uuid,
    awardedPoints: z.number().int().min(0).max(25),
    maxPoints: z.literal(25),
    status: z.literal("settled"),
  })
  .strict();

type ReviewInput = z.infer<typeof inputSchema>;
type ReviewReceipt = z.infer<typeof receiptSchema>;

class ReviewError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Candidate service: only the authenticated reviewer may submit criteria.
 * Database grant checks and settlement occur in the same transaction.
 */
export function createV2WrittenReviewService(options: Readonly<{ pool: Pool; enabled?: boolean }>) {
  return {
    async settle(reviewerId: string, attemptId: string, raw: unknown): Promise<ReviewReceipt> {
      if (options.enabled !== true) throw new ReviewError(404, "Review unavailable.");
      const input = inputSchema.parse(raw);
      const reviewer = uuid.parse(reviewerId);
      const attempt = uuid.parse(attemptId);
      let client: PoolClient | undefined;
      try {
        client = await options.pool.connect();
        await client.query("begin isolation level serializable");
        const result = await client.query<{ id: string }>(
          "select v2_settle_written_review($1, $2, $3, $4::integer[]) as id",
          [
            attempt,
            reviewer,
            input.evaluatorVersion,
            RUBRIC_CRITERIA_V2.map((key) => input.criteria[key]),
          ],
        );
        if (result.rows[0]?.id !== attempt) throw new Error("Invalid review receipt.");
        const stored = await client.query<{ awarded_points: number; max_points: number }>(
          "select awarded_points, max_points from v2_assessment_settlements where attempt_id = $1",
          [attempt],
        );
        const row = stored.rows[0];
        if (!row || row.awarded_points !== rubricPoints(input.criteria)) {
          throw new Error("Invalid settlement.");
        }
        const receipt = receiptSchema.parse({
          attemptId: attempt,
          awardedPoints: row.awarded_points,
          maxPoints: row.max_points,
          status: "settled",
        });
        await client.query("commit");
        return receipt;
      } catch (error) {
        if (client) await client.query("rollback").catch(() => undefined);
        const code =
          typeof error === "object" && error !== null && "code" in error ? error.code : null;
        if (code === "42501") throw new ReviewError(404, "Review unavailable.");
        if (code === "23505" || code === "55000" || code === "40001") {
          throw new ReviewError(409, "Review conflict. Refresh and retry the same criteria.");
        }
        throw new ReviewError(503, "Review temporarily unavailable.");
      } finally {
        client?.release();
      }
    },
  };
}

/** Explicit opt-in only. No registration in buildApi or production index. */
export function registerV2WrittenReviewRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    config: ApiConfig;
    authService: AuthService;
    service: {
      settle(reviewerId: string, attemptId: string, input: ReviewInput): Promise<ReviewReceipt>;
    };
  }>,
): void {
  if (options.enabled !== true) return;
  app.post("/v1/assessments/v2/reviews/:attemptId/settlement", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    if (!request.headers.origin) throw new ReviewError(403, "Trusted origin required.");
    requireTrustedRequestOrigin(request, options.config);
    const reviewer = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    const { attemptId } = z.object({ attemptId: uuid }).parse(request.params);
    const input = inputSchema.parse(request.body);
    return receiptSchema.parse(await options.service.settle(reviewer.id, attemptId, input));
  });
}
