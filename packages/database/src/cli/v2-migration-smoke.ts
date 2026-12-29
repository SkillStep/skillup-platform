import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { migrate } from "drizzle-orm/node-postgres/migrator";

import { createDatabaseClient } from "../index.js";

const rawUrl = process.env["DATABASE_URL"];
const url = rawUrl ? new URL(rawUrl) : null;
if (
  process.env["APP_ENV"] !== "test" ||
  process.env["CI"] !== "true" ||
  !url ||
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/skillup_v2_ci"
) {
  throw new Error("V2 migration rehearsal requires the isolated CI database.");
}

const original = fileURLToPath(new URL("../../drizzle", import.meta.url));
const candidate = new URL("../../../../tools/sql/", import.meta.url);
const client = createDatabaseClient({
  connectionString: url.toString(),
  applicationName: "skillup-v2-migration-smoke",
  maxConnections: 1,
});

const baselineSql = `select
  (select count(*)::text from users) as users,
  (select count(*)::text from challenge_attempts) as attempts,
  (select count(*)::text from learner_level_progress) as progress,
  (select count(*)::text from points_ledger) as points,
  (select count(*)::text from skill_certificate_awards) as certificates`;
const ledgerSql = "select count(*)::text as total from drizzle.__drizzle_migrations";

try {
  const baseline = (await client.pool.query(baselineSql)).rows;
  const previousCount = (await client.pool.query(ledgerSql)).rows[0]?.total;
  if (typeof previousCount !== "string") throw new Error("Missing migration baseline");

  const migrationsFolder = original;
  const journal = JSON.parse(
    await readFile(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8"),
  );
  if (
    journal.entries.at(-1)?.tag !== "0042_stable_level_xp" ||
    journal.entries.at(-2)?.tag !== "0041_v2_lesson_material_length" ||
    !journal.entries.some((entry: { tag: string }) => entry.tag === "0040_v2_expansion") ||
    !journal.entries.some((entry: { tag: string }) => entry.tag === "0039_v2_assessment_pilot")
  ) {
    throw new Error("V2 migration is not registered");
  }
  const candidateFiles = [
    "v2-assessment-persistence-candidate.sql",
    "v2-assessment-submission-candidate.sql",
    "v2-assessment-access-candidate.sql",
    "v2-assessment-session-candidate.sql",
    "v2-written-grading-candidate.sql",
    "v2-written-queue-candidate.sql",
    "v2-written-review-candidate.sql",
    "v2-written-review-read-candidate.sql",
  ];
  const reviewedSql = (
    await Promise.all(candidateFiles.map((name) => readFile(new URL(name, candidate), "utf8")))
  ).join("\n--> statement-breakpoint\n");
  const registeredSql = await readFile(
    new URL("../../drizzle/0039_v2_assessment_pilot.sql", import.meta.url),
    "utf8",
  );
  if (reviewedSql !== registeredSql)
    throw new Error("Registered migration differs from reviewed SQL");
  const expansionCandidate = await readFile(
    new URL("v2-expansion-persistence-candidate.sql", candidate),
    "utf8",
  );
  const expansionRegistered = await readFile(
    new URL("../../drizzle/0040_v2_expansion.sql", import.meta.url),
    "utf8",
  );
  if (expansionCandidate !== expansionRegistered) {
    throw new Error("Registered expansion differs from reviewed candidate");
  }
  // The clone already contains the migrated, seeded legacy baseline and the additive schema.
  await migrate(client.db, { migrationsFolder });
  await migrate(client.db, { migrationsFolder });
  const afterCount = (await client.pool.query(ledgerSql)).rows[0]?.total;
  if (afterCount !== previousCount) {
    throw new Error("Registered migration was not repeatable");
  }
  const lengthConstraint = await client.pool.query<{ definition: string }>(
    `select pg_get_constraintdef(oid) as definition from pg_constraint
      where conname='level_versions_instructions_length' and conrelid='level_versions'::regclass`,
  );
  if (
    lengthConstraint.rows.length !== 1 ||
    !lengthConstraint.rows[0]?.definition.includes("4000")
  ) {
    throw new Error("Lesson material length migration is missing");
  }
  const relations = [
    "v2_module_assessment_versions",
    "v2_assessment_items",
    "v2_assessment_item_evaluators",
    "v2_assessment_sessions",
    "v2_assessment_attempts",
    "v2_assessment_settlements",
    "v2_assessment_session_scores",
    "v2_assessment_pilot_releases",
    "v2_assessment_pilot_grants",
    "v2_assessment_editorial_approvals",
    "v2_written_grade_candidates",
    "v2_written_grade_jobs",
    "v2_written_reviewer_grants",
    "v2_written_human_reviews",
    "v2x_banks",
    "v2x_runs",
    "v2x_attempts",
    "v2x_manual_reviews",
  ];
  const procedures = [
    "v2_record_submission(uuid,uuid,uuid,uuid,jsonb)",
    "v2_has_pilot_access(uuid,uuid)",
    "v2_has_editorial_role(uuid,text)",
    "v2_record_editorial_approval(uuid,text,uuid,text,text)",
    "v2_start_or_resume_pilot(uuid,uuid,text)",
    "v2_read_pilot_session(uuid,uuid)",
    "v2_enqueue_written_job(uuid,text)",
    "v2_worker_claim(integer)",
    "v2_worker_complete(uuid,uuid,integer[])",
    "v2_worker_fail(uuid,uuid,boolean)",
    "v2_reviewer_pending_jobs(uuid)",
    "v2_read_written_review(uuid,uuid)",
    "v2_settle_written_review(uuid,uuid,text,integer[])",
    "v2_pilot_operational_snapshot()",
  ];
  const objects = await client.pool.query<{ present: boolean }>(
    `select to_regclass('public.' || name) is not null as present from unnest($1::text[]) name
      union all
      select to_regprocedure('public.' || name) is not null from unnest($2::text[]) name`,
    [relations, procedures],
  );
  if (
    objects.rows.length !== relations.length + procedures.length ||
    objects.rows.some((row) => row.present !== true)
  ) {
    throw new Error("Missing candidate database objects");
  }
  const empty = await client.pool.query(
    `select
      (select count(*)::int from v2_assessment_pilot_releases) as releases,
      (select count(*)::int from v2_assessment_pilot_grants) as learner_grants,
      (select count(*)::int from v2_written_reviewer_grants) as reviewer_grants,
      (select count(*)::int from v2_assessment_editorial_approvals) as approvals,
      (select count(*)::int from v2x_releases) as expansion_releases,
      (select count(*)::int from v2x_grants) as expansion_grants,
      (select count(*)::int from v2x_runs) as expansion_runs`,
  );
  if (Object.values(empty.rows[0] ?? {}).some((value) => value !== 0)) {
    throw new Error("Migration must never activate a pilot");
  }
  if (JSON.stringify(baseline) !== JSON.stringify((await client.pool.query(baselineSql)).rows)) {
    throw new Error("Legacy baseline row counts changed");
  }
  console.log("V2 isolated migration rehearsal passed, including repeat application.");
} finally {
  await client.close();
}
