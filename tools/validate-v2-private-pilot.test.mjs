import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareV2DraftImport, rehearseV2DraftImport } from "./v2-private-draft-import.mjs";
import { validateV2PrivatePilot } from "./validate-v2-private-pilot.mjs";

const marketing = "campaign-metrics-budget-decisions";
const interview = "evidence-based-star-answers";

function bank(course, module, numeric) {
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
  const common = {
    objectiveIds: ["obj"],
    sourceReference: "Synthetic test fixture only",
    difficulty: "advanced",
  };
  const choices = categories.map((category, index) => ({
    ...common,
    id: module + "-choice-" + index,
    prompt: "Synthetic scenario only " + module + " " + index,
    type: "choice",
    category,
    difficulty: index < 2 ? "beginner" : index < 7 ? "intermediate" : "advanced",
    points: 10,
    options: ["a", "b", "c", "d"].map((id) => ({ id, label: "Synthetic option " + id })),
    selectionLimit: category === "multi_select" ? 2 : 1,
    privateEvaluation: {
      correctOptionKeys: category === "multi_select" ? ["a", "b"] : ["a"],
      rationales: Object.fromEntries(
        ["a", "b", "c", "d"].map((id) => [id, "Synthetic rationale for " + id]),
      ),
    },
  }));
  const written = (index) => ({
    ...common,
    id: module + "-written-" + index,
    prompt: "Synthetic written scenario only " + module + " " + index,
    type: "written",
    maxLength: 1000,
    points: 25,
    privateEvaluation: {
      rubricVersionId: "synthetic-rubric",
      anchors: Object.fromEntries(
        ["accuracy", "reasoning", "completeness", "practical_relevance", "clarity"].map((key) => [
          key,
          ["0: no evidence", "3: partial evidence", "5: full evidence"],
        ]),
      ),
      reference: "Synthetic answer reference, not production material.",
    },
  });
  return {
    schemaVersion: 2,
    status: "unapproved_editorial_draft",
    publicationAllowed: false,
    courseSlug: course,
    moduleSlug: module,
    version: "synthetic-v2",
    source: "Synthetic test fixture only, not published",
    briefing: "Synthetic learning material for testing",
    workedExample: "Synthetic worked example for testing",
    objectives: [{ id: "obj", outcome: "Synthetic objective" }],
    scoring: { modulePassPercent: 70, maximum: 150, policyStatus: "proposed" },
    items: [
      ...choices,
      numeric
        ? {
            ...common,
            id: module + "-numeric",
            prompt: "Synthetic numeric scenario only " + module,
            type: "numeric",
            points: 25,
            unit: "PKR",
            privateEvaluation: {
              expected: "12.00",
              tolerance: "0.01",
              places: 2,
              unit: "PKR",
              marking: "Synthetic marking rule",
            },
          }
        : written(1),
      written(2),
    ],
  };
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "skillup-v2-pilot-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [course, module, numeric] of [
    ["digital-marketing-foundations", marketing, true],
    ["interview-workplace-communication", interview, false],
  ]) {
    writeFileSync(
      join(root, module + ".draft.json"),
      JSON.stringify(bank(course, module, numeric)),
      { mode: 0o600 },
    );
  }
  return root;
}

function change(root, fn) {
  const path = join(root, marketing + ".draft.json");
  const draft = JSON.parse(readFileSync(path, "utf8"));
  fn(draft);
  writeFileSync(path, JSON.stringify(draft));
}

test("accepts two synthetic private drafts, emits no contents", (t) => {
  const result = validateV2PrivatePilot(fixture(t));
  assert.equal(result.items, 24);
  assert.equal(result.publicationAllowed, false);
  assert.equal(result.modules.length, 2);
  assert.doesNotMatch(
    JSON.stringify(result),
    /Synthetic option|correctOptionKeys|Synthetic answer/,
  );
});

test("rejects count, public status, duplicate options and unknown objective", (t) => {
  for (const mutate of [
    (draft) => draft.items.pop(),
    (draft) => {
      draft.publicationAllowed = true;
    },
    (draft) => {
      draft.items[0].options[1].label = draft.items[0].options[0].label;
    },
    (draft) => {
      draft.items[0].objectiveIds = ["unknown"];
    },
  ]) {
    const root = fixture(t);
    change(root, mutate);
    assert.throws(() => validateV2PrivatePilot(root), /V2 private draft validation/);
  }
});

test("rejects invalid keys, missing rubric and decimal precision", (t) => {
  for (const mutate of [
    (draft) => {
      draft.items[0].privateEvaluation.correctOptionKeys = ["unknown"];
    },
    (draft) => {
      delete draft.items[11].privateEvaluation.anchors.accuracy;
    },
    (draft) => {
      draft.items[10].privateEvaluation.tolerance = "0.001";
    },
  ]) {
    const root = fixture(t);
    change(root, mutate);
    assert.throws(() => validateV2PrivatePilot(root));
  }
});

test("rejects nonprivate and symlinked files", (t) => {
  const root = fixture(t);
  const path = join(root, marketing + ".draft.json");
  chmodSync(path, 0o644);
  assert.throws(() => validateV2PrivatePilot(root));
  const second = fixture(t);
  const secondPath = join(second, marketing + ".draft.json");
  rmSync(secondPath);
  symlinkSync(path, secondPath);
  assert.throws(() => validateV2PrivatePilot(second));
});

function mappings(root) {
  return validateV2PrivatePilot(root).modules.map((entry, index) => ({
    courseSlug: entry.course,
    moduleSlug: entry.module,
    privateFileSha256: entry.privateFileSha256,
    moduleVersionId: `e8007c13-8e30-432e-91b4-${String(index).padStart(12, "0")}`,
    version: 1,
  }));
}

test("draft import binds file digest and separates learner fields from private evaluation", (t) => {
  const root = fixture(t);
  const bound = mappings(root);
  const plan = prepareV2DraftImport(root, bound);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].items.length, 12);
  assert.deepEqual(plan, prepareV2DraftImport(root, bound));
  for (const entry of plan) {
    for (const item of entry.items) {
      assert.doesNotMatch(
        JSON.stringify(item.publicPayload),
        /privateEvaluation|correctOptionKeys|rationales|Synthetic answer reference/,
      );
      assert.ok(item.privateEvaluation);
    }
  }
  change(root, (draft) => {
    draft.briefing += " updated";
  });
  assert.throws(() => prepareV2DraftImport(root, bound), /import rejected/);
});

test("import rehearsal cannot write to a nonisolated database", async (t) => {
  const root = fixture(t);
  const queries = [];
  const client = {
    async query(sql) {
      queries.push(sql);
      return { rows: [{ name: "production" }] };
    },
  };
  await assert.rejects(rehearseV2DraftImport(client, root, mappings(root)), /import rejected/);
  assert.ok(queries.every((sql) => sql === "select current_database() as name"));
});
