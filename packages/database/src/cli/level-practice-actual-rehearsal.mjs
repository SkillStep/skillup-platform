// PRIVATE CI ONLY: genuine final question bytes, artificial canonical ancestry.
// Never binds a protected staging DB or publishes real platform content.
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import { planDrafts, stableId } from "../../../../tools/level-practice-preflight.mjs";
const fixtureUrl = "postgresql://lp_fixture:fixture_only@127.0.0.1:5432/lp_fixture";
assert.equal(process.env.APP_ENV, "test");
assert.equal(process.env.DATABASE_URL, fixtureUrl);
assert.equal(process.env.QA_DISPOSABLE_FIXTURE, "skillup-actual-bank-rollback-only");
assert.equal(process.env.GITHUB_REPOSITORY, "SkillStep/aifs-private-assessment-bank");
import { loadBank } from "../../../../tools/level-practice-scope.mjs";
const phaseOne = process.env.QA_PHASE_ONE === "1";
const { levels: source, digest } = loadBank(
  resolve(process.env.LEVEL_PRACTICE_PRIVATE_BANK),
  phaseOne,
);
const n = phaseOne ? 138 : 258,
  skillCount = phaseOne ? 6 : 10;
const sha = (x) => createHash("sha256").update(x).digest("hex");
const pool = new pg.Pool({ connectionString: fixtureUrl, max: 1 });
const db = await pool.connect();
const q = (sql, args = []) => db.query(sql, args);
const one = async (sql, args = []) => (await q(sql, args)).rows[0];
const sid = (...parts) => stableId("actual-bank-fixture", ...parts);
const summary =
  "Disposable authoring rehearsal parent. Not a canonical lesson or production content.";
const snapshot = async () =>
  one(`select
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from level_versions v) as levels,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from challenge_versions v) as challenges,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from level_play_sessions v) as sessions,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from challenge_attempts v) as attempts,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from points_ledger v) as ledger,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from skill_certificate_awards v) as awards,
  (select count(*)::int from skills) as skills,
  (select count(*)::int from learning_modules) as modules,
  (select count(*)::int from learning_objectives) as objectives`);
let stage = "identity";
const skillIds = new Map(),
  moduleIds = new Map();
const bindingRows = [],
  fixtureLevels = [];
