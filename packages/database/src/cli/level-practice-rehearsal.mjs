// Destructive only to a disposable, hard-coded localhost test database.
// All writes are inside a rollback-only transaction. No live apply entry point.
import assert from "node:assert/strict";
import pg from "pg";
import { planDrafts, stableId } from "../../../../tools/level-practice-preflight.mjs";
const fixtureUrl = "postgresql://lp_fixture:fixture_only@127.0.0.1:5432/lp_fixture";
assert.equal(process.env.APP_ENV, "test");
assert.equal(process.env.DATABASE_URL, fixtureUrl);
const pool = new pg.Pool({ connectionString: fixtureUrl, max: 1 });
const db = await pool.connect();
const query = (sql, params = []) => db.query(sql, params);
const one = async (sql, params = []) => (await query(sql, params)).rows[0];
const digest = "a".repeat(64);
const snapshot = async () =>
  await one(`select
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from level_versions v where state='published') as levels,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from challenge_versions v where state='published') as challenges,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from level_play_sessions v) as sessions,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from challenge_attempts v) as attempts,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from level_session_challenges v) as session_challenges,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from points_ledger v) as points_ledger,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from learner_enrollments v) as enrollments,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from learner_level_progress v) as progress,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from skill_completion_requirement_sets v) as requirements,
  (select md5(coalesce(string_agg(to_jsonb(v)::text,'' order by id),'')) from skill_certificate_awards v) as awards,
  (select count(*)::int from level_versions) as version_count,
  (select count(*)::int from challenge_versions) as challenge_count`);
