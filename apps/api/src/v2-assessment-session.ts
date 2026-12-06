import { ModuleAssessmentItemV2Schema } from "@skillup/content-schema";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { requireAuthenticatedLearner, requireTrustedRequestOrigin } from "./request-auth.js";

const uuid = z.string().uuid();
const locale = z.enum(["en", "ur"]);
const sessionSchema = z
  .object({
    sessionId: uuid,
    assessmentVersionId: uuid,
    expiresAt: z.iso.datetime({ offset: true }),
    maximum: z.number().int().min(150).max(5000),
    earned: z.number().int().min(0).max(5000),
    complete: z.boolean(),
    passed: z.boolean().nullable(),
    pendingAttempts: z.number().int().min(0).max(4000),
    items: z
      .array(
        z
          .object({
            itemId: uuid,
            ordinal: z.number().int().min(0).max(199),
            definition: ModuleAssessmentItemV2Schema,
            attemptsUsed: z.number().int().min(0).max(20),
            bestPoints: z.number().int().min(0).max(25).nullable(),
            pending: z.boolean(),
          })
          .strict(),
      )
      .min(12)
      .max(200),
  })
  .strict();

class SessionError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Explicit learner DTO. Source references and rubric identifiers are server-only. */
export function projectV2Session(raw: unknown) {
  const session = sessionSchema.parse(raw);
  const total = session.items.reduce((sum, item) => sum + item.definition.points, 0);
  if (
    total !== session.maximum ||
    session.earned > total ||
    new Set(session.items.map((item) => item.itemId)).size !== session.items.length ||
    new Set(session.items.map((item) => item.ordinal)).size !== session.items.length ||
    session.items.some((item) => (item.bestPoints ?? 0) > item.definition.points)
  ) {
    throw new Error("Invalid session manifest");
  }
  return {
    sessionId: session.sessionId,
    assessmentVersionId: session.assessmentVersionId,
    expiresAt: new Date(session.expiresAt).toISOString(),
    maximum: session.maximum,
    earned: session.earned,
    complete: session.complete,
    passed: session.passed,
    pendingAttempts: session.pendingAttempts,
    items: session.items.map((item) => {
      const definition = item.definition;
      const common = {
        itemId: item.itemId,
        ordinal: item.ordinal,
        prompt: definition.prompt,
        points: definition.points,
        attemptsUsed: item.attemptsUsed,
        bestPoints: item.bestPoints,
        pending: item.pending,
      };
      switch (definition.type) {
        case "choice":
          return {
            ...common,
            type: definition.type,
            options: definition.options,
            selectionLimit: definition.selectionLimit,
          };
        case "numeric":
          return { ...common, type: definition.type, unit: definition.unit };
        case "written":
          return { ...common, type: definition.type, maxLength: definition.maxLength };
        default:
          throw new Error("Unsupported assessment item");
      }
    }),
  };
}

async function readSession(client: PoolClient, actorId: string, sessionId: string) {
  const result = await client.query<{ snapshot: unknown }>(
    "select v2_read_pilot_session($1, $2) as snapshot",
    [actorId, sessionId],
  );
  return projectV2Session(result.rows[0]?.snapshot);
}

export function createV2SessionService(options: Readonly<{ pool: Pool; enabled?: boolean }>) {
  async function transaction<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    if (options.enabled !== true) throw new SessionError(404, "Assessment unavailable.");
    let client: PoolClient | undefined;
    try {
      client = await options.pool.connect();
      await client.query("begin isolation level read committed");
      const result = await action(client);
      await client.query("commit");
      return result;
    } catch (error) {
      if (client) await client.query("rollback").catch(() => undefined);
      const code =
        typeof error === "object" && error !== null && "code" in error ? error.code : null;
      if (code === "42501") throw new SessionError(404, "Assessment unavailable.");
      throw new SessionError(503, "Assessment temporarily unavailable.");
    } finally {
      client?.release();
    }
  }
  return {
    start(actorId: string, moduleId: string, requestedLocale: "en" | "ur") {
      return transaction(async (client) => {
        const result = await client.query<{ id: string }>(
          "select v2_start_or_resume_pilot($1, $2, $3) as id",
          [uuid.parse(actorId), uuid.parse(moduleId), locale.parse(requestedLocale)],
        );
        return readSession(client, actorId, uuid.parse(result.rows[0]?.id));
      });
    },
    read(actorId: string, sessionId: string) {
      return transaction((client) =>
        readSession(client, uuid.parse(actorId), uuid.parse(sessionId)),
      );
    },
  };
}

/** Explicit opt-in, not wired into production application construction. */
export function registerV2SessionRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    config: ApiConfig;
    authService: AuthService;
    service: ReturnType<typeof createV2SessionService>;
  }>,
): void {
  if (options.enabled !== true) return;
  app.post("/v1/assessments/v2/modules/:moduleId/sessions", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    if (!request.headers.origin) throw new SessionError(403, "Trusted origin required.");
    const { moduleId } = z.object({ moduleId: uuid }).parse(request.params);
    const body = z.object({ locale }).strict().parse(request.body);
    return options.service.start(learner.id, moduleId, body.locale);
  });
  app.get("/v1/assessments/v2/sessions/:sessionId", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const { sessionId } = z.object({ sessionId: uuid }).parse(request.params);
    return options.service.read(learner.id, sessionId);
  });
}
