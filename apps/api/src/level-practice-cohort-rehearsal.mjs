// Called only within the dedicated fixture transaction. Never accepts a DB URL.
import assert from "node:assert/strict";
import { stableId } from "../../../tools/level-practice-preflight.mjs";
import { completionPolicy, cohortLevelVersion } from "./certificate-cohort.ts";
import { createCertificateService } from "./certificates.ts";
import { createGameplayService } from "./gameplay.ts";

export async function rehearseCohorts(db, first, draft, skillSlug) {
  assert.deepEqual(
    (await db.query("select current_database() as db,current_user as role")).rows[0],
    { db: "lp_fixture", role: "lp_fixture" },
  );
  assert.equal(process.env.APP_ENV, "test");
  const query = (sql, args = []) => db.query(sql, args);
  const one = async (sql, args = []) => (await query(sql, args)).rows[0];
  // The enclosing disposable transaction is preserved. Exercise real service SQL
  // using savepoints for nested transaction boundaries, never commit fixture data.
  const client = {
    query: async (sql, args) => {
      const txn = sql.trim().toLowerCase();
      if (txn === "begin") return query("savepoint cohort_api_call");
      if (txn === "commit") return query("release savepoint cohort_api_call");
      if (txn === "rollback") return query("rollback to savepoint cohort_api_call");
      return query(sql, args);
    },
    release() {},
  };
  const pool = { query, connect: async () => client };
  const skill = await one(
    `select s.id,sv.id as version from skills s join skill_versions sv on sv.skill_id=s.id
    where s.slug=$1 and sv.status='published' and sv.reviewed_at is not null and sv.published_at is not null
    order by sv.version desc limit 1`,
    [skillSlug],
  );
  assert.ok(skill);
  const oldUser = stableId("fixture-user"),
    newUser = stableId("cohort-new-user"),
    lateUser = stableId("cohort-late-user");
  const oldSession = stableId("fixture-session"),
    oldQVersion = stableId(stableId(first.level_id, "old-q"), "old-version");
  for (const id of [newUser, lateUser])
    await query("insert into users(id,status) values($1,'active')", [id]);
  const next = (
    await one(
      "select coalesce(max(requirement_version),0)::int+1 as v from skill_completion_requirement_sets where skill_id=$1",
      [skill.id],
    )
  ).v;
  // Existing preflight seed policies are temporary and all updates are rolled back.
  await query(
    "update skill_completion_requirement_sets set status='retired' where skill_id=$1 and status='active'",
    [skill.id],
  );
  const oldPolicy = stableId("cohort-old-policy"),
    newPolicy = stableId("cohort-new-policy");
  const add = async (id, v, level, challenges, offset) => {
    await query(
      `insert into skill_completion_requirement_sets(id,skill_id,skill_version_id,requirement_version,level_version_ids,
      challenge_version_ids,content_digest,minimum_pass_percent,required_capstone,retries_allowed,status,approved_by,approved_at,approval_reason)
      values($1,$2,$3,$4,$5,$6,$7,100,false,true,'active',$8,now()+($9::int*interval '1 second'),'Synthetic approval fixture only')`,
      [id, skill.id, skill.version, v, [level], challenges, "c".repeat(64), oldUser, offset],
    );
  };
  await add(oldPolicy, next, first.level_version_id, [oldQVersion], -3600);
  await query("update skill_completion_requirement_sets set status='retired' where id=$1", [
    oldPolicy,
  ]);
  await add(
    newPolicy,
    next + 1,
    draft.draftVersionId,
    draft.questions.map((q) => q.versionId),
    1,
  );
  // Old session started before the successor cutover. Complete and credit old evidence.
  await query(
    "update level_play_sessions set state='completed',current_challenge_ordinal=1,awarded_points=10,completed_at=now() where id=$1",
    [oldSession],
  );
  assert.equal((await completionPolicy(db, oldUser, skillSlug)).id, oldPolicy);
  assert.equal((await completionPolicy(db, newUser, skillSlug)).id, newPolicy);
  assert.equal((await cohortLevelVersion(db, oldUser, first.level_id)).id, first.level_version_id);
  assert.equal((await cohortLevelVersion(db, newUser, first.level_id)).id, draft.draftVersionId);
  // A late-created legacy session cannot purchase grandfathered eligibility.
  const lateSession = stableId("cohort-late-session");
  await query(
    `insert into level_play_sessions(id,user_id,level_id,level_version_id,state,current_challenge_ordinal,awarded_points,max_points,started_at,expires_at)
    values($1,$2,$3,$4,'active',0,0,10,now()+interval '2 seconds',now()+interval '1 hour')`,
    [lateSession, lateUser, first.level_id, first.level_version_id],
  );
  assert.equal((await completionPolicy(db, lateUser, skillSlug)).id, newPolicy);
  const now = (await one("select now() + interval '3 seconds' as t")).t;
  const certificate = createCertificateService({ pool, issuanceEnabled: true });
  assert.equal((await certificate.eligibility(oldUser, skillSlug)).status, "eligible");
  assert.equal((await certificate.eligibility(newUser, skillSlug)).status, "incomplete");
  const learner = (id) => ({ id, profile: { displayName: "Synthetic Learner" } });
  const oldAward = await certificate.issue(learner(oldUser), skillSlug);
  assert.equal((await certificate.eligibility(oldUser, skillSlug)).status, "earned");
  assert.equal((await certificate.issue(learner(oldUser), skillSlug)).id, oldAward.id);
  const legacyBalance = () =>
    one(
      "select coalesce(sum(points_delta),0)::int as total,count(*)::int as events from points_ledger where user_id=$1 and source_type='level_completion'",
      [oldUser],
    );
  assert.deepEqual(await legacyBalance(), { total: 10, events: 1 });
  await query("update level_play_sessions set last_activity_at=now() where id=$1", [oldSession]);
  assert.deepEqual(await legacyBalance(), { total: 10, events: 1 });
  const gameplay = createGameplayService({ pool, now: () => now });
  await assert.rejects(
    gameplay.startLevel(newUser, first.level_id, {
      locale: "en",
      levelVersionId: first.level_version_id,
    }),
    (e) => e.statusCode === 409,
  );
  const oldResume = await gameplay.startLevel(oldUser, first.level_id, { locale: "en" });
  assert.equal(oldResume.levelVersionId, first.level_version_id);
  const current = await gameplay.startLevel(newUser, first.level_id, { locale: "en" });
  assert.equal(current.levelVersionId, draft.draftVersionId);
  assert.equal(current.maxPoints, 100);
  let view = current,
    last;
  for (let i = 0; i < 10; i++) {
    const item = draft.questions[i],
      q = item.question,
      e = q.privateEvaluation;
    assert.equal(view.currentChallenge.versionId, item.versionId);
    const type = q.type;
    const response =
      type === "true_false"
        ? { type, selectedOptionKey: e.correctOptionKey }
        : type === "multiple_choice" || type === "scenario"
          ? { type, selectedOptionKeys: e.correctOptionKeys }
          : type === "ordering"
            ? { type, orderedOptionKeys: e.correctOrder }
            : type === "matching"
              ? { type, matches: e.correctPairs }
              : { type, value: e.acceptedAnswers[0] };
    last = {
      sessionId: view.id,
      challengeId: item.id,
      challengeVersionId: item.versionId,
      idempotencyKey: stableId("cohort-attempt", i),
      response,
    };
    const result = await gameplay.submit(newUser, last);
    assert.equal(result.result.status, "correct");
    view = result.session;
  }
  assert.equal(view.state, "completed");
  assert.equal(view.awardedPoints, 100);
  assert.equal((await certificate.eligibility(newUser, skillSlug)).status, "eligible");
  const newAward = await certificate.issue(learner(newUser), skillSlug);
  assert.notEqual(oldAward.id, newAward.id);
  const before = await one(
    "select sum(points_delta)::int as total,count(*)::int as events from points_ledger where user_id=$1 and source_type='level_completion'",
    [newUser],
  );
  assert.deepEqual(before, { total: 10, events: 1 });
  await gameplay.submit(newUser, last); // exact replay after completion
  assert.deepEqual(
    await one(
      "select sum(points_delta)::int as total,count(*)::int as events from points_ledger where user_id=$1 and source_type='level_completion'",
      [newUser],
    ),
    before,
  );
  // Simulate a previously mastered learner reaching 100 on a later version.
  const later = stableId("cohort-later-session");
  await query(
    `insert into level_play_sessions(id,user_id,level_id,level_version_id,state,current_challenge_ordinal,awarded_points,max_points,completed_at,expires_at)
   values($1,$2,$3,$4,'completed',10,100,100,now(),now()+interval '1 hour')`,
    [later, oldUser, first.level_id, draft.draftVersionId],
  );
  assert.deepEqual(await legacyBalance(), { total: 10, events: 1 });
  // Old-version partial achievement, then higher normalized result on expanded version.
  const improvementUser = stableId("cohort-improvement-user");
  await query("insert into users(id,status) values($1,'active')", [improvementUser]);
  const complete = async (id, version, score, max) =>
    query(
      `insert into level_play_sessions(id,user_id,level_id,level_version_id,state,current_challenge_ordinal,awarded_points,max_points,completed_at,expires_at)
    values($1,$2,$3,$4,'completed',1,$5,$6,now(),now()+interval '1 hour')`,
      [id, improvementUser, first.level_id, version, score, max],
    );
  await complete(stableId("improve-old"), first.level_version_id, 4, 10);
  await complete(stableId("improve-new"), draft.draftVersionId, 80, 100);
  assert.deepEqual(
    await one(
      "select sum(points_delta)::int as total,count(*)::int as events from points_ledger where user_id=$1 and source_type='level_completion'",
      [improvementUser],
    ),
    { total: 8, events: 2 },
  );
  await complete(stableId("improve-worse"), draft.draftVersionId, 70, 100);
  assert.deepEqual(
    await one(
      "select sum(points_delta)::int as total,count(*)::int as events from points_ledger where user_id=$1 and source_type='level_completion'",
      [improvementUser],
    ),
    { total: 8, events: 2 },
  );
  await query(
    "update skill_certificate_awards set revoked_at=now(),revoked_by=$2,revocation_reason='Synthetic revocation test only' where id=$1",
    [oldAward.id, newUser],
  );
  await assert.rejects(certificate.issue(learner(oldUser), skillSlug), (e) => e.statusCode === 409);
  console.log(
    JSON.stringify({
      cohortCompatibility: "PASS",
      legacyAwardPreserved: true,
      retiredEligibility: true,
      newPolicyEligibility: true,
      postCutoverLegacySessionRejected: true,
      sevenFormatsRealGameplay: 10,
      rawScore: 100,
      stableXp: 10,
      replayNoDuplicate: true,
      crossVersionNoDuplicate: true,
      revokedNoReissue: true,
    }),
  );
}
