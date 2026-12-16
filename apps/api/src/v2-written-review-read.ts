import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { requireAuthenticatedLearner } from "./request-auth.js";

const uuid = z.string().uuid();
const mode = z.enum(["advisory_review", "manual_fallback"]);
const revision = z.string().min(1).max(128);
const anchors = z.array(z.string().min(1).max(10000)).length(3);
const queueSchema = z
  .array(z.object({ attempt_id: uuid, evaluator_version: revision, review_mode: mode }).strict())
  .max(50);
const detailSchema = z
  .object({
    attemptId: uuid,
    evaluatorVersion: revision,
    reviewMode: mode,
    prompt: z.string().min(20).max(4000),
    response: z.string().min(1).max(10000),
    anchors: z
      .object({
        accuracy: anchors,
        reasoning: anchors,
        completeness: anchors,
        practical_relevance: anchors,
        clarity: anchors,
      })
      .strict(),
    reference: z.string().min(1).max(10000),
  })
  .strict();

class ReviewReadError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function safeError(error: unknown): never {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  if (code === "42501") throw new ReviewReadError(404, "Review unavailable.");
  throw new ReviewReadError(503, "Review temporarily unavailable.");
}

export function createV2WrittenReviewReadService(
  options: Readonly<{ pool: Pool; enabled?: boolean }>,
) {
  return {
    async list(reviewerId: string) {
      if (options.enabled !== true) throw new ReviewReadError(404, "Review unavailable.");
      try {
        const result = await options.pool.query("select * from v2_reviewer_pending_jobs($1)", [
          uuid.parse(reviewerId),
        ]);
        return queueSchema.parse(result.rows).map((row) => ({
          attemptId: row.attempt_id,
          evaluatorVersion: row.evaluator_version,
          reviewMode: row.review_mode,
        }));
      } catch (error) {
        return safeError(error);
      }
    },
    async read(reviewerId: string, attemptId: string) {
      if (options.enabled !== true) throw new ReviewReadError(404, "Review unavailable.");
      try {
        const result = await options.pool.query<{ detail: unknown }>(
          "select v2_read_written_review($1, $2) as detail",
          [uuid.parse(reviewerId), uuid.parse(attemptId)],
        );
        const detail = detailSchema.parse(result.rows[0]?.detail);
        if (detail.attemptId !== attemptId) throw new Error("Invalid review detail.");
        return detail;
      } catch (error) {
        return safeError(error);
      }
    },
  };
}

/** Explicit opt-in; never registered in the live app. */
export function registerV2WrittenReviewReadRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    config: ApiConfig;
    authService: AuthService;
    service: ReturnType<typeof createV2WrittenReviewReadService>;
  }>,
): void {
  if (options.enabled !== true) return;
  app.get("/v1/assessments/v2/reviews", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const reviewer = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    return options.service.list(reviewer.id);
  });
  app.get("/v1/assessments/v2/reviews/:attemptId", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const reviewer = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    const { attemptId } = z.object({ attemptId: uuid }).parse(request.params);
    return options.service.read(reviewer.id, attemptId);
  });
}
