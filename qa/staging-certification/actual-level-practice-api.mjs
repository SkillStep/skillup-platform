import assert from "node:assert/strict";
import {
  skillCount,
  levelCount as expectedLevels,
  request,
  responseFor,
  id,
  sourceLevels,
  map,
  digest,
  assertNoKeys,
} from "./actual-level-practice-helpers.mjs";
import { writeFileSync } from "node:fs";
let stage = "catalogue",
  levelCount = 0,
  correct = 0,
  incorrect = 0,
  resumed = 0,
  replays = 0,
  certs = 0,
  invalid = 0;
const formats = {},
  skills = new Set();
try {
  const cat = await request("/v1/catalog/courses?locale=en", { token: null });
  const courses = cat.courses.filter((c) => map.levels.some((l) => l.skill === c.slug));
  assert.equal(courses.length, skillCount);
  assert.equal(
    courses.reduce((n, c) => n + c.moduleCount, 0),
    skillCount * 6,
  );
  assert.equal(
    courses.reduce((n, c) => n + c.levelCount, 0),
    expectedLevels,
  );
  assertNoKeys(cat);
  for (const c of courses) assert.equal(new Set(c.challengeTypes).size, 7);
  const first = map.levels[0];
  await request("/v1/gameplay/levels/" + first.levelId + "/sessions", {
    token: null,
    body: { locale: "en" },
    expected: 401,
  });
  stage = "free entitlement limit";
  for (const l of map.levels.slice(0, 3))
    await request("/v1/gameplay/levels/" + l.levelId + "/sessions", {
      token: map.users.other.token,
      body: { locale: "en" },
      expected: 201,
    });
  await request("/v1/gameplay/levels/" + map.levels[3].levelId + "/sessions", {
    token: map.users.other.token,
    body: { locale: "en" },
    expected: 402,
  });
  stage = "initial certificate eligibility";
  for (const skill of new Set(map.levels.map((l) => l.skill))) {
    const e = await request("/v1/me/certificate-eligibility/" + skill);
    assert.equal(e.eligibility.status, "incomplete");
  }
  for (const l of map.levels) {
    stage = "level " + (levelCount + 1);
    const src = sourceLevels.get(l.sourceLevelId),
      questions = src.challenges;
    let s = await request("/v1/gameplay/levels/" + l.levelId + "/sessions", {
      body: { locale: "en" },
      expected: 201,
    });
    assert.equal(s.levelVersionId, l.versionId);
    assert.equal(s.maxPoints, 100);
    assert.equal(s.challengeCount, 10);
    assert.equal(s.skillSlug, l.skill);
    assertNoKeys(s);
    const duplicate = await request("/v1/gameplay/levels/" + l.levelId + "/sessions", {
      body: { locale: "en" },
      expected: 201,
    });
    assert.equal(s.id, duplicate.id);
    const path = "/v1/gameplay/sessions/" + s.id;
    await request(path, { token: map.users.other.token, expected: 404 });
    for (const [i, q] of questions.entries()) {
      const current = s.currentChallenge;
      assert.equal(current.id, q.id);
      assert.equal(current.type, q.type);
      assert.equal(current.prompt, q.prompt);
      assertNoKeys(current);
      if (current.type === "multiple_choice" || current.type === "scenario")
        assert.equal(current.options.length, 5);
      // Invalid response shape on an active session cannot consume an attempt.
      if (i === 0) {
        await request(path + "/submissions", {
          body: {
            challengeId: current.id,
            challengeVersionId: current.versionId,
            idempotencyKey: id(),
            response: { type: "bogus" },
          },
          expected: 400,
        });
        invalid++;
      }
      const attempt = (isCorrect) => ({
        challengeId: current.id,
        challengeVersionId: current.versionId,
        idempotencyKey: id(),
        response: responseFor(q, isCorrect),
      });
      const wrong = attempt(false),
        w = await request(path + "/submissions", { body: wrong });
      assert.equal(w.result.status, "incorrect");
      assert.equal(w.result.awardedPoints, 0);
      assert.equal(w.result.retryAllowed, true);
      assert.equal(w.result.attemptNumber, 1);
      assert.ok(
        w.result.explanation.startsWith("Expected answer: ") &&
          w.result.explanation.endsWith(q.explanation),
      );
      incorrect++;
      const resumedView = await request(path);
      assert.equal(resumedView.currentChallenge.id, current.id);
      assert.equal(resumedView.attemptsUsed, 1);
      assert.deepEqual(resumedView.currentChallenge, current);
      resumed++;
      const right = attempt(true),
        r = await request(path + "/submissions", { body: right });
      assert.equal(r.result.status, "correct");
      assert.equal(r.result.awardedPoints, 10);
      assert.equal(r.result.attemptNumber, 2);
      assert.equal(r.result.retryAllowed, false);
      assert.ok(
        r.result.explanation.startsWith("Expected answer: ") &&
          r.result.explanation.endsWith(q.explanation),
      );
      correct++;
      formats[q.type] = (formats[q.type] ?? 0) + 1;
      s = r.session;
      assert.equal(s.awardedPoints, (i + 1) * 10);
      assertNoKeys(s);
      if (i === 9) {
        const replay = await request(path + "/submissions", { body: right });
        assert.equal(replay.result.attemptNumber, 2);
        assert.equal(replay.session.awardedPoints, 100);
        replays++;
      }
    }
    assert.equal(s.state, "completed");
    assert.equal(s.currentChallenge, null);
    levelCount++;
    skills.add(l.skill);
    if (levelCount % 30 === 0) console.log(JSON.stringify({ progressLevels: levelCount }));
  }
  stage = "certificates";
  for (const skill of skills) {
    const e = await request("/v1/me/certificate-eligibility/" + skill);
    assert.equal(e.eligibility.status, "eligible");
    const claim = await request("/v1/me/certificate-claims/" + skill, { body: {} });
    const again = await request("/v1/me/certificate-claims/" + skill, { body: {} });
    assert.equal(claim.certificate.id, again.certificate.id);
    const earned = await request("/v1/me/certificate-eligibility/" + skill);
    assert.equal(earned.eligibility.status, "earned");
    certs++;
  }
  const summary = await request("/v1/progress/summary");
  assertNoKeys(summary);
  assert.equal(correct, expectedLevels * 10);
  assert.equal(incorrect, expectedLevels * 10);
  assert.equal(levelCount, expectedLevels);
  assert.equal(certs, skillCount);
  const report = {
    status: "PASS",
    digest,
    actualLevels: levelCount,
    correct,
    incorrect,
    resumed,
    replays,
    invalid,
    formats,
    skillCertificates: certs,
    authenticatedIsolation: levelCount,
    freeQuotaBoundary: "PASS",
    fixturePremiumEntitlements: "PASS",
    realCatalogue: { skills: skillCount, courses: skillCount * 6, levels: levelCount },
    publicKeyLeakChecks: "PASS",
    progressSummary: "PASS",
    productionTouched: false,
  };
  writeFileSync(process.env.QA_API_REPORT, JSON.stringify(report));
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(
    "Actual-bank HTTP rehearsal failed",
    stage,
    error?.name,
    error?.message?.startsWith("Unexpected HTTP response")
      ? error.message
      : "assertion or runtime failure",
  );
  process.exitCode = 1;
}
