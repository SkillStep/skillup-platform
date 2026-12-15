import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { importExpansionDrafts } from "../../../tools/v2-expansion-draft-import.mjs";
import { exerciseExpansionHttp } from "./v2-expansion-http-qa.mjs";
import { createExpansionService } from "./v2-expansion-service.ts";

const url = new URL(process.env.DATABASE_URL ?? "");
if (
  process.env.APP_ENV !== "test" ||
  process.env.CI !== "true" ||
  url.hostname !== "127.0.0.1" ||
  url.pathname !== "/skillup_v2_ci"
) {
  throw new Error("Isolated synthetic expansion database required.");
}
const pool = new Pool({ connectionString: url.toString(), max: 4 });
let reviewPool;
let untrustedPool;
let reviewRoleCreated = false;
let untrustedRoleCreated = false;
const root = await mkdtemp(join(tmpdir(), "skillup-expansion-test-"));
await chmod(root, 0o700);
try {
  const legacy = `select
    (select count(*)::int from challenge_attempts) as attempts,
    (select count(*)::int from learner_level_progress) as progress,
    (select count(*)::int from points_ledger) as points,
    (select count(*)::int from skill_certificate_awards) as awards`;
  const before = (await pool.query(legacy)).rows;
  const target = (
    await pool.query(
      `select mv.id as version_id,m.id as module_id,mv.locale,sk.slug as course_slug,o.id as objective_id
       from learning_module_versions mv
       join learning_modules m on m.id=mv.module_id
       join learning_paths p on p.id=m.learning_path_id
       join skills sk on sk.id=p.skill_id
       join lesson_versions le on le.module_version_id=mv.id
       join level_versions lv on lv.lesson_version_id=le.id
       join learning_objectives o on o.level_version_id=lv.id
       where mv.state='published' and mv.reviewed_at is not null and mv.published_at<=now()
         and le.state='published' and lv.state='published' and o.assessable
       order by mv.id,o.id limit 1`,
    )
  ).rows[0];
  assert.ok(target);
  const categories = [
    "decision",
    "decision",
    "decision",
    "decision",
    "evidence",
    "evidence",
    "multi_select",
    "multi_select",
    "diagnosis",
    "diagnosis",
  ];
  const slots = categories.map((category, i) => ({
    slotId: "slot-" + i,
    variants: Array.from({ length: 3 }, (_, j) => ({
      item: {
        id: "synthetic-x-" + i + "-" + j,
        versionId: "synthetic-xv-" + i + "-" + j,
        objectiveIds: [target.objective_id],
        difficulty: i < 2 ? "beginner" : i < 7 ? "intermediate" : "advanced",
        prompt: "Synthetic expansion regression scenario " + i + " alternate " + j,
        sourceReference: "Synthetic fixture",
        type: "choice",
        category,
        points: 10,
        options: ["a", "b", "c", "d"].map((id) => ({ id, label: "Synthetic option " + id })),
        selectionLimit: category === "multi_select" ? 2 : 1,
      },
      evaluatorVersion: "synthetic-x",
      evaluation: {
        type: "choice",
        correctOptionKeys: category === "multi_select" ? ["a", "b"] : ["a"],
      },
      hint: "Review the synthetic concept.",
      explanation: "Synthetic fixture explanation.",
      distractorRationales: {
        a: "Fixture reason A",
        b: "Fixture reason B",
        c: "Fixture reason C",
        d: "Fixture reason D",
      },
    })),
  }));
  for (let i = 0; i < 2; i++) {
    slots.push({
      slotId: "written-" + i,
      variants: [
        {
          item: {
            id: "synthetic-xw-" + i,
            versionId: "synthetic-xwv-" + i,
            objectiveIds: [target.objective_id],
            difficulty: "advanced",
            prompt: "Synthetic expansion written regression task " + i,
            sourceReference: "Synthetic fixture",
            type: "written",
            points: 25,
            rubricVersionId: "synthetic-x-rubric",
            maxLength: 2000,
          },
          evaluatorVersion: "synthetic-x",
          evaluation: {
            type: "written",
            rubricVersionId: "synthetic-x-rubric",
            criteria: [
              "accuracy",
              "reasoning",
              "completeness",
              "practical_relevance",
              "clarity",
            ].map((key) => ({
              key,
              anchors: Array.from({ length: 6 }, (_, n) => "Synthetic anchor " + n),
            })),
            reference: "Synthetic reference response.",
          },
          hint: null,
          explanation: "Synthetic fixture explanation.",
          distractorRationales: {},
        },
      ],
    });
  }
  const bytes = JSON.stringify({
    schemaVersion: 3,
    policyVersion: "expansion-daily-v1",
    status: "unapproved_editorial_draft",
    courseSlug: target.course_slug,
    moduleVersionId: target.version_id,
    objectiveIds: [target.objective_id],
    slots,
  });
  await writeFile(join(root, "synthetic.expansion.json"), bytes, { mode: 0o600 });
  const digest = createHash("sha256").update(bytes).digest("hex");
  const pins = [
    {
      moduleVersionId: target.version_id,
      canonicalModuleId: target.module_id,
      courseSlug: target.course_slug,
      contentDigest: digest,
    },
  ];
  const client = await pool.connect();
  let bank;
  try {
    const settings = { environment: "test", expectedDatabase: "skillup_v2_ci" };
    const dry = await importExpansionDrafts(client, root, pins, { ...settings, mode: "dry-run" });
    assert.equal(dry.committed, false);
    assert.equal((await client.query("select count(*)::int as n from v2x_banks")).rows[0].n, 0);
    const applied = await importExpansionDrafts(client, root, pins, {
      ...settings,
      mode: "apply",
      confirm: "IMPORT_EXPANSION_DRAFTS_ONLY",
    });
    assert.equal(applied.committed, true);
    assert.equal(applied.banks[0].primarySlots, 12);
    assert.equal(applied.banks[0].variants, 32);
    bank = applied.banks[0].bankId;
    await assert.rejects(
      importExpansionDrafts(client, root, pins, {
        ...settings,
        mode: "apply",
        confirm: "IMPORT_EXPANSION_DRAFTS_ONLY",
      }),
    );
    assert.equal((await client.query("select count(*)::int as n from v2x_releases")).rows[0].n, 0);
  } finally {
    client.release();
  }
  // Independent roles are synthetic CI identities only, not real editorial evidence.
  const users = [];
  for (let i = 0; i < 5; i++) {
    users.push((await pool.query("insert into users default values returning id")).rows[0].id);
  }
  const [learner, second, subject, accessibility, publisher] = users;
  for (const [actor, role] of [
    [subject, "content_reviewer"],
    [accessibility, "content_reviewer"],
    [publisher, "publisher"],
  ]) {
    await pool.query("insert into admin_principals(user_id,status) values($1,'active')", [actor]);
    await pool.query("insert into admin_role_assignments(user_id,role,reason) values($1,$2,$3)", [
      actor,
      role,
      "Synthetic expansion CI fixture",
    ]);
  }
  const service = createExpansionService(pool, true);
  // Only CI disposable database; no production or persistent roles.
  await pool.query("create role v2x_ci_untrusted noinherit nologin");
  untrustedRoleCreated = true;
  untrustedPool = new Pool({
    connectionString: url.toString(),
    options: "-c role=v2x_ci_untrusted",
    max: 1,
  });
  assert.equal(
    (await untrustedPool.query("select current_user")).rows[0].current_user,
    "v2x_ci_untrusted",
  );
  for (const relation of [
    "v2x_banks",
    "v2x_slots",
    "v2x_variants",
    "v2x_evaluators",
    "v2x_approvals",
    "v2x_releases",
    "v2x_grants",
    "v2x_runs",
    "v2x_attempts",
    "v2x_manual_reviews",
    "v2x_reviewer_grants",
  ]) {
    await assert.rejects(untrustedPool.query(`select * from ${relation} limit 0`), {
      code: "42501",
    });
  }
  await assert.rejects(
    untrustedPool.query("select v2_has_editorial_role($1,'publisher')", [publisher]),
    { code: "42501" },
  );
  await pool.query("create role v2x_ci_review_api noinherit nologin");
  reviewRoleCreated = true;
  await pool.query(`
    grant usage on schema public to v2x_ci_review_api;
    grant select on v2x_banks,v2x_slots,v2x_variants,v2x_evaluators,
      v2x_releases,v2x_runs,v2x_attempts,v2x_manual_reviews,v2x_reviewer_grants
      to v2x_ci_review_api;
    grant select(id,status) on users to v2x_ci_review_api;
    grant select(user_id,status) on admin_principals to v2x_ci_review_api;
    grant select(user_id,role,revoked_at,expires_at) on admin_role_assignments to v2x_ci_review_api;
    grant execute on function v2_has_editorial_role(uuid,text) to v2x_ci_review_api;
    grant insert on v2x_manual_reviews,v2x_reviewer_grants,privileged_audit_events
      to v2x_ci_review_api;
    grant update(state,unlock_at) on v2x_runs to v2x_ci_review_api;
    grant update(expires_at,revoked_at) on v2x_reviewer_grants to v2x_ci_review_api;
  `);
  reviewPool = new Pool({
    connectionString: url.toString(),
    options: "-c role=v2x_ci_review_api",
    max: 4,
  });
  assert.equal(
    (await reviewPool.query("select current_user")).rows[0].current_user,
    "v2x_ci_review_api",
  );
  const reviewService = createExpansionService(reviewPool, true);
  for (const statement of [
    "update v2x_evaluators set hint=null where false",
    "update v2x_releases set withdrawn_at=now() where false",
    "delete from v2x_reviewer_grants where false",
    "update v2x_reviewer_grants set granted_by=null where false",
    "update v2x_manual_reviews set points=0 where false",
    "delete from v2x_attempts where false",
    "update privileged_audit_events set reason='unauthorized' where false",
    "delete from privileged_audit_events where false",
    "select * from privileged_audit_events limit 0",
    "update users set status='active' where false",
  ]) {
    await assert.rejects(reviewPool.query(statement), { code: "42501" });
  }
  console.log("Expansion isolated database role denial checks passed (22).");
  await assert.rejects(service.start(learner, target.module_id, target.locale), {
    statusCode: 404,
  });
  for (const [kind, actor] of [
    ["subject", subject],
    ["accessibility", accessibility],
  ]) {
    await pool.query(
      `insert into v2x_approvals(bank_id,review_kind,reviewer_id,content_digest,evidence_digest)
       values($1,$2,$3,$4,$5)`,
      [bank, kind, actor, digest, "a".repeat(64)],
    );
  }
  await pool.query(
    "insert into v2x_releases(bank_id,publisher_id,content_digest) values($1,$2,$3)",
    [bank, publisher, digest],
  );
  const plan = (
    await pool.query("select id from commercial_plan_versions where status='active' limit 1")
  ).rows[0].id;
  for (const actor of [learner, second]) {
    await pool.query(
      `insert into entitlements(user_id,plan_version_id,status,starts_at,ends_at)
       values($1,$2,'active',now()-interval '1 hour',now()+interval '1 hour')`,
      [actor, plan],
    );
    await pool.query(
      "insert into v2x_grants(bank_id,user_id,expires_at) values($1,$2,now()+interval '1 hour')",
      [bank, actor],
    );
  }
  await pool.query(
    `insert into v2x_reviewer_grants(bank_id,reviewer_id,granted_by,expires_at)
      values($1,$2,$3,now()+interval '1 hour')`,
    [bank, subject, publisher],
  );
  const run = await service.start(learner, target.module_id, target.locale);
  assert.equal((await service.start(learner, target.module_id, target.locale)).runId, run.runId);
  assert.ok(run.next);
  await assert.rejects(service.read(second, run.runId), { statusCode: 404 });
  const submission = (current, selected, requestKey = randomUUID()) => ({
    slotId: current.next.slotId,
    variantId: current.next.variantId,
    requestKey,
    response: { type: "choice", selected },
  });
  const wrong = submission(run, ["d"]);
  const first = await service.submit(learner, run.runId, wrong);
  assert.equal(first.state, "retry");
  assert.deepEqual(await service.submit(learner, run.runId, wrong), first);
  const retry = await service.read(learner, run.runId);
  assert.notEqual(retry.next.variantId, run.next.variantId);
  assert.ok(retry.next.hint);
  await assert.rejects(service.submit(learner, run.runId, submission(run, ["a"])), {
    statusCode: 409,
  });
  const attempts = await Promise.allSettled([
    service.submit(learner, run.runId, submission(retry, ["d"])),
    service.submit(learner, run.runId, submission(retry, ["d"])),
  ]);
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  const locked = await service.read(learner, run.runId);
  assert.equal(locked.state, "locked");
  assert.equal(locked.next, null);
  assert.equal((await service.start(learner, target.module_id, target.locale)).runId, run.runId);
  assert.equal(
    (await pool.query("select count(*)::int as n from v2x_attempts where run_id=$1", [run.runId]))
      .rows[0].n,
    2,
  );
  let current = await service.start(second, target.module_id, target.locale);
  for (let i = 0; i < 10; i++) {
    const selected = i === 6 || i === 7 ? ["a", "b"] : ["a"];
    await service.submit(second, current.runId, submission(current, selected));
    current = await service.read(second, current.runId);
  }
  for (let i = 0; i < 2; i++) {
    await service.submit(second, current.runId, {
      slotId: current.next.slotId,
      variantId: current.next.variantId,
      requestKey: randomUUID(),
      response: { type: "written", value: "Synthetic written response for manual assessment." },
    });
    current = await service.read(second, current.runId);
  }
  assert.equal(current.score.complete, false);
  const written = (
    await pool.query("select id from v2x_attempts where run_id=$1 and points is null", [
      current.runId,
    ])
  ).rows;
  assert.equal(written.length, 2);
  assert.deepEqual(await reviewService.reviewQueue(second), []);
  await assert.rejects(reviewService.reviewDetail(second, written[0].id), { statusCode: 404 });
  assert.deepEqual(await reviewService.reviewQueue(accessibility), []);
  await assert.rejects(
    reviewService.assignReviewer(subject, bank, {
      reviewerId: accessibility,
      hours: 1,
      confirmation: "ASSIGN_EXPANSION_REVIEWER",
    }),
    { statusCode: 404 },
  );
  const grant = await reviewService.assignReviewer(publisher, bank, {
    reviewerId: accessibility,
    hours: 1,
    confirmation: "ASSIGN_EXPANSION_REVIEWER",
  });
  assert.equal(grant.reviewerId, accessibility);
  await assert.rejects(
    reviewService.assignReviewer(publisher, bank, {
      reviewerId: accessibility,
      hours: 1,
      confirmation: "ASSIGN_EXPANSION_REVIEWER",
    }),
    { statusCode: 404 },
  );
  const assigned = await reviewService.reviewQueue(accessibility);
  assert.equal(assigned.length, 2);
  const renewal = { action: "renew", hours: 2, confirmation: "RENEW_EXPANSION_REVIEWER" };
  const revocation = { action: "revoke", confirmation: "REVOKE_EXPANSION_REVIEWER" };
  await assert.rejects(reviewService.changeReviewerGrant(subject, bank, accessibility, renewal), {
    statusCode: 404,
  });
  const renewed = await reviewService.changeReviewerGrant(publisher, bank, accessibility, renewal);
  assert.ok(Date.parse(renewed.expiresAt) > Date.parse(grant.expiresAt));
  assert.equal(renewed.revokedAt, null);
  assert.equal((await reviewService.reviewQueue(accessibility)).length, 2);
  const revoked = await reviewService.changeReviewerGrant(
    publisher,
    bank,
    accessibility,
    revocation,
  );
  assert.ok(revoked.revokedAt);
  await assert.rejects(reviewService.changeReviewerGrant(publisher, bank, accessibility, renewal), {
    statusCode: 404,
  });
  await assert.rejects(
    reviewService.changeReviewerGrant(publisher, bank, accessibility, revocation),
    {
      statusCode: 404,
    },
  );
  const lifecycleAudit = (
    await pool.query(
      `select action,metadata from privileged_audit_events where target_id=$1
         and action like 'expansion.reviewer.%' order by action`,
      [bank],
    )
  ).rows;
  assert.deepEqual(
    lifecycleAudit.map((row) => row.action),
    ["expansion.reviewer.assign", "expansion.reviewer.renew", "expansion.reviewer.revoke"],
  );
  assert.ok(lifecycleAudit.every((row) => row.metadata.reviewerId === accessibility));
  // The owner can see the audit records but even the owner cannot rewrite them.
  await assert.rejects(
    pool.query(
      "update privileged_audit_events set reason='tampered' where target_id=$1 and action like 'expansion.reviewer.%'",
      [bank],
    ),
  );
  await assert.rejects(
    pool.query(
      "delete from privileged_audit_events where target_id=$1 and action like 'expansion.reviewer.%'",
      [bank],
    ),
  );
  assert.deepEqual(await reviewService.reviewQueue(accessibility), []);
  await assert.rejects(reviewService.reviewDetail(accessibility, written[0].id), {
    statusCode: 404,
  });
  const queue = await reviewService.reviewQueue(subject);
  assert.equal(queue.length, 2);
  for (const row of written) {
    const rubric = {
      accuracy: 5,
      reasoning: 5,
      completeness: 5,
      practical_relevance: 5,
      clarity: 5,
    };
    await assert.rejects(reviewService.settleWritten(second, row.id, rubric), { statusCode: 404 });
    const detail = await reviewService.reviewDetail(subject, row.id);
    assert.equal(detail.attemptId, row.id);
    assert.equal(detail.evaluatorVersion, "synthetic-x");
    assert.equal(detail.anchors.accuracy.length, 6);
    assert.equal(detail.response, "Synthetic written response for manual assessment.");
    assert.deepEqual(Object.keys(detail).sort(), [
      "anchors",
      "attemptId",
      "evaluatorVersion",
      "prompt",
      "reference",
      "response",
      "reviewMode",
    ]);
    await assert.rejects(reviewService.settleWritten(subject, row.id, rubric, "stale-version"), {
      statusCode: 409,
    });
    const settled = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        reviewService.settleWritten(subject, row.id, rubric, detail.evaluatorVersion),
      ),
    );
    assert.equal(settled.filter((result) => result.status === "fulfilled").length, 1);
    await assert.rejects(reviewService.reviewDetail(subject, row.id), { statusCode: 404 });
    await assert.rejects(reviewService.settleWritten(subject, row.id, rubric), { statusCode: 404 });
  }
  assert.deepEqual(await reviewService.reviewQueue(subject), []);
  const passed = await service.read(second, current.runId);
  assert.equal(passed.state, "passed");
  assert.equal(passed.score.scoreOutOf100, 100);
  await exerciseExpansionHttp({ pool, service, target, bank, plan, subject });
  assert.deepEqual((await pool.query(legacy)).rows, before);
  console.log(
    "Expansion import, replay, concurrent retry, access, manual settlement and legacy checks passed.",
  );
} finally {
  await reviewPool?.end();
  await untrustedPool?.end();
  try {
    if (reviewRoleCreated) {
      await pool.query("drop owned by v2x_ci_review_api");
      await pool.query("drop role v2x_ci_review_api");
    }
    if (untrustedRoleCreated) {
      await pool.query("drop owned by v2x_ci_untrusted");
      await pool.query("drop role v2x_ci_untrusted");
    }
  } finally {
    await pool.end();
    await rm(root, { recursive: true, force: true });
  }
}
