import { createHash, randomInt, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { ExpansionPublicItemSchema } from "@skillup/content-schema";
import {
  exactChoiceScore,
  expansionCourseScore,
  expansionModuleScore,
  matchingScore,
  numericMatches,
  objectiveOutcome,
  orderingScore,
  rubricPoints,
} from "@skillup/gameplay-engine";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { requireAuthenticatedLearner, requireTrustedRequestOrigin } from "./request-auth.js";

const uuid = z.string().uuid();
const key = z.string().min(1).max(128);
const keys = z.array(key).min(1).max(10);
const pairs = z
  .array(z.object({ leftKey: key, rightKey: key }).strict())
  .min(3)
  .max(10);
const decimal = z.string().regex(/^-?\d{1,12}(?:\.\d{1,6})?$/);
const response = z.discriminatedUnion("type", [
  z.object({ type: z.literal("choice"), selected: keys.max(4) }).strict(),
  z.object({ type: z.literal("ordering"), ordered: keys.min(3) }).strict(),
  z.object({ type: z.literal("matching"), matches: pairs }).strict(),
  z.object({ type: z.literal("numeric"), value: decimal, unit: z.string().max(32) }).strict(),
  z.object({ type: z.literal("written"), value: z.string().trim().min(1).max(10000) }).strict(),
]);
const submission = z.object({ slotId: key, variantId: key, requestKey: uuid, response }).strict();
const rubric = z
  .object({
    accuracy: z.number().int().min(0).max(5),
    reasoning: z.number().int().min(0).max(5),
    completeness: z.number().int().min(0).max(5),
    practical_relevance: z.number().int().min(0).max(5),
    clarity: z.number().int().min(0).max(5),
  })
  .strict();

const revision = z.string().min(1).max(128);
const reviewCriterion = z.enum([
  "accuracy",
  "reasoning",
  "completeness",
  "practical_relevance",
  "clarity",
]);
const reviewEvaluation = z.object({
  evaluation: z.object({
    type: z.literal("written"),
    rubricVersionId: revision,
    reference: z.string().min(1).max(10000),
    criteria: z
      .array(
        z.object({
          key: reviewCriterion,
          anchors: z.array(z.string().min(1).max(10000)).length(6),
        }),
      )
      .length(5),
  }),
});
const reviewSettlement = z.object({ evaluatorVersion: revision, criteria: rubric }).strict();
const reviewerAssignment = z
  .object({
    reviewerId: uuid,
    hours: z.number().int().min(1).max(168),
    confirmation: z.literal("ASSIGN_EXPANSION_REVIEWER"),
  })
  .strict();

const reviewerLifecycle = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("renew"),
      hours: z.number().int().min(1).max(168),
      confirmation: z.literal("RENEW_EXPANSION_REVIEWER"),
    })
    .strict(),
  z
    .object({
      action: z.literal("revoke"),
      confirmation: z.literal("REVOKE_EXPANSION_REVIEWER"),
    })
    .strict(),
]);

// Same scope for queue, detail and settlement; never return learner identity or raw evaluator.
const reviewScope = `
  from v2x_attempts a join v2x_runs r on r.id=a.run_id
  join v2x_slots s on s.bank_id=a.bank_id and s.slot_id=a.slot_id
  join v2x_banks b on b.id=a.bank_id
  join v2x_reviewer_grants g on g.bank_id=b.id and g.reviewer_id=$1
  join v2x_releases rel on rel.bank_id=b.id and rel.publisher_id=g.granted_by
  join v2x_variants v on v.bank_id=a.bank_id and v.slot_id=a.slot_id
    and v.variant_id=a.variant_id
  join v2x_evaluators e on e.bank_id=a.bank_id and e.slot_id=a.slot_id
    and e.variant_id=a.variant_id
  where s.response_type='written' and a.points is null and r.user_id<>$1
    and b.state='frozen' and b.content_digest=rel.content_digest
    and rel.withdrawn_at is null and g.revoked_at is null
    and g.expires_at>clock_timestamp()
    and v2_has_editorial_role($1,'content_reviewer')
    and v2_has_editorial_role(rel.publisher_id,'publisher')
    and not exists(select 1 from v2x_manual_reviews mr where mr.attempt_id=a.id)`;

