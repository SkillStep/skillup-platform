import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Metadata-only draft creator. Never changes existing curriculum or publishes new content.
// Caller must supply the verified DB connection and approved exact path-version pins.
const reject = () => {
  throw new Error("Curriculum draft creation rejected; inspect restricted diagnostics.");
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const slug = (title) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export async function createExpansionCurriculumDrafts(client, manifestPath, pins, options) {
  if (
    !options ||
    !["test", "staging"].includes(options.environment) ||
    process.env.APP_ENV !== options.environment ||
    !["dry-run", "apply"].includes(options.mode) ||
    (options.mode === "apply" && options.confirm !== "CREATE_EXPANSION_CURRICULUM_DRAFTS_ONLY") ||
    typeof options.expectedDatabase !== "string" ||
    !options.expectedDatabase ||
    !Array.isArray(pins)
  ) {
    reject();
  }
  const bytes = readFileSync(manifestPath);
  if (bytes.length > 1024 * 1024 || digest(bytes) !== options.manifestSha256) reject();
  const plan = JSON.parse(bytes.toString("utf8"));
  if (
    plan.schemaVersion !== 1 ||
    plan.status !== "unapproved_unpublished_outline" ||
    !Array.isArray(plan.courses) ||
    plan.courses.length !== 10 ||
    pins.length !== 10 ||
    plan.courses.reduce((n, c) => n + c.additions.length, 0) !== 23
  ) {
    reject();
  }
  const seen = new Set();
  const results = [];
  try {
    await client.query("begin isolation level serializable");
    await client.query("set local lock_timeout='5s'");
    await client.query("set local statement_timeout='60s'");
    const identity = await client.query("select current_database() as name");
    if (identity.rows[0]?.name !== options.expectedDatabase) reject();
    for (const course of plan.courses) {
      const matching = pins.filter((p) => p.courseSlug === course.courseSlug);
      const pin = matching[0];
      if (
        matching.length !== 1 ||
        !pin ||
        seen.has(course.courseSlug) ||
        course.expectedExistingModuleIds.length + course.additions.length !== 6
      ) {
        reject();
      }
      seen.add(course.courseSlug);
      const selected = await client.query(
        `select p.id,pv.id as version_id from learning_paths p
         join skills sk on sk.id=p.skill_id
         join learning_path_versions pv on pv.learning_path_id=p.id
         where sk.slug=$1 and p.slug=$2 and p.id=$3 and pv.id=$4
           and sk.status='published' and p.status='published'
           and pv.locale='en' and pv.status='published' and pv.reviewed_at is not null
           and pv.published_at<=clock_timestamp() for update of p`,
        [course.courseSlug, course.pathSlug, pin.pathId, pin.pathVersionId],
      );
      if (selected.rowCount !== 1) reject();
      const current = await client.query(
        `select distinct m.id from learning_modules m
         join learning_module_versions mv on mv.module_id=m.id
         where m.learning_path_id=$1 and mv.learning_path_version_id=$2
           and mv.locale='en' and mv.state='published' and mv.reviewed_at is not null
           and mv.published_at<=clock_timestamp() order by m.id`,
        [pin.pathId, pin.pathVersionId],
      );
      const expected = [...course.expectedExistingModuleIds].sort();
      if (JSON.stringify(current.rows.map((x) => x.id).sort()) !== JSON.stringify(expected)) {
        reject();
      }
      const order = await client.query(
        "select coalesce(max(sort_order),-1)+1 as next from learning_modules where learning_path_id=$1",
        [pin.pathId],
      );
      let next = order.rows[0].next;
      for (const addition of course.additions) {
        if (
          typeof addition.key !== "string" ||
          !/^expansion-module-[0-9]{2}$/.test(addition.key) ||
          typeof addition.title !== "string" ||
          !Array.isArray(addition.lessons) ||
          addition.lessons.length !== 3
        ) {
          reject();
        }
        const module = await client.query(
          "insert into learning_modules(learning_path_id,slug,sort_order) values($1,$2,$3) returning id",
          [pin.pathId, "v2-" + slug(addition.title), next++],
        );
        const moduleId = module.rows[0].id;
        const version = await client.query(
          `insert into learning_module_versions(module_id,learning_path_version_id,version,locale,
             title,summary,state,index_policy) values($1,$2,1,'en',$3,$4,'draft','noindex') returning id`,
          [
            moduleId,
            pin.pathVersionId,
            addition.title,
            "Provisional curriculum outline for " +
              addition.title +
              ". Editorial development required.",
          ],
        );
        const moduleVersionId = version.rows[0].id;
        const objectiveIds = [];
        for (const [i, lesson] of addition.lessons.entries()) {
          const l = await client.query(
            "insert into lessons(module_id,slug,sort_order) values($1,$2,$3) returning id",
            [moduleId, slug(lesson.title), i],
          );
          const lv = await client.query(
            `insert into lesson_versions(lesson_id,module_version_id,version,locale,title,summary,
              estimated_minutes,state,index_policy) values($1,$2,1,'en',$3,$4,6,'draft','noindex')
              returning id`,
            [
              l.rows[0].id,
              moduleVersionId,
              lesson.title,
              "Draft learning objective: " + lesson.objective,
            ],
          );
          const level = await client.query(
            "insert into levels(lesson_id,slug,sort_order) values($1,'practice',0) returning id",
            [l.rows[0].id],
          );
          const levelVersion = await client.query(
            `insert into level_versions(level_id,lesson_version_id,version,locale,title,public_summary,
              instructions,estimated_minutes,state,index_policy)
              values($1,$2,1,'en',$3,$4,$5,6,'draft','noindex') returning id`,
            [
              level.rows[0].id,
              lv.rows[0].id,
              lesson.title,
              "Draft learning objective: " + lesson.objective,
              "Unpublished outline; author and review learning materials before publication.",
            ],
          );
          const objective = await client.query(
            `insert into learning_objectives(level_version_id,code,statement,assessable,sort_order)
              values($1,$2,$3,true,0) returning id`,
            [levelVersion.rows[0].id, "V2_OBJECTIVE_" + (i + 1), lesson.objective],
          );
          objectiveIds.push(objective.rows[0].id);
        }
        results.push({
          courseSlug: course.courseSlug,
          key: addition.key,
          moduleId,
          moduleVersionId,
          objectiveIds,
        });
      }
    }
    if (results.length !== 23) reject();
    await client.query(options.mode === "apply" ? "commit" : "rollback");
    return {
      committed: options.mode === "apply",
      published: false,
      // Rollback IDs are deliberately never handed to the content importer.
      mappings: options.mode === "apply" ? results : [],
      moduleCount: results.length,
      objectiveCount: results.reduce((n, m) => n + m.objectiveIds.length, 0),
    };
  } catch {
    await client.query("rollback").catch(() => undefined);
    reject();
  }
}
