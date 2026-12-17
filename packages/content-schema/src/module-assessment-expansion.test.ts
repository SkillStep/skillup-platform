import { describe, expect, it } from "vitest";
import {
  ExpansionPrivateBankSchema,
  ExpansionPublicItemSchema,
} from "./module-assessment-expansion.js";

// Synthetic contract fixture only; never copy real answer banks into the public repo.
const fixture = () => ({
  schemaVersion: 3,
  policyVersion: "expansion-daily-v1",
  status: "unapproved_editorial_draft",
  courseSlug: "synthetic-course",
  moduleVersionId: "synthetic-module",
  objectiveIds: ["obj"],
  slots: [
    ...[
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
    ].map((category, index) => ({
      slotId: "slot-" + index,
      variants: Array.from({ length: 3 }, (_, v) => ({
        item: {
          id: "item-" + index + "-" + v,
          versionId: "version-" + index + "-" + v,
          objectiveIds: ["obj"],
          difficulty: index < 2 ? "beginner" : index < 7 ? "intermediate" : "advanced",
          prompt: "Synthetic scenario for contract test " + index + " variant " + v,
          sourceReference: "Synthetic fixture",
          type: "choice",
          category,
          points: 10,
          options: ["a", "b", "c", "d"].map((id) => ({ id, label: "Synthetic option " + id })),
          selectionLimit: category === "multi_select" ? 2 : 1,
        },
        evaluatorVersion: "synthetic-eval",
        evaluation: {
          type: "choice",
          correctOptionKeys: category === "multi_select" ? ["a", "b"] : ["a"],
        },
        hint: "Review the synthetic concept.",
        explanation: "Synthetic test rationale.",
        distractorRationales: {
          a: "Fixture reason A",
          b: "Fixture reason B",
          c: "Fixture reason C",
          d: "Fixture reason D",
        },
      })),
    })),
    ...[0, 1].map((i) => ({
      slotId: "written-" + i,
      variants: [
        {
          item: {
            id: "written-" + i,
            versionId: "written-v-" + i,
            objectiveIds: ["obj"],
            difficulty: "advanced",
            prompt: "Synthetic written task " + i,
            sourceReference: "Synthetic fixture",
            type: "written",
            points: 25,
            rubricVersionId: "rubric-v",
            maxLength: 2000,
          },
          evaluatorVersion: "synthetic-eval",
          evaluation: {
            type: "written",
            rubricVersionId: "rubric-v",
            criteria: [
              "accuracy",
              "reasoning",
              "completeness",
              "practical_relevance",
              "clarity",
            ].map((key) => ({
              key,
              anchors: Array.from({ length: 6 }, (_, n) => "Fixture anchor " + n),
            })),
            reference: "Synthetic reference response.",
          },
          hint: null,
          explanation: "Synthetic rubric rationale.",
          distractorRationales: {},
        },
      ],
    })),
  ],
});

describe("expansion private bank", () => {
  it("counts logical slots separately from alternatives", () => {
    const result = ExpansionPrivateBankSchema.parse(fixture());
    expect(result.slots).toHaveLength(12);
    expect(result.slots.reduce((n, s) => n + s.variants.length, 0)).toBe(32);
  });
  it("rejects missing retry alternatives and duplicate prompts", () => {
    const f = fixture();
    const first = f.slots[0];
    if (!first) throw new Error("fixture");
    const short = { ...first, variants: first.variants.slice(0, 2) };
    expect(
      ExpansionPrivateBankSchema.safeParse({ ...f, slots: [short, ...f.slots.slice(1)] }).success,
    ).toBe(false);
    expect(
      ExpansionPrivateBankSchema.safeParse({
        ...f,
        slots: [{ ...first, variants: Array(3).fill(first.variants[0]) }, ...f.slots.slice(1)],
      }).success,
    ).toBe(false);
  });
  it("rejects unknown keys and incompatible alternative difficulty", () => {
    const f = fixture();
    const first = f.slots[0];
    const v = first?.variants[0];
    if (!first || !v) throw new Error("fixture");
    const invalid = {
      ...first,
      variants: [
        { ...v, evaluation: { type: "choice", correctOptionKeys: ["unknown"] } },
        ...first.variants.slice(1),
      ],
    };
    expect(
      ExpansionPrivateBankSchema.safeParse({ ...f, slots: [invalid, ...f.slots.slice(1)] }).success,
    ).toBe(false);
    const mismatch = {
      ...first,
      variants: [{ ...v, item: { ...v.item, difficulty: "advanced" } }, ...first.variants.slice(1)],
    };
    expect(
      ExpansionPrivateBankSchema.safeParse({ ...f, slots: [mismatch, ...f.slots.slice(1)] })
        .success,
    ).toBe(false);
    expect(
      ExpansionPublicItemSchema.safeParse({ ...v.item, correctOptionKeys: ["a"] }).success,
    ).toBe(false);
  });
});