class ExpansionError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
const unavailable = () => new ExpansionError(404, "Assessment unavailable.");
const invalid = () => new ExpansionError(400, "Invalid assessment response.");
const conflict = () => new ExpansionError(409, "Assessment state changed. Reload and retry.");

function parseRouteInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw invalid();
  return parsed.data;
}

export function evaluateExpansionItem(
  definition: unknown,
  evaluator: unknown,
  submitted: unknown,
): number | null {
  const item = ExpansionPublicItemSchema.parse(definition);
  const input = response.safeParse(submitted);
  if (!input.success || item.type !== input.data.type) throw invalid();
  const answer = input.data;
  const rule = z.object({ evaluation: z.unknown() }).parse(evaluator).evaluation;
  try {
    if (item.type === "choice" && answer.type === "choice") {
      const config = z
        .object({ type: z.literal("choice"), correctOptionKeys: keys.max(4) })
        .parse(rule);
      return exactChoiceScore(
        answer.selected,
        config.correctOptionKeys,
        item.options.map((o) => o.id),
        item.selectionLimit,
      );
    }
    if (item.type === "ordering" && answer.type === "ordering") {
      const config = z
        .object({ type: z.literal("ordering"), correctOrder: keys.min(3) })
        .parse(rule);
      return orderingScore(
        answer.ordered,
        config.correctOrder,
        item.options.map((o) => o.id),
      );
    }
    if (item.type === "matching" && answer.type === "matching") {
      const config = z.object({ type: z.literal("matching"), correctPairs: pairs }).parse(rule);
      return matchingScore(
        answer.matches,
        config.correctPairs,
        item.left.map((o) => o.id),
        item.right.map((o) => o.id),
      );
    }
    if (item.type === "numeric" && answer.type === "numeric") {
      const config = z
        .object({
          type: z.literal("numeric"),
          expected: decimal,
          tolerance: decimal,
          unit: z.string().max(32),
          places: z.number().int().min(0).max(6),
        })
        .parse(rule);
      if (item.unit !== config.unit) throw new Error("Evaluator mismatch");
      return numericMatches(answer, config) ? 25 : 0;
    }
    if (item.type === "written" && answer.type === "written") {
      if (answer.value.length > item.maxLength) throw invalid();
      return null;
    }
  } catch {
    // No private evaluator or submitted content escapes.
    throw invalid();
  }
  throw invalid();
}

type Run = {
  id: string;
  user_id: string;
  module_id: string;
  bank_id: string;
  run_no: number;
  state: "active" | "locked" | "passed" | "superseded";
  unlock_at: Date | null;
};
type SlotRow = {
  slot_id: string;
  max_points: 10 | 25;
  response_type: string;
  attempts: number;
  points: number | null;
};
type VariantRow = {
  variant_id: string;
  public_payload: unknown;
  private_payload: unknown;
  hint: string | null;
};

// Retry only a PostgreSQL-confirmed serialization abort. Every attempt opens
// a fresh serializable transaction and repeats authorization and state checks.
// Do not retry domain conflicts, constraints or ambiguous connection/commit errors.
async function withTransaction<T>(pool: Pool, task: (client: PoolClient) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("begin isolation level serializable");
      const result = await task(client);
      await client.query("commit");
      return result;
    } catch (error) {
      const rolledBack = await client.query("rollback").then(
        () => true,
        () => false,
      );
      if (error instanceof ExpansionError) throw error;
      const code =
        typeof error === "object" && error !== null && "code" in error ? error.code : null;
      if (code !== "40001" || attempt >= 3 || !rolledBack) {
        if (["23505", "23514", "40001", "55000"].includes(String(code))) throw conflict();
        if (code === "42501") throw unavailable();
        throw new ExpansionError(503, "Assessment temporarily unavailable.");
      }
    } finally {
      client.release();
    }
    await delay(5 * (attempt + 1) + randomInt(0, 10));
  }
}

