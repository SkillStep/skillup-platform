import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const temporary = await mkdtemp(join(tmpdir(), "skillup-v2-migration-"));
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

  const migrationsFolder = join(temporary, "drizzle");
  await cp(original, migrationsFolder, { recursive: true });
  const journalPath = join(migrationsFolder, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  const last = journal.entries.at(-1);
  if (!last || last.idx !== 35) throw new Error("Recheck V2 migration baseline");
  const tag = "0036_v2_assessment_rehearsal";
  journal.entries.push({
    idx: last.idx + 1,
    version: last.version,
    when: last.when + 1,
    tag,
    breakpoints: true,
  });
  const ddl = await readFile(new URL("v2-assessment-persistence-candidate.sql", candidate), "utf8");
  const submission = await readFile(
    new URL("v2-assessment-submission-candidate.sql", candidate),
    "utf8",
  );
  const access = await readFile(new URL("v2-assessment-access-candidate.sql", candidate), "utf8");
  const session = await readFile(new URL("v2-assessment-session-candidate.sql", candidate), "utf8");
  const grading = await readFile(new URL("v2-written-grading-candidate.sql", candidate), "utf8");
  const queue = await readFile(new URL("v2-written-queue-candidate.sql", candidate), "utf8");
  const review = await readFile(new URL("v2-written-review-candidate.sql", candidate), "utf8");
  const reviewRead = await readFile(
    new URL("v2-written-review-read-candidate.sql", candidate),
    "utf8",
  );
  await writeFile(
    join(migrationsFolder, tag + ".sql"),
    [ddl, submission, access, session, grading, queue, review, reviewRead].join(
      "\n--> statement-breakpoint\n",
    ),
  );
  await writeFile(journalPath, JSON.stringify(journal));

  await migrate(client.db, { migrationsFolder });
  await migrate(client.db, { migrationsFolder });
  const afterCount = (await client.pool.query(ledgerSql)).rows[0]?.total;
  if (afterCount !== String(Number(previousCount) + 1)) {
    throw new Error("Candidate migration was not applied exactly once");
  }
  const objects = await client.pool.query(
    `select to_regclass('public.v2_assessment_attempts') is not null as attempts,
      to_regclass('public.v2_assessment_session_scores') is not null as scores,
      to_regprocedure('public.v2_record_submission(uuid,uuid,uuid,uuid,jsonb)')
        is not null as submission`,
  );
  if (Object.values(objects.rows[0] ?? {}).filter((value) => value === true).length !== 3) {
    throw new Error("Missing candidate database objects");
  }
  if (JSON.stringify(baseline) !== JSON.stringify((await client.pool.query(baselineSql)).rows)) {
    throw new Error("Legacy baseline row counts changed");
  }
  console.log("V2 isolated migration rehearsal passed, including repeat application.");
} finally {
  await client.close();
  await rm(temporary, { recursive: true, force: true });
}
