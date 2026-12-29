// Exact private bank, aggregate-only stress evidence. No external API or protected DB.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { PublicChallengeSchema } from "../../packages/content-schema/dist/index.js";
import {
  evaluateChallenge,
  shuffleLevelPractice,
  GameplayRuleError,
} from "../../packages/gameplay-engine/dist/index.js";
import { stableId } from "../../tools/level-practice-preflight.mjs";
import {
  phaseOne,
  levelCount,
  map,
  sourceLevels,
  responseFor,
  digest,
  assertNoKeys,
} from "./actual-level-practice-helpers.mjs";
const counts = {
  questions: 0,
  distinctPrompts: 0,
  written: 0,
  numeric: 0,
  approvedAliases: 0,
  canonical: 0,
  caseVariants: 0,
  spacingVariants: 0,
  unicodeVariants: 0,
  partialVariants: 0,
  spellingVariants: 0,
  authoredNegatives: 0,
  punctuationVariants: 0,
  numericVariants: 0,
  invalidInputs: 0,
  distractors: 0,
  finalWrong: 0,
  randomizedQuestions: 0,
  randomizedPermutations: 0,
  orderingMatchingPermutations: 0,
  reloadOrderChecks: 0,
};
const staticPositions = { multiple_choice: [0, 0, 0, 0, 0], scenario: [0, 0, 0, 0, 0] },
  runtimePositions = { multiple_choice: [0, 0, 0, 0, 0], scenario: [0, 0, 0, 0, 0] };
const formats = {},
  patterns = new Map(),
  prompts = new Set(),
  bySkill = new Map();
const norm = (s, sensitive = false) => {
  const t = s.normalize("NFKC").trim().replace(/\s+/gu, " ");
  return sensitive ? t : t.toLocaleLowerCase("en-US");
};
const upperAscii = (s) => s.replace(/[a-z]/g, (x) => x.toUpperCase());
const fullWidth = (s) => s.replace(/[!-~]/g, (x) => String.fromCharCode(x.charCodeAt(0) + 0xfee0));
const stableSession = (n) => "abcd0000-1234-4000-8000-" + n.toString(16).padStart(12, "0");
const expectedAt = new Date("2026-12-28T10:00:00Z");
let caseNo = 0,
  stage = "initial";
