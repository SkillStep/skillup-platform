import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { createExpansionCurriculumDrafts } from "../../../tools/v2-expansion-curriculum-drafts.mjs";

const url = new URL(process.env.DATABASE_URL ?? "");
if (
  process.env.APP_ENV !== "test" ||
  process.env.CI !== "true" ||
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/skillup_v2_ci"
) {
  throw new Error("Isolated CI clone required for curriculum rehearsal.");
}

const sourcePath = fileURLToPath(
  new URL(
    "../../../docs/product/course-expansion/V2_CURRICULUM_DRAFT_MANIFEST.json",
    import.meta.url,
  ),
);
const manifest = JSON.parse(readFileSync(sourcePath, "utf8"));
const root = mkdtempSync(join(tmpdir(), "skillup-curriculum-ci-"));
const manifestPath = join(root, "curriculum.json");
const pool = new Pool({ connectionString: url.toString(), max: 1 });
const client = await pool.connect();
const countsSql = `select
  (select count(*)::int from learning_modules) as modules,
  (select count(*)::int from learning_module_versions where state='published') as published_modules,
  (select count(*)::int from lessons) as lessons,
  (select count(*)::int from levels) as levels,
  (select count(*)::int from learning_objectives) as objectives,
  (select count(*)::int from challenge_attempts) as attempts,
  (select count(*)::int from learner_level_progress) as progress,
  (select count(*)::int from points_ledger) as points,
  (select count(*)::int from skill_certificate_awards) as awards,
  (select count(*)::int from v2x_releases) as releases`;

try {
  const pins = [];
  let syntheticCourses = 0;
  for (const course of manifest.courses) {
    const result = await client.query(
      `select p.id as path_id,pv.id as version_id
       from skills sk join learning_paths p on p.skill_id=sk.id
       join learning_path_versions pv on pv.learning_path_id=p.id
       where sk.slug=$1 and p.slug=$2 and sk.status='published' and p.status='published'
       and pv.locale='en' and pv.status='published' and pv.reviewed_at is not null
       and pv.published_at<=now()`,
      [course.courseSlug, course.pathSlug],
    );
    // The CI seed contains five courses, not the ten-course deployment catalogue.
    // For absent courses only, create disposable fixture identities. Never reuse
    // these IDs or the rewritten manifest outside this CI clone.
    if (result.rowCount === 0) {
      course.courseSlug = `ci-expansion-${course.courseSlug}`;
      course.pathSlug = `ci-expansion-${course.pathSlug}`;
      const skill = await client.query(
        "insert into skills(slug,status) values($1,'published') returning id",
        [course.courseSlug],
      );
      const fixturePath = await client.query(
        "insert into learning_paths(skill_id,slug,status) values($1,$2,'published') returning id",
        [skill.rows[0].id, course.pathSlug],
      );
      const pathId = fixturePath.rows[0].id;
      const version = await client.query(
        `insert into learning_path_versions(learning_path_id,version,locale,title,summary,
         estimated_minutes,status,reviewed_at,published_at)
         values($1,1,'en','Synthetic CI path','Synthetic CI fixture for curriculum expansion only.',
         30,'published',now(),now()) returning id`,
        [pathId],
      );
      const pathVersionId = version.rows[0].id;
      const moduleIds = [];
      for (let i = 0; i < course.expectedExistingModuleIds.length; i++) {
        const module = await client.query(
          "insert into learning_modules(learning_path_id,slug,sort_order) values($1,$2,$3) returning id",
          [pathId, `fixture-module-${i}`, i],
        );
        const id = module.rows[0].id;
        await client.query(
          `insert into learning_module_versions(module_id,learning_path_version_id,version,locale,
           title,summary,state,index_policy,reviewed_at,published_at)
           values($1,$2,1,'en',$3,'Synthetic baseline module used only for isolated CI.',
           'published','noindex',now(),now())`,
          [id, pathVersionId, `Fixture module ${i}`],
        );
        moduleIds.push(id);
      }
      course.expectedExistingModuleIds = moduleIds;
      pins.push({ courseSlug: course.courseSlug, pathId, pathVersionId });
      syntheticCourses++;
      continue;
    }
    assert.equal(result.rowCount, 1, `Expected one published path for ${course.courseSlug}`);
    const row = result.rows[0];
    const current = await client.query(
      `select distinct m.id from learning_modules m
       join learning_module_versions mv on mv.module_id=m.id
       where m.learning_path_id=$1 and mv.learning_path_version_id=$2
       and mv.locale='en' and mv.state='published' and mv.reviewed_at is not null
       and mv.published_at<=now() order by m.id`,
      [row.path_id, row.version_id],
    );
    assert.deepEqual(
      current.rows.map((item) => item.id).sort(),
      [...course.expectedExistingModuleIds].sort(),
      `Catalogue mismatch for ${course.courseSlug}; do not fabricate mappings`,
    );
    pins.push({
      courseSlug: course.courseSlug,
      pathId: row.path_id,
      pathVersionId: row.version_id,
    });
  }
  assert.equal(pins.length, 10);
  assert.equal(syntheticCourses, 5, "Update this fixture if the CI catalogue changes.");
  const bytes = Buffer.from(JSON.stringify(manifest));
  writeFileSync(manifestPath, bytes, { mode: 0o600 });
  const settings = {
    environment: "test",
    expectedDatabase: "skillup_v2_ci",
    manifestSha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const baseline = (await client.query(countsSql)).rows[0];
  const dry = await createExpansionCurriculumDrafts(client, manifestPath, pins, {
    ...settings,
    mode: "dry-run",
  });
  assert.equal(dry.committed, false);
  assert.equal(dry.moduleCount, 23);
  assert.equal(dry.objectiveCount, 69);
  assert.deepEqual(dry.mappings, []);
  assert.deepEqual((await client.query(countsSql)).rows[0], baseline);
  await assert.rejects(
    createExpansionCurriculumDrafts(client, manifestPath, pins, {
      ...settings,
      mode: "apply",
      confirm: "WRONG_CONFIRMATION",
    }),
  );
  const applied = await createExpansionCurriculumDrafts(client, manifestPath, pins, {
    ...settings,
    mode: "apply",
    confirm: "CREATE_EXPANSION_CURRICULUM_DRAFTS_ONLY",
  });
  assert.equal(applied.committed, true);
  assert.equal(applied.published, false);
  assert.equal(applied.mappings.length, 23);
  const after = (await client.query(countsSql)).rows[0];
  assert.deepEqual(after, {
    ...baseline,
    modules: baseline.modules + 23,
    lessons: baseline.lessons + 69,
    levels: baseline.levels + 69,
    objectives: baseline.objectives + 69,
  });
  const versions = await client.query(
    `select count(*)::int as n from learning_module_versions
     where id=any($1::uuid[]) and state='draft' and index_policy='noindex'
     and published_at is null`,
    [applied.mappings.map((mapping) => mapping.moduleVersionId)],
  );
  assert.equal(versions.rows[0].n, 23);
  await assert.rejects(
    createExpansionCurriculumDrafts(client, manifestPath, pins, {
      ...settings,
      mode: "apply",
      confirm: "CREATE_EXPANSION_CURRICULUM_DRAFTS_ONLY",
    }),
  );
  assert.deepEqual((await client.query(countsSql)).rows[0], after);
  console.log("23-module / 69-objective draft creation, rollback and duplicate refusal passed.");
} finally {
  client.release();
  await pool.end();
  rmSync(root, { recursive: true, force: true });
}