function fixtureQuestion(levelId, i) {
  const type = [
    "multiple_choice",
    "true_false",
    "multiple_choice",
    "ordering",
    "matching",
    "fill_blank",
    "scenario",
    "short_response",
    "scenario",
    "short_response",
  ][i];
  const id = stableId(levelId, i, "fixture-question");
  const options = Array.from(
    {
      length: ["multiple_choice", "scenario"].includes(type)
        ? 5
        : type === "ordering"
          ? 4
          : type === "true_false"
            ? 2
            : 0,
    },
    (_, j) => ({
      key: "k_" + j,
      label: type === "true_false" ? ["True", "False"][j] : "Synthetic option " + j,
    }),
  );
  const publicPayload = { practicePolicy: "level_practice_v1" };
  const privateEvaluation = { policy: "level_practice_v1", type };
  if (["multiple_choice", "scenario"].includes(type)) privateEvaluation.correctOptionKeys = ["k_0"];
  if (type === "multiple_choice") publicPayload.selectionLimit = 1;
  if (type === "true_false") privateEvaluation.correctOptionKey = "k_0";
  if (type === "ordering") privateEvaluation.correctOrder = options.map((o) => o.key);
  if (type === "matching") {
    publicPayload.left = [
      { key: "l_0", label: "First fixture" },
      { key: "l_1", label: "Second fixture" },
    ];
    publicPayload.right = [
      { key: "r_0", label: "First match" },
      { key: "r_1", label: "Second match" },
    ];
    privateEvaluation.correctPairs = [
      { leftKey: "l_0", rightKey: "r_0" },
      { leftKey: "l_1", rightKey: "r_1" },
    ];
  }
  if (["fill_blank", "short_response"].includes(type)) {
    Object.assign(publicPayload, { placeholder: "Type your response", maxLength: 200 });
    Object.assign(privateEvaluation, {
      acceptedAnswers: ["fixture response"],
      caseSensitive: false,
    });
  }
  if (type === "short_response")
    publicPayload.evaluationNotice = "Write the specific synthetic test answer.";
  return {
    id,
    ordinal: i + 1,
    type,
    points: 10,
    prompt: "Synthetic fixture prompt for format " + type + " " + i,
    explanation: "This is a synthetic test explanation, not curriculum.",
    publicPayload,
    privateEvaluation,
    options,
  };
}
try {
  assert.deepEqual(await one("select current_database() as db,current_user as role"), {
    db: "lp_fixture",
    role: "lp_fixture",
  });
  const original = await snapshot();
  await query("begin isolation level serializable");
  await query("set local lock_timeout='3s'");
  await query("set local statement_timeout='60s'");
  // Anchor to a real existing published seed level and its ancestry.
  const template = await one(`select lv.*, l.lesson_id, m.id as module_id,s.slug as skill_slug
    from level_versions lv join levels l on l.id=lv.level_id
    join lessons le on le.id=l.lesson_id join learning_modules m on m.id=le.module_id
    join learning_paths p on p.id=m.learning_path_id join skills s on s.id=p.skill_id
    where lv.state='published' and lv.locale='en' and exists(select 1 from learning_objectives o where o.level_version_id=lv.id and o.assessable) limit 1`);
  assert.ok(template);
  const seq = (
    await one("select coalesce(max(sort_order),-1)::int as n from levels where lesson_id=$1", [
      template.lesson_id,
    ])
  ).n;
  const levels = [],
    bindings = [];
  // 258 synthetic identities, attached to one real seeded parent; scale test, not real curriculum binding.
  for (let i = 0; i < 258; i++) {
    const levelId = stableId("fixture-level", i),
      oldVersionId = stableId(levelId, "old");
    const title = "Synthetic level " + i;
    await query("insert into levels(id,lesson_id,slug,sort_order) values($1,$2,$3,$4)", [
      levelId,
      template.lesson_id,
      "lp-fixture-" + i,
      seq + i + 1,
    ]);
    await query(
      `insert into level_versions(id,level_id,lesson_version_id,version,locale,title,public_summary,instructions,estimated_minutes,state,index_policy)
      values($1,$2,$3,1,'en',$4,$5,$6,10,'draft','noindex')`,
      [
        oldVersionId,
        levelId,
        template.lesson_version_id,
        title,
        template.public_summary,
        template.instructions,
      ],
    );
    const objId = stableId(levelId, "objective");
    await query(
      "insert into learning_objectives(id,level_version_id,code,statement) values($1,$2,'FIXTURE','Identify a synthetic test response.')",
      [objId, oldVersionId],
    );
    await query("update level_versions set state='in_review' where id=$1", [oldVersionId]);
    await query("update level_versions set state='approved',reviewed_at=now() where id=$1", [
      oldVersionId,
    ]);
    await query("update level_versions set state='published',published_at=now() where id=$1", [
      oldVersionId,
    ]);
    // Existing published assessment in each fixture, retained without mutation.
    const oldQ = stableId(levelId, "old-q"),
      oldCv = stableId(oldQ, "old-version");
    await query(
      "insert into challenges(id,level_id,slug,sort_order) values($1,$2,'old-fixture',0)",
      [oldQ, levelId],
    );
    await query(
      `insert into challenge_versions(id,challenge_id,level_version_id,version,locale,type,prompt,explanation,public_payload,points)
      values($1,$2,$3,1,'en','true_false','A synthetic existing question.','This is existing synthetic feedback.','{}',10)`,
      [oldCv, oldQ, oldVersionId],
    );
    await query(
      "insert into challenge_answer_options(challenge_version_id,option_key,label,sort_order) values($1,'true','True',0),($1,'false','False',1)",
      [oldCv],
    );
    await query(
      "insert into challenge_evaluations(challenge_version_id,private_evaluation) values($1,$2)",
      [oldCv, JSON.stringify({ correctOptionKey: "true" })],
    );
    await query("update challenge_versions set state='in_review' where id=$1", [oldCv]);
    await query("update challenge_versions set state='approved',reviewed_at=now() where id=$1", [
      oldCv,
    ]);
    await query("update challenge_versions set state='published',published_at=now() where id=$1", [
      oldCv,
    ]);
    levels.push({
      levelId,
      levelTitle: title,
      skill: template.skill_slug,
      moduleId: template.module_id,
      challenges: Array.from({ length: 10 }, (_, j) => fixtureQuestion(levelId, j)),
    });
    bindings.push({
      level_id: levelId,
      skill_slug: template.skill_slug,
      module_id: template.module_id,
      level_title: title,
      locale: "en",
      lesson_version_id: template.lesson_version_id,
      level_version_id: oldVersionId,
      level_content_version: 1,
      max_version: 1,
      max_challenge_sort_order: 0,
      duplicate_published_versions: 0,
      challenge_count: 1,
      max_points: 10,
      objectives: [
        { id: objId, code: "FIXTURE", statement: "Identify a synthetic test response." },
      ],
    });
  }
  // Create nonempty historical learner evidence in the disposable database.
  const first = bindings[0],
    userId = stableId("fixture-user"),
    sessionId = stableId("fixture-session");
  await query("insert into users(id,status) values($1,'active')", [userId]);
  await query(
    `insert into level_play_sessions(id,user_id,level_id,level_version_id,state,current_challenge_ordinal,awarded_points,max_points,expires_at)
    values($1,$2,$3,$4,'active',0,0,10,now()+interval '1 hour')`,
    [sessionId, userId, first.level_id, first.level_version_id],
  );
  const oldQ = stableId(first.level_id, "old-q");
  await query(
    `insert into level_session_challenges(session_id,ordinal,challenge_id,challenge_version_id,max_attempts,max_points)
    values($1,0,$2,$3,2,10)`,
    [sessionId, oldQ, stableId(oldQ, "old-version")],
  );
  await query(
    `insert into challenge_attempts(session_id,user_id,challenge_id,challenge_version_id,attempt_number,idempotency_key,request_hash,response_payload,status,awarded_points,max_points,explanation,retry_allowed)
    values($1,$2,$3,$4,1,$5,$6,$7,'correct',10,10,'Existing synthetic attempt feedback.',false)`,
    [
      sessionId,
      userId,
      oldQ,
      stableId(oldQ, "old-version"),
      stableId("fixture-attempt"),
      "b".repeat(64),
      JSON.stringify({ type: "true_false", selectedOptionKey: "true" }),
    ],
  );
  await query(
    `insert into learner_level_progress(user_id,level_id,level_version_id,best_awarded_points,max_points,completion_count,first_completed_at,last_completed_at)
    values($1,$2,$3,10,10,1,now(),now())`,
    [userId, first.level_id, first.level_version_id],
  );
  await query("set constraints all immediate");
  const before = await snapshot();
  const plan = planDrafts({ levels, bindings, bankSetSha256: digest });
  assert.equal(plan.matched, 258);
  assert.equal(plan.questionCount, 2580);
  assert.equal(plan.publicationAllowed, false);
  assert.throws(
    () => planDrafts({ levels, bindings: [...bindings, bindings[0]], bankSetSha256: digest }),
    /duplicate/,
  );
  assert.equal(planDrafts({ levels, bindings: [], bankSetSha256: digest }).missing.length, 258);
  assert.throws(
    () =>
      planDrafts({
        levels,
        bindings: [{ ...bindings[0], level_title: "wrong title" }, ...bindings.slice(1)],
        bankSetSha256: digest,
      }),
    /mismatch/,
  );
  for (const l of plan.plans) {
    const pinned = await one(
      `select id,version,lesson_version_id from level_versions where level_id=$1 and locale='en' and state='published' order by version desc limit 1 for share`,
      [l.levelId],
    );
    assert.equal(pinned.id, l.oldVersionId);
    assert.equal(pinned.version, l.oldVersion);
    assert.equal(pinned.lesson_version_id, l.lessonVersionId);
    const counters = await one(
      `select (select max(version)::int from level_versions where level_id=$1 and locale='en') as version,
      (select max(sort_order)::int from challenges where level_id=$1) as sort`,
      [l.levelId],
    );
    assert.equal(counters.version + 1, l.newVersion);
    assert.equal(counters.sort + 1, l.questions[0].sortOrder);
    const objectives = (
      await query(
        "select id,code,statement from learning_objectives where level_version_id=$1 and assessable order by id",
        [l.oldVersionId],
      )
    ).rows;
    assert.deepEqual(objectives, l.pinnedObjectives);
    await query(
      `insert into level_versions(id,level_id,lesson_version_id,version,locale,title,public_summary,instructions,estimated_minutes,state,index_policy)
      select $1,level_id,lesson_version_id,$2,locale,title,public_summary,instructions,estimated_minutes,'draft','noindex' from level_versions where id=$3`,
      [l.draftVersionId, l.newVersion, l.oldVersionId],
    );
    await query(
      `insert into learning_objectives(level_version_id,code,statement,assessable,sort_order)
      select $1,code,statement,assessable,sort_order from learning_objectives where level_version_id=$2`,
      [l.draftVersionId, l.oldVersionId],
    );
    await query(
      `insert into content_source_references(level_version_id,kind,title,locator)
      values($1,'internal_editorial','Synthetic level practice rehearsal',$2)`,
      [l.draftVersionId, digest],
    );
    for (const item of l.questions) {
      const q = item.question;
      await query("insert into challenges(id,level_id,slug,sort_order) values($1,$2,$3,$4)", [
        item.id,
        l.levelId,
        item.slug,
        item.sortOrder,
      ]);
      await query(
        `insert into challenge_versions(id,challenge_id,level_version_id,version,locale,type,prompt,explanation,public_payload,points,state)
        values($1,$2,$3,1,'en',$4,$5,$6,$7,$8,'draft')`,
        [
          item.versionId,
          item.id,
          l.draftVersionId,
          q.type,
          q.prompt,
          q.explanation,
          JSON.stringify(q.publicPayload),
          q.points,
        ],
      );
      for (const [i, o] of q.options.entries())
        await query(
          "insert into challenge_answer_options(challenge_version_id,option_key,label,sort_order) values($1,$2,$3,$4)",
          [item.versionId, o.key, o.label, i],
        );
      await query(
        "insert into challenge_evaluations(challenge_version_id,private_evaluation) values($1,$2)",
        [item.versionId, JSON.stringify(q.privateEvaluation)],
      );
    }
  }
  await query("set constraints all immediate");
  const draftIds = plan.plans.map((l) => l.draftVersionId);
  const counts = await one(
    `select count(distinct lv.id)::int as levels,count(cv.id)::int as questions,
    count(e.challenge_version_id)::int as evaluations,count(distinct cv.type)::int as formats,
    min(lv.state) as level_state,min(cv.state) as question_state
    from level_versions lv join challenge_versions cv on cv.level_version_id=lv.id
    join challenge_evaluations e on e.challenge_version_id=cv.id where lv.id=any($1::uuid[])`,
    [draftIds],
  );
  assert.deepEqual(counts, {
    levels: 258,
    questions: 2580,
    evaluations: 2580,
    formats: 7,
    level_state: "draft",
    question_state: "draft",
  });
  const after = await snapshot();
  assert.deepEqual(
    { ...after, version_count: before.version_count, challenge_count: before.challenge_count },
    before,
  );
  assert.equal(after.version_count - before.version_count, 258);
  assert.equal(after.challenge_count - before.challenge_count, 2580);
  // Exercise real deferred publication guards for all seven formats on synthetic
  // data only, then roll back this savepoint before the outer rollback.
  await query("savepoint fixture_publication");
  await query("update level_versions set state='in_review' where id=any($1::uuid[])", [draftIds]);
  await query(
    "update challenge_versions set state='in_review' where level_version_id=any($1::uuid[])",
    [draftIds],
  );
  await query(
    "update level_versions set state='approved',reviewed_at=now() where id=any($1::uuid[])",
    [draftIds],
  );
  await query(
    "update challenge_versions set state='approved',reviewed_at=now() where level_version_id=any($1::uuid[])",
    [draftIds],
  );
  await query(
    "update level_versions set state='published',published_at=now() where id=any($1::uuid[])",
    [draftIds],
  );
  await query(
    "update challenge_versions set state='published',published_at=now() where level_version_id=any($1::uuid[])",
    [draftIds],
  );
  await query("set constraints all immediate");
  const published = await one(
    `select count(*)::int as levels from (
    select lv.id from level_versions lv join challenge_versions cv on cv.level_version_id=lv.id
    where lv.id=any($1::uuid[]) and lv.state='published' and cv.state='published'
    group by lv.id having count(*)=10 and count(distinct cv.type)=7 and sum(cv.points)=100
    ) x`,
    [draftIds],
  );
  assert.equal(published.levels, 258);
  const { rehearseCohorts } = await import(
    "../../../../apps/api/src/level-practice-cohort-rehearsal.mjs"
  );
  await rehearseCohorts(db, bindings[0], plan.plans[0], levels[0].skill);
  await query("rollback to savepoint fixture_publication");
  assert.deepEqual(await snapshot(), after);
  await query("rollback");
  assert.deepEqual(await snapshot(), original);
  console.log(
    JSON.stringify({
      result: "PASS",
      syntheticLevels: 258,
      syntheticQuestions: 2580,
      formats: 7,
      protectedEvaluations: 2580,
      plannerNegativeCases: 3,
      oldPublishedAndLearnerHistoryUnchanged: true,
      rollbackRestoredDatabase: true,
      syntheticPublicationConstraintsPass: true,
      actualPublicationPerformed: false,
      actualBankImported: false,
    }),
  );
} finally {
  await query("rollback").catch(() => {});
  db.release();
  await pool.end();
}
