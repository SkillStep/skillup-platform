import { createHash, timingSafeEqual } from "node:crypto";

import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

const uuid = z.string().uuid();
const claimInput = z.object({ leaseSeconds: z.number().int().min(10).max(300) }).strict();
const lease = z
  .object({
    attemptId: uuid,
    leaseToken: uuid,
    evaluatorVersion: z.string().min(1).max(128),
    modelRevision: z.string().min(1).max(128),
  })
  .strict();
const completeInput = z
  .object({ leaseToken: uuid, scores: z.array(z.number().int().min(0).max(5)).length(5) })
  .strict();
const failInput = z.object({ leaseToken: uuid, retryable: z.boolean() }).strict();

class QueueError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function safeError(error: unknown): never {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  if (code === "42501") throw new QueueError(404, "Written lease unavailable.");
  if (code === "23505" || code === "55000" || code === "40001") {
    throw new QueueError(409, "Written queue conflict.");
  }
  throw new QueueError(503, "Written queue unavailable.");
}

/** Candidate queue control only. No learner payload, provider call or settlement. */
export function createV2WrittenQueueService(options: Readonly<{ pool: Pool; enabled?: boolean }>) {
  function requireEnabled() {
    if (options.enabled !== true) throw new QueueError(404, "Written queue unavailable.");
  }
  return {
    async claim(leaseSeconds: number) {
      requireEnabled();
      const input = claimInput.parse({ leaseSeconds });
      try {
        const result = await options.pool.query(
          `select attempt_id as "attemptId", lease_token as "leaseToken",
            evaluator_version as "evaluatorVersion", model_revision as "modelRevision"
            from v2_claim_written_job($1)`,
          [input.leaseSeconds],
        );
        return result.rows.length === 0 ? null : lease.parse(result.rows[0]);
      } catch (error) {
        return safeError(error);
      }
    },
    async complete(attemptId: string, raw: unknown) {
      requireEnabled();
      const input = completeInput.parse(raw);
      const id = uuid.parse(attemptId);
      try {
        const result = await options.pool.query<{ id: string }>(
          "select v2_complete_written_job($1, $2, $3::integer[]) as id",
          [id, input.leaseToken, input.scores],
        );
        if (result.rows[0]?.id !== id) throw new Error("Invalid completion receipt.");
        return { attemptId: id, state: "review" as const };
      } catch (error) {
        return safeError(error);
      }
    },
    async fail(attemptId: string, raw: unknown) {
      requireEnabled();
      const input = failInput.parse(raw);
      const id = uuid.parse(attemptId);
      try {
        const result = await options.pool.query<{ state: string }>(
          "select v2_fail_written_job($1, $2, $3) as state",
          [id, input.leaseToken, input.retryable],
        );
        return {
          attemptId: id,
          state: z.enum(["queued", "exhausted"]).parse(result.rows[0]?.state),
        };
      } catch (error) {
        return safeError(error);
      }
    },
  };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

/** Synthetic CI only. A separate credential must be explicitly supplied.
 * Do not register in the production app or expose through a public proxy.
 */
export function registerV2WrittenQueueRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    environment: string;
    sharedSecret: string;
    service: ReturnType<typeof createV2WrittenQueueService>;
  }>,
): void {
  if (options.enabled !== true) return;
  if (options.environment !== "test" || options.sharedSecret.length < 32) {
    throw new Error("Unsafe written queue configuration.");
  }
  const expected = digest(`Bearer ${options.sharedSecret}`);
  const prefix = "/v1/internal/assessments/v2/written-jobs";
  app.post(`${prefix}/claim`, async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) {
      throw new QueueError(401, "Worker authentication required.");
    }
    const input = claimInput.parse(request.body);
    const result = await options.service.claim(input.leaseSeconds);
    if (result === null) return reply.code(204).send();
    return lease.parse(result);
  });
  app.post(`${prefix}/:attemptId/complete`, async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) {
      throw new QueueError(401, "Worker authentication required.");
    }
    const { attemptId } = z.object({ attemptId: uuid }).parse(request.params);
    return options.service.complete(attemptId, completeInput.parse(request.body));
  });
  app.post(`${prefix}/:attemptId/fail`, async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) {
      throw new QueueError(401, "Worker authentication required.");
    }
    const { attemptId } = z.object({ attemptId: uuid }).parse(request.params);
    return options.service.fail(attemptId, failInput.parse(request.body));
  });
}
