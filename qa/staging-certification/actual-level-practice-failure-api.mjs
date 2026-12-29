// Full-bank double-failure, stale attempts, concurrent start and retry integrity.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import {
  skillCount,
  levelCount,
  map,
  sourceLevels,
  responseFor,
  digest,
  request,
  id,
  assertNoKeys,
} from "./actual-level-practice-helpers.mjs";
const token = map.users.stress.token;
let stage = "initial",
  levels = 0,
  wrongAttempts = 0,
  secondFailures = 0,
  staleRejects = 0,
  concurrentStarts = 0,
  concurrentSameKey = 0,
  conflictingKeyRejects = 0,
  concurrentDistinctKeyRejects = 0,
  ineligible = 0;
const formats = {};
try {
  for (const l of map.levels) {
    stage = "level " + (levels + 1) + " start";
    const start = () =>
      request("/v1/gameplay/levels/" + l.levelId + "/sessions", {
        token,
        body: { locale: "en" },
        expected: 201,
      });
    const starts = await Promise.all([start(), start(), start()]);
    assert.equal(new Set(starts.map((s) => s.id)).size, 1);
    concurrentStarts++;
    let session = starts[0];
    assert.equal(session.levelVersionId, l.versionId);
    const path = "/v1/gameplay/sessions/" + session.id;
    const questions = sourceLevels.get(l.sourceLevelId).challenges;
    for (const [i, q] of questions.entries()) {
      stage = "level " + (levels + 1) + " question " + (i + 1) + " " + q.type;
      const current = session.currentChallenge;
      assert.equal(current.id, q.id);
      assertNoKeys(current);
      const submission = (correct = false) => ({
        challengeId: current.id,
        challengeVersionId: current.versionId,
        idempotencyKey: id(),
        response: responseFor(q, correct),
      });
      const submit = (body, expected = 200) =>
        request(path + "/submissions", { token, body, expected });
      const first = submission();
      let w;
      if (i === 0) {
        const [a, b] = await Promise.all([submit(first), submit(first)]);
        assert.deepEqual(a.result, b.result);
        assert.equal(a.session.attemptsUsed, 1);
        assert.equal(b.session.attemptsUsed, 1);
        w = a;
        concurrentSameKey++;
        // Same idempotency key with changed payload must never become a new attempt.
        const changed = { ...first, response: responseFor(q, true) };
        await submit(changed, 409);
        conflictingKeyRejects++;
      } else w = await submit(first);
      assert.equal(w.result.status, "incorrect");
      assert.equal(w.result.awardedPoints, 0);
      assert.equal(w.result.attemptNumber, 1);
      assert.equal(w.result.retryAllowed, true);
      assert.equal(w.session.attemptsUsed, 1);
      wrongAttempts++;
      let last;
      if (i === 0) {
        // Two independent devices send distinct final-attempt keys. A single final
        // attempt wins the row lock; the stale submission must conflict, not score.
        const outcomes = await Promise.all(
          [submission(), submission()].map(async (body) => {
            try {
              return { result: await submit(body), status: 200 };
            } catch (error) {
              if (error?.message?.startsWith("Unexpected HTTP response 409 expected 200"))
                return { status: 409 };
              throw error;
            }
          }),
        );
        assert.equal(outcomes.filter((x) => x.status === 200).length, 1);
        assert.equal(outcomes.filter((x) => x.status === 409).length, 1);
        last = outcomes.find((x) => x.status === 200).result;
        concurrentDistinctKeyRejects++;
      } else last = await submit(submission());
      assert.equal(last.result.status, "incorrect");
      assert.equal(last.result.awardedPoints, 0);
      assert.equal(last.result.attemptNumber, 2);
      assert.equal(last.result.retryAllowed, false);
      assert.ok(last.result.explanation.length > 0);
      wrongAttempts++;
      secondFailures++;
      formats[q.type] = (formats[q.type] ?? 0) + 1;
      session = last.session;
      assert.equal(session.awardedPoints, 0);
      // After the two attempts, stale third attempts are rejected, even if correct.
      await submit(submission(true), 409);
      staleRejects++;
      const restored = await request(path, { token });
      assert.deepEqual(restored.currentChallenge, session.currentChallenge);
      assert.equal(restored.awardedPoints, 0);
      assert.equal(restored.attemptsUsed, 0);
    }
    assert.equal(session.state, "completed");
    assert.equal(session.currentChallenge, null);
    assert.equal(session.awardedPoints, 0);
    levels++;
    if (levels % 30 === 0) console.log(JSON.stringify({ failureLevels: levels }));
  }
  stage = "certification rejected";
  for (const skill of new Set(map.levels.map((l) => l.skill))) {
    const data = await request("/v1/me/certificate-eligibility/" + skill, { token });
    assert.equal(data.eligibility.status, "incomplete");
    await request("/v1/me/certificate-claims/" + skill, { token, body: {}, expected: 409 });
    ineligible++;
  }
  assert.equal(levels, levelCount);
  assert.equal(wrongAttempts, levelCount * 20);
  assert.equal(secondFailures, levelCount * 10);
  assert.equal(staleRejects, levelCount * 10);
  assert.equal(concurrentStarts, levelCount);
  assert.equal(concurrentSameKey, levelCount);
  assert.equal(conflictingKeyRejects, levelCount);
  assert.equal(concurrentDistinctKeyRejects, levelCount);
  assert.equal(ineligible, skillCount);
  const report = {
    status: "PASS",
    digest,
    levels,
    wrongAttempts,
    secondFailures,
    staleRejects,
    concurrentStarts,
    concurrentSameKey,
    conflictingKeyRejects,
    concurrentDistinctKeyRejects,
    ineligible,
    formats,
  };
  writeFileSync(process.env.QA_FAILURE_REPORT, JSON.stringify(report));
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(
    "Double-failure/concurrency rehearsal failed",
    stage,
    error?.name,
    error?.message?.startsWith("Unexpected HTTP response")
      ? error.message
      : "assertion or runtime failure",
    error?.stack?.match(/actual-level-practice-failure-api\.mjs:\d+:\d+/g)?.slice(0, 2),
  );
  process.exitCode = 1;
}