async function requireAccess(client: PoolClient, actor: string, bank: string) {
  const result = await client.query<{ allowed: boolean }>(
    "select v2x_has_access($1,$2) as allowed",
    [actor, bank],
  );
  if (result.rows[0]?.allowed !== true) throw unavailable();
}

async function lockLearner(client: PoolClient, actor: string) {
  const result = await client.query(
    "select id from users where id=$1 and status='active' for update",
    [actor],
  );
  if (result.rowCount !== 1) throw unavailable();
}

async function getRun(client: PoolClient, actor: string, id: string) {
  const result = await client.query<Run>(
    "select * from v2x_runs where id=$1 and user_id=$2 for update",
    [id, actor],
  );
  const run = result.rows[0];
  if (!run) throw unavailable();
  await requireAccess(client, actor, run.bank_id);
  return run;
}

async function slots(client: PoolClient, run: Run) {
  const result = await client.query<SlotRow>(
    `select s.slot_id,s.max_points,s.response_type,
       count(a.id)::int as attempts,max(coalesce(a.points,m.points)) as points
     from v2x_slots s left join v2x_attempts a on a.run_id=$1 and a.slot_id=s.slot_id
     left join v2x_manual_reviews m on m.attempt_id=a.id
     where s.bank_id=$2 group by s.slot_id,s.max_points,s.response_type,s.ordinal
     order by s.ordinal`,
    [run.id, run.bank_id],
  );
  return result.rows;
}

function nextSlot(rows: readonly SlotRow[]) {
  return rows.find((s) =>
    s.response_type === "written" ? s.attempts === 0 : s.points !== s.max_points,
  );
}

async function getVariant(client: PoolClient, run: Run, slot: SlotRow, used: number) {
  const result = await client.query<VariantRow>(
    `select v.variant_id,v.public_payload,e.private_payload,e.hint
     from v2x_variants v join v2x_evaluators e using(bank_id,slot_id,variant_id)
     where v.bank_id=$1 and v.slot_id=$2 order by v.variant_no`,
    [run.bank_id, slot.slot_id],
  );
  const row = result.rows[(run.run_no - 1 + used) % result.rows.length];
  if (!row || (slot.response_type !== "written" && result.rows.length < 3)) {
    throw new Error("Invalid variant manifest");
  }
  return row;
}

function score(rows: readonly SlotRow[]) {
  return expansionModuleScore(
    rows.map((s) => ({ slotId: s.slot_id, maxPoints: s.max_points })),
    rows.filter((s) => s.attempts > 0).map((s) => ({ slotId: s.slot_id, points: s.points })),
  );
}

async function snapshot(client: PoolClient, run: Run) {
  const rows = await slots(client, run);
  const selected = run.state === "active" ? nextSlot(rows) : undefined;
  if (!selected) {
    return {
      runId: run.id,
      state: run.state,
      unlockAt: run.unlock_at?.toISOString() ?? null,
      score: score(rows),
      next: null,
    };
  }
  const variant = await getVariant(client, run, selected, selected.attempts);
  const prior =
    selected.attempts === 1 && selected.response_type !== "written"
      ? await getVariant(client, run, selected, 0)
      : null;
  return {
    runId: run.id,
    state: run.state,
    unlockAt: null,
    score: score(rows),
    next: {
      slotId: selected.slot_id,
      variantId: variant.variant_id,
      definition: ExpansionPublicItemSchema.parse(variant.public_payload),
      attemptsRemaining: selected.response_type === "written" ? 1 : 2 - selected.attempts,
      hint: prior?.hint ?? null,
    },
  };
}