async function seedParents() {
  for (const [index, l] of source.entries()) {
    let s = skillIds.get(l.skill);
    if (!s) {
      s = {
        id: sid("skill", l.skill),
        version: sid("skillv", l.skill),
        path: sid("path", l.skill),
        pathv: sid("pathv", l.skill),
        slug: phaseOne ? l.skill : "qa-" + l.skill,
      };
      // Preserve any seeded skill and its entire graph under a reserved fixture slug.
      // The new isolated graph exercises the exact web allowlist using real slugs.
      if (phaseOne) await q("update skills set slug='seed-'||slug where slug=$1", [l.skill]);
      skillIds.set(l.skill, s);
      await q("insert into skills(id,slug,status) values($1,$2,'published')", [s.id, s.slug]);
      await q(
        "insert into skill_versions(id,skill_id,version,locale,title,summary,status,reviewed_at,published_at) values($1,$2,1,'en',$3,$4,'published',now(),now())",
        [s.version, s.id, l.skill.replaceAll("-", " "), summary],
      );
      await q("insert into learning_paths(id,skill_id,slug,status) values($1,$2,$3,'published')", [
        s.path,
        s.id,
        "qa-" + l.skill + "-path",
      ]);
      await q(
        "insert into learning_path_versions(id,learning_path_id,version,locale,title,summary,estimated_minutes,status,reviewed_at,published_at) values($1,$2,1,'en',$3,$4,120,'published',now(),now())",
        [s.pathv, s.path, l.skill.replaceAll("-", " "), summary],
      );
    }
    let m = moduleIds.get(l.moduleId);
    if (!m) {
      m = {
        id: sid("module", l.moduleId),
        version: sid("modulev", l.moduleId),
        lesson: sid("lesson", l.moduleId),
        lessonv: sid("lessonv", l.moduleId),
      };
      moduleIds.set(l.moduleId, m);
      await q(
        "insert into learning_modules(id,learning_path_id,slug,sort_order) values($1,$2,$3,$4)",
        [m.id, s.path, "qa-" + l.moduleId, moduleIds.size],
      );
      await q(
        "insert into learning_module_versions(id,module_id,learning_path_version_id,version,locale,title,summary,state,index_policy) values($1,$2,$3,1,'en',$4,$5,'draft','noindex')",
        [m.version, m.id, s.pathv, l.moduleTitle, summary],
      );
      for (const [state, col] of [
        ["in_review", ""],
        ["approved", ",reviewed_at=now()"],
        ["published", ",published_at=now()"],
      ])
        await q(`update learning_module_versions set state=$2${col} where id=$1`, [
          m.version,
          state,
        ]);
      await q(
        "insert into lessons(id,module_id,slug,sort_order) values($1,$2,'qa-actual-lesson',0)",
        [m.lesson, m.id],
      );
      await q(
        "insert into lesson_versions(id,lesson_id,module_version_id,version,locale,title,summary,estimated_minutes,state,index_policy) values($1,$2,$3,1,'en',$4,$5,10,'draft','noindex')",
        [m.lessonv, m.lesson, m.version, l.moduleTitle, summary],
      );
      for (const [state, col] of [
        ["in_review", ""],
        ["approved", ",reviewed_at=now()"],
        ["published", ",published_at=now()"],
      ])
        await q(`update lesson_versions set state=$2${col} where id=$1`, [m.lessonv, state]);
    }
    const lid = sid("level", l.levelId),
      old = sid("old", l.levelId),
      obj = sid("obj", l.levelId),
      oldQ = sid("oldQ", l.levelId),
      oldCv = sid("oldCv", l.levelId);
    const objective = String(
      l.objectiveFocus ?? "Practice the specified level concept and review immediate feedback.",
    ).slice(0, 240);
    await q("insert into levels(id,lesson_id,slug,sort_order) values($1,$2,$3,$4)", [
      lid,
      m.lesson,
      "qa-" + l.levelId,
      index,
    ]);
    await q(
      "insert into level_versions(id,level_id,lesson_version_id,version,locale,title,public_summary,instructions,estimated_minutes,state,index_policy) values($1,$2,$3,1,'en',$4,$5,$5,10,'draft','noindex')",
      [old, lid, m.lessonv, l.levelTitle, summary],
    );
    await q(
      "insert into learning_objectives(id,level_version_id,code,statement) values($1,$2,'QA_FIXTURE',$3)",
      [obj, old, objective],
    );
    for (const [state, col] of [
      ["in_review", ""],
      ["approved", ",reviewed_at=now()"],
      ["published", ",published_at=now()"],
    ])
      await q(`update level_versions set state=$2${col} where id=$1`, [old, state]);
    await q("insert into challenges(id,level_id,slug,sort_order) values($1,$2,'qa-legacy',0)", [
      oldQ,
      lid,
    ]);
    await q(
      "insert into challenge_versions(id,challenge_id,level_version_id,version,locale,type,prompt,explanation,public_payload,points) values($1,$2,$3,1,'en','true_false','An existing fixture question.','Original fixture feedback.','{}',10)",
      [oldCv, oldQ, old],
    );
    await q(
      "insert into challenge_answer_options(challenge_version_id,option_key,label,sort_order) values($1,'true','True',0),($1,'false','False',1)",
      [oldCv],
    );
    await q(
      "insert into challenge_evaluations(challenge_version_id,private_evaluation) values($1,$2)",
      [oldCv, JSON.stringify({ correctOptionKey: "true" })],
    );
    for (const [state, col] of [
      ["in_review", ""],
      ["approved", ",reviewed_at=now()"],
      ["published", ",published_at=now()"],
    ])
      await q(`update challenge_versions set state=$2${col} where id=$1`, [oldCv, state]);
    fixtureLevels.push({
      ...l,
      levelId: lid,
      moduleId: m.id,
      skill: s.slug,
      sourceLevelId: l.levelId,
      sourceSkill: l.skill,
      sourceModuleId: l.moduleId,
    });
    bindingRows.push({
      level_id: lid,
      skill_slug: s.slug,
      module_id: m.id,
      level_title: l.levelTitle,
      locale: "en",
      lesson_version_id: m.lessonv,
      level_version_id: old,
      level_content_version: 1,
      max_version: 1,
      max_challenge_sort_order: 0,
      duplicate_published_versions: 0,
      challenge_count: 1,
      max_points: 10,
      objectives: [{ id: obj, code: "QA_FIXTURE", statement: objective }],
    });
  }
}
async function importDrafts(plan) {
  for (const l of plan.plans) {
    const pinned = await one(
      "select id,version,lesson_version_id from level_versions where id=$1 and state='published' for share",
      [l.oldVersionId],
    );
    assert.equal(pinned.id, l.oldVersionId);
    assert.equal(pinned.version, l.oldVersion);
    assert.equal(pinned.lesson_version_id, l.lessonVersionId);
    const counters = await one(
      "select (select max(version)::int from level_versions where level_id=$1 and locale='en') as version,(select max(sort_order)::int from challenges where level_id=$1) as sort",
      [l.levelId],
    );
    assert.equal(counters.version + 1, l.newVersion);
    assert.equal(counters.sort + 1, l.questions[0].sortOrder);
    assert.deepEqual(
      (
        await q(
          "select id,code,statement from learning_objectives where level_version_id=$1 and assessable order by id",
          [l.oldVersionId],
        )
      ).rows,
      l.pinnedObjectives,
    );
    await q(
      "insert into level_versions(id,level_id,lesson_version_id,version,locale,title,public_summary,instructions,estimated_minutes,state,index_policy) select $1,level_id,lesson_version_id,$2,locale,title,public_summary,instructions,estimated_minutes,'draft','noindex' from level_versions where id=$3",
      [l.draftVersionId, l.newVersion, l.oldVersionId],
    );
    await q(
      "insert into learning_objectives(level_version_id,code,statement,assessable,sort_order) select $1,code,statement,assessable,sort_order from learning_objectives where level_version_id=$2",
      [l.draftVersionId, l.oldVersionId],
    );
    await q(
      "insert into content_source_references(level_version_id,kind,title,locator) values($1,'internal_editorial','Private actual-bank QA rehearsal',$2)",
      [l.draftVersionId, digest],
    );
    for (const item of l.questions) {
      const x = item.question;
      await q("insert into challenges(id,level_id,slug,sort_order) values($1,$2,$3,$4)", [
        item.id,
        l.levelId,
        item.slug,
        item.sortOrder,
      ]);
      await q(
        "insert into challenge_versions(id,challenge_id,level_version_id,version,locale,type,prompt,explanation,public_payload,points,state) values($1,$2,$3,1,'en',$4,$5,$6,$7,$8,'draft')",
        [
          item.versionId,
          item.id,
          l.draftVersionId,
          x.type,
          x.prompt,
          x.explanation,
          JSON.stringify(x.publicPayload),
          x.points,
        ],
      );
      for (const [i, o] of (x.options ?? []).entries())
        await q(
          "insert into challenge_answer_options(challenge_version_id,option_key,label,accessible_label,sort_order) values($1,$2,$3,$4,$5)",
          [item.versionId, o.key, o.label, o.accessibleLabel ?? null, i],
        );
      await q(
        "insert into challenge_evaluations(challenge_version_id,private_evaluation) values($1,$2)",
        [item.versionId, JSON.stringify(x.privateEvaluation)],
      );
    }
  }
  await q("set constraints all immediate");
}
async function publishFixture(plan) {
  const ids = plan.plans.map((l) => l.draftVersionId);
  for (const [state, col] of [
    ["in_review", ""],
    ["approved", ",reviewed_at=now()"],
    ["published", ",published_at=now()"],
  ]) {
    await q(`update level_versions set state=$2${col} where id=any($1::uuid[])`, [ids, state]);
    await q(`update challenge_versions set state=$2${col} where level_version_id=any($1::uuid[])`, [
      ids,
      state,
    ]);
  }
  await q("set constraints all immediate");
  const counts = await one(
    `select count(distinct lv.id)::int levels,count(cv.id)::int questions,count(e.challenge_version_id)::int evaluations,count(distinct cv.type)::int formats
 from level_versions lv join challenge_versions cv on cv.level_version_id=lv.id join challenge_evaluations e on e.challenge_version_id=cv.id where lv.id=any($1::uuid[]) and cv.state='published' and lv.state='published'`,
    [ids],
  );
  assert.deepEqual(counts, { levels: n, questions: n * 10, evaluations: n * 10, formats: 7 });
  // Verify actual protected evaluation and public content round-trip, not merely row counts.
  const rows = (
    await q(
      `select cv.id,cv.challenge_id,cv.type,cv.prompt,cv.explanation,cv.public_payload,cv.points,e.private_evaluation,
 coalesce((select jsonb_agg(jsonb_build_object('key',o.option_key,'label',o.label,'accessibleLabel',o.accessible_label) order by o.sort_order) from challenge_answer_options o where o.challenge_version_id=cv.id),'[]'::jsonb) as options
 from challenge_versions cv join challenge_evaluations e on e.challenge_version_id=cv.id where cv.level_version_id=any($1::uuid[])`,
      [ids],
    )
  ).rows;
  const map = new Map(rows.map((r) => [r.id, r]));
  for (const l of plan.plans)
    for (const item of l.questions) {
      const r = map.get(item.versionId),
        x = item.question;
      assert.ok(r);
      assert.equal(r.challenge_id, item.id);
      assert.equal(r.type, x.type);
      assert.equal(sha(r.prompt), sha(x.prompt));
      assert.equal(sha(r.explanation), sha(x.explanation));
      assert.deepEqual(r.public_payload, x.publicPayload);
      assert.deepEqual(r.private_evaluation, x.privateEvaluation);
      assert.equal(r.points, x.points);
      assert.deepEqual(
        r.options,
        (x.options ?? []).map((o) => ({
          key: o.key,
          label: o.label,
          accessibleLabel: o.accessibleLabel ?? null,
        })),
      );
    }
}
async function createFixtureUser(name) {
  const user = sid("user", name),
    token = sha("disposable-session:" + name + ":" + digest);
  await q("insert into users(id,status) values($1,'active')", [user]);
  await q(
    "insert into learner_profiles(user_id,display_name,onboarding_status) values($1,$2,'completed')",
    [user, "QA " + name],
  );
  const email = "qa-" + name + "@example.invalid";
  await q(
    "insert into user_email_identities(user_id,email_normalized,email_display,verified_at) values($1,$2,$2,now())",
    [user, email],
  );
  // Preserve the real free-mission trigger. Premium is granted only in this guarded temporary DB.
  if (name !== "other") {
    const plan = await one(
      "select v.id from commercial_plan_versions v join commercial_plans p on p.id=v.plan_id where p.code='premium-monthly' and v.status='active'",
    );
    assert.ok(plan?.id);
    const entitlement = await one(
      "insert into entitlements(user_id,plan_version_id,status,starts_at,ends_at) values($1,$2,'active',now()-interval '1 minute',now()+interval '1 day') returning id",
      [user, plan.id],
    );
    await q(
      "insert into entitlement_events(entitlement_id,action,actor_type,reason,next_status) values($1,'activate','system','Disposable local QA only','active')",
      [entitlement.id],
    );
    assert.equal(
      (await one("select skillup_has_active_premium($1,now()) as premium", [user])).premium,
      true,
    );
  }
  const hash = createHmac("sha256", process.env.SESSION_SECRET)
    .update("session:" + token)
    .digest("hex");
  await q(
    "insert into auth_sessions(user_id,token_digest,expires_at,idle_expires_at) values($1,$2,now()+interval '8 hours',now()+interval '8 hours')",
    [user, hash],
  );
  return { user, token };
}
try {
  assert.deepEqual(await one("select current_database() as db,current_user as role"), {
    db: "lp_fixture",
    role: "lp_fixture",
  });
  const original = await snapshot();
  await q("begin");
  await q("set local lock_timeout='3s'");
  await q("set local statement_timeout='60s'");
  stage = "fixture hierarchy";
  await seedParents();
  const parents = await snapshot();
  const plan = planDrafts({ levels: fixtureLevels, bindings: bindingRows, bankSetSha256: digest });
  assert.equal(plan.matched, n);
  assert.equal(plan.questionCount, n * 10);
  stage = "actual bank draft import and rollback";
  await q("savepoint actual_import");
  await importDrafts(plan);
  await publishFixture(plan);
  await q("rollback to savepoint actual_import");
  assert.deepEqual(await snapshot(), parents);
  stage = "actual bank disposable replay";
  await importDrafts(plan);
  await publishFixture(plan);
  const users = {
    api: await createFixtureUser("api"),
    desktop: await createFixtureUser("desktop"),
    mobile: await createFixtureUser("mobile"),
    tablet: await createFixtureUser("tablet"),
    other: await createFixtureUser("other"),
    stress: await createFixtureUser("stress"),
    recovery: await createFixtureUser("recovery"),
  };
  // Test-only requirements for the synthetic skill cohorts. They must never be copied to live DB.
  for (const [skill, s] of skillIds) {
    const ls = fixtureLevels
      .filter((l) => l.sourceSkill === skill)
      .map((l) => plan.plans.find((p) => p.levelId === l.levelId));
    await q(
      `insert into skill_completion_requirement_sets(id,skill_id,skill_version_id,requirement_version,level_version_ids,challenge_version_ids,content_digest,minimum_pass_percent,required_capstone,retries_allowed,status,approved_by,approved_at,approval_reason)
  values($1,$2,$3,1,$4,$5,$6,100,false,true,'active',$7,now(),'Disposable fixture only, not independent content approval')`,
      [
        sid("policy", skill),
        s.id,
        s.version,
        ls.map((x) => x.draftVersionId),
        ls.flatMap((x) => x.questions.map((z) => z.versionId)),
        digest,
        users.other.user,
      ],
    );
  }
  // Commit ONLY into the exact temporary localhost DB so separate real API/browser processes
  // can exercise it; the CI trap destroys its volume even when tests fail.
  await q("commit");
  assert.equal((await snapshot()).skills - original.skills, skillCount);
  assert.equal((await snapshot()).modules - original.modules, 6 * skillCount);
  writeFileSync(
    process.env.QA_FIXTURE_MAP,
    JSON.stringify({
      digest,
      users,
      levels: fixtureLevels.map((l) => ({
        sourceLevelId: l.sourceLevelId,
        levelId: l.levelId,
        skill: l.skill,
        sourceSkill: l.sourceSkill,
        sourceModuleId: l.sourceModuleId,
        versionId: plan.plans.find((x) => x.levelId === l.levelId).draftVersionId,
      })),
    }),
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      status: "PASS",
      actualBankDigest: digest,
      actualQuestions: n * 10,
      levels: n,
      fixtureSkills: skillCount,
      fixtureCourses: 6 * skillCount,
      actualProtectedEvaluations: n * 10,
      formats: 7,
      roundTrip: true,
      rollbackRestoredParents: true,
      disposableCommitOnly: true,
      protectedCanonicalBinding: false,
    }),
  );
} catch (error) {
  console.error(
    "Actual-bank fixture failed",
    stage,
    error?.code ?? error?.name ?? "error",
    error?.constraint ?? "",
  );
  await q("rollback").catch(() => {});
  process.exitCode = 1;
} finally {
  db.release();
  await pool.end();
}
