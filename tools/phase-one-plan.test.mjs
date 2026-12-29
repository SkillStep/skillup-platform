import assert from "node:assert/strict";
import { test } from "node:test";
import { loadBank, phaseOnePlan } from "./level-practice-scope.mjs";
import { stableId } from "./level-practice-preflight.mjs";
const root = process.env.LEVEL_PRACTICE_PRIVATE_BANK;
const { levels } = loadBank(root, true);
const rows = levels.map((l) => ({
  level_id: l.levelId,
  level_version_id: stableId("old", l.levelId),
  lesson_version_id: stableId("lesson", l.moduleId),
  skill_slug: l.skill,
  module_id: l.moduleId,
  level_title: l.levelTitle,
  locale: "en",
  level_content_version: 1,
  max_version: 1,
  max_challenge_sort_order: 2,
  duplicate_published_versions: 0,
  challenge_count: 3,
  max_points: 30,
  active_requirement_count: 1,
  progress_count: 17,
  objectives: [
    { id: stableId("objective", l.levelId), code: "TEST", statement: "Disposable binding" },
  ],
}));
test("six-skill plan can only stage successors and preserves the source records", () => {
  const original = structuredClone(rows);
  const plan = phaseOnePlan(root, rows);
  assert.equal(plan.questionCount, 1380);
  assert.equal(plan.publicationAllowed, false);
  assert.ok(
    plan.plans.every(
      (l) =>
        l.newVersion === 2 &&
        l.historicalProgressCount === 17 &&
        l.questions[0].sortOrder === 3 &&
        l.certificateCutoverBlocked,
    ),
  );
  assert.deepEqual(rows, original);
});
test("missing, duplicate, wrong course, unpinned and ambiguous bindings fail closed", () => {
  for (const patch of [
    { level_id: rows[1].level_id },
    { level_version_id: rows[1].level_version_id },
    { skill_slug: "applied-ai-workflows" },
    { objectives: [] },
    { active_requirement_count: 0 },
    { duplicate_published_versions: 1 },
    { module_id: stableId("wrong") },
  ])
    assert.throws(() => phaseOnePlan(root, [{ ...rows[0], ...patch }, ...rows.slice(1)]));
  assert.throws(() => phaseOnePlan(root, rows.slice(1)));
});