function challengeOf(q) {
  return PublicChallengeSchema.parse({
    id: q.id,
    versionId: stableId(digest, q.id, "draft-challenge"),
    contentVersion: 1,
    locale: "en",
    slug: "lp-" + q.id.replaceAll("-", ""),
    prompt: q.prompt,
    points: q.points,
    type: q.type,
    options: q.options,
    ...q.publicPayload,
  });
}
function test(q, c, response, want, field, attempt = 1) {
  stage = field;
  const r = evaluateChallenge({
    challenge: c,
    privateEvaluation: q.privateEvaluation,
    response,
    explanation: q.explanation,
    attemptNumber: attempt,
    maxAttempts: 2,
    evaluatedAt: expectedAt,
  });
  assert.equal(r.status, want ? "correct" : "incorrect");
  assert.equal(r.awardedPoints, want ? 10 : 0);
  assert.equal(r.retryAllowed, !want && attempt === 1);
  assert.ok(r.explanation.length > 0);
  assertNoKeys(r);
  counts[field]++;
}
function invalid(q, c, response) {
  stage = "invalid input";
  let didThrow = false;
  try {
    evaluateChallenge({
      challenge: c,
      privateEvaluation: q.privateEvaluation,
      response,
      explanation: q.explanation,
      attemptNumber: 1,
      maxAttempts: 2,
      evaluatedAt: expectedAt,
    });
  } catch (error) {
    didThrow = true;
    assert.ok(error instanceof GameplayRuleError || error?.name === "ZodError");
  }
  assert.ok(didThrow);
  counts.invalidInputs++;
}
function chiSquare(bins) {
  const n = bins.reduce((a, b) => a + b, 0),
    average = n / bins.length;
  return bins.reduce((sum, x) => sum + (x - average) ** 2 / average, 0);
}
try {
  for (const l of map.levels) {
    const src = sourceLevels.get(l.sourceLevelId);
    const pattern = src.challenges.map((q) => q.type).join("|");
    patterns.set(pattern, (patterns.get(pattern) ?? 0) + 1);
    assert.equal(src.challenges.length, 10);
    assert.equal(new Set(src.challenges.map((q) => q.type)).size, 7);
    const skill = bySkill.get(l.sourceSkill) ?? {
      multiple_choice: [0, 0, 0, 0, 0],
      scenario: [0, 0, 0, 0, 0],
    };
    bySkill.set(l.sourceSkill, skill);
    for (const q of src.challenges) {
      caseNo++;
      stage = "schema";
      const c = challengeOf(q),
        e = q.privateEvaluation;
      counts.questions++;
      formats[q.type] = (formats[q.type] ?? 0) + 1;
      assertNoKeys(c);
      const prompt = norm(q.prompt);
      assert.ok(!prompts.has(prompt), "Duplicate exact normalized prompt");
      prompts.add(prompt);
      test(q, c, responseFor(q, false), false, "finalWrong", 2);
      if (q.type === "multiple_choice" || q.type === "scenario") {
        stage = "choice positions";
        const original = JSON.stringify(c.options),
          actual = c.options.findIndex((o) => o.key === e.correctOptionKeys[0]);
        assert.ok(actual >= 0);
        staticPositions[q.type][actual]++;
        skill[q.type][actual]++;
        for (const o of c.options.filter((o) => o.key !== e.correctOptionKeys[0]))
          test(q, c, { type: q.type, selectedOptionKeys: [o.key] }, false, "distractors");
        invalid(q, c, {
          type: q.type,
          selectedOptionKeys: [
            e.correctOptionKeys[0],
            c.options.find((o) => o.key !== e.correctOptionKeys[0]).key,
          ],
        });
        stage = "choice randomization";
        const bins = [0, 0, 0, 0, 0],
          orders = new Set();
        for (let j = 1; j <= 128; j++) {
          const sid = stableSession(j),
            shuffled = shuffleLevelPractice(c, sid),
            order = shuffled.options.map((o) => o.key);
          assert.deepEqual([...order].sort(), c.options.map((o) => o.key).sort());
          assert.equal(
            shuffled.options.find((o) => o.key === e.correctOptionKeys[0]).label,
            c.options[actual].label,
          );
          const pos = order.indexOf(e.correctOptionKeys[0]);
          assert.ok(pos >= 0);
          bins[pos]++;
          runtimePositions[q.type][pos]++;
          orders.add(order.join("|"));
          if (j === 1 || j === 128) {
            assert.deepEqual(shuffleLevelPractice(c, sid), shuffled);
            counts.reloadOrderChecks++;
          }
          counts.randomizedPermutations++;
        }
        assert.equal(JSON.stringify(c.options), original);
        assert.ok(bins.every((n) => n >= 1 && n <= 60));
        assert.ok(orders.size >= 45);
        counts.randomizedQuestions++;
      } else if (q.type === "matching" || q.type === "ordering") {
        stage = "order/match randomization";
        const options = q.type === "matching" ? c.right : c.options,
          original = JSON.stringify(options),
          seen = new Set();
        for (let j = 1; j <= 32; j++) {
          const shuffled = shuffleLevelPractice(c, stableSession(j)),
            p = q.type === "matching" ? shuffled.right : shuffled.options;
          assert.deepEqual(p.map((o) => o.key).sort(), options.map((o) => o.key).sort());
          seen.add(p.map((o) => o.key).join("|"));
          if (q.type === "matching") assert.deepEqual(shuffled.left, c.left);
          if (j === 1) assert.deepEqual(shuffleLevelPractice(c, stableSession(j)), shuffled);
          counts.orderingMatchingPermutations++;
        }
        assert.ok(seen.size > 1);
        assert.equal(JSON.stringify(options), original);
      } else if (q.type === "fill_blank" || q.type === "short_response") {
        counts.written++;
        const run = (value, want, field) => test(q, c, { type: q.type, value }, want, field);
        if (e.numeric) {
          counts.numeric++;
          const n = e.numeric.value;
          run(String(n), true, "canonical");
          run(" " + n.toFixed(3) + " ", true, "numericVariants");
          run(fullWidth(String(n)), true, "numericVariants");
          run(String(n + Math.max(1, e.numeric.tolerance * 2)), false, "numericVariants");
          for (const invalidNumber of [
            String(n) + " units",
            String(n) + "+0",
            "NaN",
            "Infinity",
            "1e3",
            String(n) + "%",
          ])
            run(invalidNumber, false, "numericVariants");
          for (const neg of q.negativeExamples ?? []) run(neg, false, "authoredNegatives");
        } else {
          const accepted = new Set(e.acceptedAnswers.map((x) => norm(x, e.caseSensitive)));
          const expect = (value) => accepted.has(norm(value, e.caseSensitive));
          for (const [i, a] of e.acceptedAnswers.entries()) {
            run(a, true, i === 0 ? "canonical" : "approvedAliases");
            const spacing = "  " + a.replace(/\s+/g, "   ") + "  ";
            run(spacing, true, "spacingVariants");
            const unicode = fullWidth(a);
            run(unicode, true, "unicodeVariants");
            const cap = upperAscii(a);
            if (cap !== a) run(cap, expect(cap), "caseVariants");
            const words = a.trim().split(/\s+/);
            const partial =
              words.length > 1
                ? words.slice(0, -1).join(" ")
                : a.slice(0, Math.max(1, a.length - 1));
            if (partial && partial !== a) run(partial, expect(partial), "partialVariants");
            const idx = a.search(/[a-z]/i);
            if (idx >= 0) {
              const typo =
                a.slice(0, idx) + (a[idx].toLowerCase() === "z" ? "q" : "z") + a.slice(idx + 1);
              run(typo, expect(typo), "spellingVariants");
            }
            const punct = a.endsWith(".") ? a.slice(0, -1) : a + ".";
            if (punct) run(punct, expect(punct), "punctuationVariants");
          }
          for (const neg of q.negativeExamples) run(neg, false, "authoredNegatives");
        }
        invalid(q, c, { type: q.type, value: " " });
        invalid(q, c, { type: q.type, value: "x".repeat(c.maxLength + 1) });
      }
    }
  }
  stage = "aggregate";
  counts.distinctPrompts = prompts.size;
  assert.equal(counts.questions, levelCount * 10);
  assert.equal(counts.distinctPrompts, levelCount * 10);
  assert.equal(counts.written, levelCount * 3);
  assert.equal(counts.numeric, phaseOne ? 60 : 103);
  assert.equal(counts.randomizedQuestions, levelCount * 4);
  assert.equal(counts.randomizedPermutations, levelCount * 4 * 128);
  assert.equal(counts.orderingMatchingPermutations, levelCount * 2 * 32);
  assert.equal(counts.distractors, levelCount * 4 * 4);
  assert.equal(counts.finalWrong, levelCount * 10);
  const tests = {};
  for (const type of Object.keys(staticPositions)) {
    if (phaseOne)
      assert.deepEqual(
        staticPositions[type],
        type === "scenario" ? [55, 57, 56, 55, 53] : [57, 54, 54, 55, 56],
      );
    else assert.ok(Math.max(...staticPositions[type]) - Math.min(...staticPositions[type]) <= 3);
    const aggregate = runtimePositions[type],
      chi = chiSquare(aggregate);
    assert.ok(chi < 25);
    for (const skill of bySkill.values()) {
      assert.ok(Math.max(...skill[type]) - Math.min(...skill[type]) <= 5);
    }
    tests[type] = {
      stored: staticPositions[type],
      runtime: aggregate,
      chiSquare: Number(chi.toFixed(3)),
    };
  }
  const report = {
    status: "PASS",
    digest,
    counts,
    formats,
    randomization: tests,
    distinctLevelFormatOrders: patterns.size,
    mostCommonFormatOrderCount: Math.max(...patterns.values()),
    perSkillStaticBalance: "PASS",
    writtenPolicy:
      "Approved authored aliases and normalization; partials, unapproved typos and punctuation are not silently accepted. No semantic fuzzy scoring.",
    noPrivateContentLogged: true,
  };
  writeFileSync(process.env.QA_STRESS_REPORT, JSON.stringify(report));
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(
    "Actual-bank content stress failed",
    caseNo,
    stage,
    error?.name,
    error?.stack?.match(/actual-level-practice-stress\.mjs:\d+:\d+/g)?.slice(0, 2),
  );
  process.exitCode = 1;
}