async function finalize(client: PoolClient, run: Run) {
  const result = score(await slots(client, run));
  if (result.complete && run.state === "active") {
    await client.query(
      `update v2x_runs set state=$2,
         unlock_at=case when $2='locked' then v2x_next_midnight(clock_timestamp()) else null end
         where id=$1 and state='active'`,
      [run.id, result.passed ? "passed" : "locked"],
    );
  }
}

/** Isolated expansion service: no runtime registration or production enablement.
 * All callers must derive actor IDs from authenticated server context. */
export function createExpansionService(pool: Pool, enabled = false, releaseSha = "unbound") {
  const check = () => {
    if (!enabled) throw unavailable();
  };
  return {
    async course(actorId: string, courseSlug: string, locale: "en" | "ur") {
      check();
      const actor = uuid.parse(actorId);
      return withTransaction(pool, async (client) => {
        const rows = await client.query<{
          module_id: string;
          bank_id: string;
          run_id: string | null;
        }>(
          `select mv.module_id,b.id as bank_id,r.id as run_id
             from v2x_banks b join learning_module_versions mv on mv.id=b.module_version_id
             join learning_modules m on m.id=mv.module_id
             join learning_paths p on p.id=m.learning_path_id
             join skills sk on sk.id=p.skill_id
             left join v2x_runs r on r.bank_id=b.id and r.user_id=$1
               and r.state in ('active','locked','passed')
             where sk.slug=$2 and mv.locale=$3 and v2x_has_access($1,b.id)
             order by m.sort_order,m.id`,
          [actor, courseSlug, locale],
        );
        if (new Set(rows.rows.map((row) => row.module_id)).size !== rows.rows.length) {
          throw unavailable();
        }
        const modules = [];
        const completed = [];
        for (const row of rows.rows) {
          const run = row.run_id ? await getRun(client, actor, row.run_id) : null;
          const result = run ? score(await slots(client, run)) : null;
          if (result?.complete) completed.push(result);
          modules.push({
            moduleId: row.module_id,
            state: run?.state ?? "not_started",
            score: result,
            unlockAt: run?.unlock_at?.toISOString() ?? null,
          });
        }
        const courseResult =
          modules.length === 6 && completed.length === 6
            ? expansionCourseScore(completed)
            : { score: null, passed: null };
        return { modules, courseResult };
      });
    },
    async start(actorId: string, moduleId: string, locale: "en" | "ur") {
      check();
      const actor = uuid.parse(actorId);
      const module = uuid.parse(moduleId);
      return withTransaction(pool, async (client) => {
        await lockLearner(client, actor);
        const current = await client.query<Run>(
          `select * from v2x_runs where user_id=$1 and module_id=$2
             and state in ('active','locked','passed') for update`,
          [actor, module],
        );
        const old = current.rows[0];
        let runNo = 1;
        let bank: string;
        if (old) {
          await requireAccess(client, actor, old.bank_id);
          const localeMatch = await client.query(
            `select 1 from v2x_banks b join learning_module_versions mv
               on mv.id=b.module_version_id where b.id=$1 and mv.locale=$2`,
            [old.bank_id, locale],
          );
          if (localeMatch.rowCount !== 1) throw unavailable();
          const ready = await client.query<{ ready: boolean }>(
            "select $1::timestamptz<=clock_timestamp() as ready",
            [old.unlock_at],
          );
          if (old.state !== "locked" || ready.rows[0]?.ready !== true) {
            return snapshot(client, old);
          }
          await client.query("update v2x_runs set state='superseded' where id=$1", [old.id]);
          runNo = old.run_no + 1;
          bank = old.bank_id;
        } else {
          // Fail closed if publisher has granted two eligible versions for one module.
          const candidates = await client.query<{ id: string }>(
            `select b.id from v2x_banks b join learning_module_versions mv
               on mv.id=b.module_version_id where mv.module_id=$1 and mv.locale=$2
               and v2x_has_access($3,b.id)`,
            [module, locale, actor],
          );
          if (candidates.rowCount !== 1 || !candidates.rows[0]) throw unavailable();
          bank = candidates.rows[0].id;
        }
        const created = await client.query<Run>(
          `insert into v2x_runs(user_id,module_id,bank_id,run_no)
             values($1,$2,$3,$4) returning *`,
          [actor, module, bank, runNo],
        );
        const run = created.rows[0];
        if (!run) throw unavailable();
        return snapshot(client, run);
      });
    },
    async read(actorId: string, runId: string) {
      check();
      return withTransaction(pool, async (client) => {
        const run = await getRun(client, uuid.parse(actorId), uuid.parse(runId));
        return snapshot(client, run);
      });
    },
    async submit(actorId: string, runId: string, raw: unknown) {
      check();
      const parsed = submission.safeParse(raw);
      if (!parsed.success) throw invalid();
      const input = parsed.data;
      const actor = uuid.parse(actorId);
      const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      return withTransaction(pool, async (client) => {
        await lockLearner(client, actor);
        const run = await getRun(client, actor, uuid.parse(runId));
        const prior = await client.query<{ request_hash: string; receipt: unknown }>(
          "select request_hash,receipt from v2x_attempts where run_id=$1 and request_key=$2",
          [run.id, input.requestKey],
        );
        if (prior.rows[0]) {
          if (prior.rows[0].request_hash !== hash) throw conflict();
          return prior.rows[0].receipt;
        }
        if (run.state !== "active") throw conflict();
        const selected = nextSlot(await slots(client, run));
        if (!selected || selected.slot_id !== input.slotId || selected.attempts >= 2) {
          throw conflict();
        }
        const variant = await getVariant(client, run, selected, selected.attempts);
        if (variant.variant_id !== input.variantId) throw conflict();
        const points = evaluateExpansionItem(
          variant.public_payload,
          variant.private_payload,
          input.response,
        );
        const now = await client.query<{ now: Date }>("select clock_timestamp() as now");
        const serverNow = now.rows[0]?.now;
        if (!serverNow) throw new Error("Missing clock");
        const outcome =
          points === null
            ? { state: "pending" as const, attemptsUsed: 1 }
            : objectiveOutcome(
                selected.attempts as 0 | 1,
                points === selected.max_points,
                serverNow,
              );
        const receipt = { slotId: selected.slot_id, points, ...outcome };
        await client.query(
          `insert into v2x_attempts(run_id,bank_id,slot_id,variant_id,attempt_no,
             request_key,request_hash,private_response,points,receipt)
             values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb)`,
          [
            run.id,
            run.bank_id,
            selected.slot_id,
            variant.variant_id,
            selected.attempts + 1,
            input.requestKey,
            hash,
            JSON.stringify(input.response),
            points,
            JSON.stringify(receipt),
          ],
        );
        if (outcome.state === "locked") {
          await client.query("update v2x_runs set state='locked',unlock_at=$2 where id=$1", [
            run.id,
            outcome.unlockAt,
          ]);
        } else {
          await finalize(client, run);
        }
        return receipt;
      });
    },
    async reviewQueue(reviewerId: string) {
      check();
      const reviewer = uuid.parse(reviewerId);
      return withTransaction(pool, async (client) => {
        const found = await client.query(
          `select a.id as "attemptId",e.evaluator_version as "evaluatorVersion"
             ${reviewScope} order by a.created_at,a.id limit 50`,
          [reviewer],
        );
        return found.rows.map((row) => ({
          attemptId: uuid.parse(row.attemptId),
          evaluatorVersion: revision.parse(row.evaluatorVersion),
          reviewMode: "manual_fallback" as const,
        }));
      });
    },
    async reviewDetail(reviewerId: string, attemptId: string) {
      check();
      const reviewer = uuid.parse(reviewerId);
      const id = uuid.parse(attemptId);
      return withTransaction(pool, async (client) => {
        const found = await client.query(
          `select a.id,e.evaluator_version,v.public_payload,e.private_payload,a.private_response
             ${reviewScope} and a.id=$2`,
          [reviewer, id],
        );
        const row = found.rows[0];
        if (!row) throw unavailable();
        const item = ExpansionPublicItemSchema.parse(row.public_payload);
        const input = response.parse(row.private_response);
        const { evaluation } = reviewEvaluation.parse(row.private_payload);
        if (
          item.type !== "written" ||
          input.type !== "written" ||
          item.rubricVersionId !== evaluation.rubricVersionId ||
          new Set(evaluation.criteria.map((entry) => entry.key)).size !== 5
        ) {
          throw unavailable();
        }
        return {
          attemptId: id,
          evaluatorVersion: revision.parse(row.evaluator_version),
          reviewMode: "manual_fallback" as const,
          prompt: item.prompt,
          response: input.value,
          reference: evaluation.reference,
          anchors: Object.fromEntries(
            evaluation.criteria.map(({ key, anchors }) => [key, anchors]),
          ),
        };
      });
    },
    async assignReviewer(
      publisherId: string,
      bankId: string,
      raw: unknown,
      correlationId: string = randomUUID(),
    ) {
      check();
      const publisher = uuid.parse(publisherId);
      const bank = uuid.parse(bankId);
      const input = reviewerAssignment.safeParse(raw);
      if (!input.success) throw invalid();
      const { reviewerId, hours } = input.data;
      if (publisher === reviewerId) throw unavailable();
      return withTransaction(pool, async (client) => {
        const result = await client.query(
          `insert into v2x_reviewer_grants(bank_id,reviewer_id,granted_by,expires_at)
             select b.id,$2,$1,clock_timestamp()+make_interval(hours => $4::int)
             from v2x_banks b join v2x_releases rel on rel.bank_id=b.id
             where b.id=$3 and b.state='frozen' and b.content_digest=rel.content_digest
               and rel.publisher_id=$1 and rel.withdrawn_at is null
               and v2_has_editorial_role($1,'publisher')
               and v2_has_editorial_role($2,'content_reviewer')
             on conflict (bank_id,reviewer_id) do nothing returning expires_at`,
          [publisher, reviewerId, bank, hours],
        );
        const grant = result.rows[0];
        if (!grant) throw unavailable();
        await client.query(
          `insert into privileged_audit_events
             (actor_user_id,actor_role,action,target_type,target_id,result,reason,
              correlation_id,release_sha,metadata)
             values($1,'publisher','expansion.reviewer.assign','expansion_bank',$2,
               'succeeded','Explicit reviewer assignment',$3,$4,$5::jsonb)`,
          [
            publisher,
            bank,
            correlationId,
            releaseSha,
            JSON.stringify({ reviewerId, expiresAt: grant.expires_at.toISOString() }),
          ],
        );
        return { bankId: bank, reviewerId, expiresAt: grant.expires_at.toISOString() };
      });
    },
    async changeReviewerGrant(
      publisherId: string,
      bankId: string,
      reviewerId: string,
      raw: unknown,
      correlationId: string = randomUUID(),
    ) {
      check();
      const publisher = uuid.parse(publisherId);
      const bank = uuid.parse(bankId);
      const reviewer = uuid.parse(reviewerId);
      const input = reviewerLifecycle.safeParse(raw);
      if (!input.success) throw invalid();
      if (publisher === reviewer) throw unavailable();
      return withTransaction(pool, async (client) => {
        const existing = await client.query<{ expires_at: Date; revoked_at: Date | null }>(
          `select g.expires_at,g.revoked_at from v2x_reviewer_grants g
             join v2x_releases rel on rel.bank_id=g.bank_id and rel.publisher_id=g.granted_by
             join v2x_banks b on b.id=g.bank_id
             where g.bank_id=$1 and g.reviewer_id=$2 and g.granted_by=$3
               and b.state='frozen' and b.content_digest=rel.content_digest
               and v2_has_editorial_role($3,'publisher')
               and ($4='revoke' or (rel.withdrawn_at is null
                 and v2_has_editorial_role($2,'content_reviewer')))
             for update of g`,
          [bank, reviewer, publisher, input.data.action],
        );
        const previous = existing.rows[0];
        if (!previous || previous.revoked_at) throw unavailable();
        const updated =
          input.data.action === "renew"
            ? await client.query(
                `update v2x_reviewer_grants set expires_at=clock_timestamp()+make_interval(hours=>$3::int)
                   where bank_id=$1 and reviewer_id=$2 and revoked_at is null
                     and expires_at<clock_timestamp()+make_interval(hours=>$3::int)
                   returning expires_at,revoked_at`,
                [bank, reviewer, input.data.hours],
              )
            : await client.query(
                `update v2x_reviewer_grants set revoked_at=clock_timestamp()
                   where bank_id=$1 and reviewer_id=$2 and revoked_at is null
                   returning expires_at,revoked_at`,
                [bank, reviewer],
              );
        const grant = updated.rows[0];
        if (!grant) throw conflict();
        const receipt = {
          bankId: bank,
          reviewerId: reviewer,
          expiresAt: grant.expires_at.toISOString(),
          revokedAt: grant.revoked_at?.toISOString() ?? null,
        };
        await client.query(
          `insert into privileged_audit_events
             (actor_user_id,actor_role,action,target_type,target_id,result,reason,
              correlation_id,release_sha,metadata)
             values($1,'publisher',$2,'expansion_bank',$3,'succeeded',
               'Explicit reviewer grant lifecycle action',$4,$5,$6::jsonb)`,
          [
            publisher,
            "expansion.reviewer." + input.data.action,
            bank,
            correlationId,
            releaseSha,
            JSON.stringify({ ...receipt, previousExpiresAt: previous.expires_at.toISOString() }),
          ],
        );
        return receipt;
      });
    },
    async settleWritten(
      reviewerId: string,
      attemptId: string,
      raw: unknown,
      expectedRevision?: string,
    ) {
      check();
      const reviewer = uuid.parse(reviewerId);
      const id = uuid.parse(attemptId);
      const criteria = rubric.safeParse(raw);
      if (!criteria.success) throw invalid();
      const points = rubricPoints(criteria.data);
      return withTransaction(pool, async (client) => {
        const found = await client.query<Run & { evaluator_version: string }>(
          `select r.*,e.evaluator_version ${reviewScope} and a.id=$2 for update of r,g`,
          [reviewer, id],
        );
        const run = found.rows[0];
        if (!run) throw unavailable();
        if (expectedRevision !== undefined && run.evaluator_version !== expectedRevision) {
          throw conflict();
        }
        await client.query(
          `insert into v2x_manual_reviews(attempt_id,reviewer_id,criteria,points)
             values($1,$2,$3::integer[],$4)`,
          [
            id,
            reviewer,
            [
              criteria.data.accuracy,
              criteria.data.reasoning,
              criteria.data.completeness,
              criteria.data.practical_relevance,
              criteria.data.clarity,
            ],
            points,
          ],
        );
        // A historical review can never revive a locked or superseded run.
        await finalize(client, run);
        return { attemptId: id, points };
      });
    },
  };
}

