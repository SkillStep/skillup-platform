import { createDatabaseClient } from "../packages/database/src/index.ts";
import { persistV2Drafts, prepareV2DraftImport } from "./v2-private-draft-import.mjs";
import { validateV2PrivatePilot } from "./validate-v2-private-pilot.mjs";

// Verified public staging catalogue IDs, not new V1 modules or guessed version IDs.
const targets = new Map([
  [
    "digital-marketing-foundations",
    {
      id: "94ac9fee-1a34-4c65-8d7c-ac6f869e9631",
      title: "Measurement and Improvement",
      digestEnv: "V2_MARKETING_PRIVATE_SHA256",
    },
  ],
  [
    "interview-workplace-communication",
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
      title: "Use Evidence in Interview Answers",
      digestEnv: "V2_INTERVIEW_PRIVATE_SHA256",
    },
  ],
]);

function required(name) {
  const value = process.env[name];
  if (!value || value.trim() !== value) throw new Error("Missing staging configuration.");
  return value;
}

const mode = process.argv[2];
let db;
let client;
try {
  if (
    process.env.APP_ENV !== "staging" ||
    (mode !== "--dry-run" && mode !== "--apply") ||
    (mode === "--apply" && process.env.V2_STAGING_IMPORT_CONFIRM !== "IMPORT_DRAFTS_ONLY")
  ) {
    throw new Error("Explicit staging authorization required.");
  }
  const release = required("V2_STAGING_EXPECTED_RELEASE_SHA");
  const url = new URL(required("V2_STAGING_DATABASE_URL"));
  const database = required("V2_STAGING_EXPECTED_DATABASE");
  if (
    !/^[0-9a-f]{40}$/.test(release) ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== required("V2_STAGING_EXPECTED_DB_HOST") ||
    decodeURIComponent(url.pathname.slice(1)) !== database
  ) {
    throw new Error("Staging target mismatch.");
  }
  // Operator must independently verify staging DB identity and recoverable backup.
  const health = await fetch("https://skillupshop.com/api/health", {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!health.ok || (await health.json()).releaseSha !== release) {
    throw new Error("Staging release mismatch.");
  }
  const root = required("AIFS_V2_PRIVATE_PILOT_ROOT");
  const summary = validateV2PrivatePilot(root);
  db = createDatabaseClient({
    connectionString: url.toString(),
    applicationName: "v2-staging-pilot-import",
    maxConnections: 1,
  });
  client = await db.pool.connect();
  const identity = await client.query("select current_database() as name");
  if (identity.rows[0]?.name !== database) throw new Error("Database mismatch.");
  await client.query("begin isolation level serializable");
  await client.query("set local statement_timeout = '30s'");
  await client.query("set local lock_timeout = '3s'");
  const mappings = [];
  for (const entry of summary.modules) {
    const target = targets.get(entry.course);
    if (!target || entry.privateFileSha256 !== required(target.digestEnv)) {
      throw new Error("Draft digest mismatch.");
    }
    const resolved = await client.query(
      `select mv.id, mv.title,
        (select coalesce(max(a.version),0)+1 from v2_module_assessment_versions a
          where a.module_version_id = mv.id) as next_version,
        exists (select 1 from v2_module_assessment_versions a
          where a.module_version_id = mv.id and a.content_digest = $3) as already_imported
       from skills s
       join learning_paths p on p.skill_id = s.id and p.status = 'published'
       join lateral (
         select id from learning_path_versions
         where learning_path_id = p.id and locale = 'en' and status = 'published'
           and reviewed_at is not null and published_at <= now()
         order by version desc limit 1
       ) pv on true
       join learning_modules m on m.learning_path_id = p.id and m.id = $1
       join lateral (
         select id, title from learning_module_versions
         where module_id = m.id and learning_path_version_id = pv.id and locale = 'en'
           and state = 'published' and reviewed_at is not null and published_at <= now()
         order by version desc limit 1
       ) mv on true
       where s.slug = $2 and s.status = 'published'
         and exists (select 1 from skill_versions sv where sv.skill_id = s.id
           and sv.locale = 'en' and sv.status = 'published'
           and sv.reviewed_at is not null and sv.published_at <= now())`,
      [target.id, entry.course, entry.privateFileSha256],
    );
    const row = resolved.rows[0];
    if (
      resolved.rows.length !== 1 ||
      row.title !== target.title ||
      row.already_imported ||
      !Number.isSafeInteger(row.next_version)
    ) {
      throw new Error("Canonical mapping changed or candidate already imported.");
    }
    mappings.push({
      courseSlug: entry.course,
      moduleSlug: entry.module,
      privateFileSha256: entry.privateFileSha256,
      moduleVersionId: row.id,
      version: row.next_version,
    });
  }
  const plan = prepareV2DraftImport(root, mappings);
  const canonicalTargets = new Map([...targets].map(([course, target]) => [course, target.id]));
  await persistV2Drafts(client, plan, canonicalTargets);
  for (const draft of plan) {
    const frozen = await client.query(
      `update v2_module_assessment_versions set state = 'frozen'
       where id = $1 and state = 'draft' and content_digest = $2`,
      [draft.assessmentId, draft.contentDigest],
    );
    if (frozen.rowCount !== 1) throw new Error("Freeze failed.");
  }
  const ids = plan.map((draft) => draft.assessmentId);
  const verification = await client.query(
    `select count(*)::int as frozen,
      (select count(*)::int from v2_assessment_pilot_releases
        where assessment_version_id = any($1::uuid[])) as releases,
      (select count(*)::int from v2_assessment_editorial_approvals
        where assessment_version_id = any($1::uuid[])) as approvals,
      (select count(*)::int from v2_assessment_pilot_grants
        where assessment_version_id = any($1::uuid[])) as grants
     from v2_module_assessment_versions where id = any($1::uuid[]) and state = 'frozen'`,
    [ids],
  );
  const counts = verification.rows[0];
  if (counts?.frozen !== 2 || counts.releases || counts.approvals || counts.grants) {
    throw new Error("Unexpected activation state.");
  }
  await client.query(mode === "--apply" ? "commit" : "rollback");
  console.log(
    JSON.stringify({
      mode,
      frozenCandidates: 2,
      items: 24,
      publicationAllowed: false,
      committed: mode === "--apply",
      mappings: plan.map((draft) => ({
        courseSlug: draft.courseSlug,
        canonicalModuleId: canonicalTargets.get(draft.courseSlug),
        moduleVersionId: draft.moduleVersionId,
        assessmentVersionId: draft.assessmentId,
        version: draft.version,
        contentDigest: draft.contentDigest,
      })),
    }),
  );
} catch {
  if (client) await client.query("rollback").catch(() => undefined);
  console.error(
    "V2 staging import blocked. Verify target, digests, permissions and release privately.",
  );
  process.exitCode = 1;
} finally {
  client?.release();
  if (db) await db.close();
}
