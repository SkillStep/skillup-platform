import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { marketing, writeSyntheticPilot } from "./v2-private-pilot-fixture.mjs";
import { prepareV2DraftImport, rehearseV2DraftImport } from "./v2-private-draft-import.mjs";
import { validateV2PrivatePilot } from "./validate-v2-private-pilot.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "skillup-v2-pilot-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeSyntheticPilot(root);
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