/** Explicit staging/test-only route registration. Not wired to the live application. */
export function registerExpansionRoutes(
  app: FastifyInstance,
  options: Readonly<{
    enabled?: boolean;
    config: ApiConfig;
    authService: AuthService;
    service: ReturnType<typeof createExpansionService>;
  }>,
): void {
  if (options.enabled !== true) return;
  if (options.config.APP_ENV !== "staging" && options.config.APP_ENV !== "test") {
    throw new Error("Expansion routes unavailable outside staging/test.");
  }
  app.get("/v1/assessments/expansion/courses/:slug", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const { slug } = parseRouteInput(
      z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) }),
      request.params,
    );
    const { locale } = parseRouteInput(z.object({ locale: z.enum(["en", "ur"]) }), request.query);
    return options.service.course(learner.id, slug, locale);
  });
  app.post("/v1/assessments/expansion/modules/:moduleId/runs", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    if (!request.headers.origin) throw new ExpansionError(403, "Trusted origin required.");
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const { moduleId } = parseRouteInput(z.object({ moduleId: uuid }), request.params);
    const { locale } = parseRouteInput(
      z.object({ locale: z.enum(["en", "ur"]) }).strict(),
      request.body,
    );
    return options.service.start(learner.id, moduleId, locale);
  });
  app.get("/v1/assessments/expansion/runs/:runId", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const { runId } = parseRouteInput(z.object({ runId: uuid }), request.params);
    return options.service.read(learner.id, runId);
  });
  app.post("/v1/assessments/expansion/runs/:runId/submissions", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    if (!request.headers.origin) throw new ExpansionError(403, "Trusted origin required.");
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const { runId } = parseRouteInput(z.object({ runId: uuid }), request.params);
    return options.service.submit(learner.id, runId, request.body);
  });
  app.get("/v1/assessments/expansion/reviews", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const reviewer = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    return options.service.reviewQueue(reviewer.id);
  });
  app.get("/v1/assessments/expansion/reviews/:attemptId", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    const reviewer = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    const { attemptId } = parseRouteInput(z.object({ attemptId: uuid }), request.params);
    return options.service.reviewDetail(reviewer.id, attemptId);
  });
  app.post("/v1/assessments/expansion/banks/:bankId/reviewers", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    if (!request.headers.origin) throw new ExpansionError(403, "Trusted origin required.");
    const publisher = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    const { bankId } = parseRouteInput(z.object({ bankId: uuid }), request.params);
    return options.service.assignReviewer(publisher.id, bankId, request.body, request.id);
  });
  app.patch(
    "/v1/assessments/expansion/banks/:bankId/reviewers/:reviewerId",
    async (request, reply) => {
      reply.header("cache-control", "private, no-store");
      requireTrustedRequestOrigin(request, options.config);
      if (!request.headers.origin) throw new ExpansionError(403, "Trusted origin required.");
      const publisher = await requireAuthenticatedLearner(
        request,
        options.config,
        options.authService,
      );
      const { bankId, reviewerId } = parseRouteInput(
        z.object({ bankId: uuid, reviewerId: uuid }),
        request.params,
      );
      return options.service.changeReviewerGrant(
        publisher.id,
        bankId,
        reviewerId,
        request.body,
        request.id,
      );
    },
  );
  app.post("/v1/assessments/expansion/reviews/:attemptId/settle", async (request, reply) => {
    reply.header("cache-control", "private, no-store");
    requireTrustedRequestOrigin(request, options.config);
    if (!request.headers.origin) throw new ExpansionError(403, "Trusted origin required.");
    const reviewer = await requireAuthenticatedLearner(
      request,
      options.config,
      options.authService,
    );
    const { attemptId } = parseRouteInput(z.object({ attemptId: uuid }), request.params);
    const input = reviewSettlement.safeParse(request.body);
    if (!input.success) throw invalid();
    const result = await options.service.settleWritten(
      reviewer.id,
      attemptId,
      input.data.criteria,
      input.data.evaluatorVersion,
    );
    return {
      attemptId: result.attemptId,
      awardedPoints: result.points,
      maxPoints: 25,
      status: "settled",
    };
  });
}
