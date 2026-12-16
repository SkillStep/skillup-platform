import { describe, expect, it } from "vitest";
import { ModuleAssessmentV2Schema } from "./module-assessment-v2.js";

const fixture = () => ({
  schemaVersion: 2,
  assessmentVersionId: "synthetic-assessment",
  moduleVersionId: "synthetic-module",
  curriculumVersionId: "synthetic-curriculum",
  policyVersionId: "synthetic-policy",
  objectiveIds: ["objective"],
  passPercent: 70,
  items: [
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
      id: "item-" + index,
      versionId: "version-" + index,
      objectiveIds: ["objective"],
      difficulty: "intermediate",
      prompt: "Synthetic assessment scenario number " + index,
      sourceReference: "Synthetic fixture, not production material",
      type: "choice",
      category,
      points: 10,
      options: ["a", "b", "c", "d"].map((id) => ({ id, label: "Synthetic option " + id })),
      selectionLimit: category === "multi_select" ? 2 : 1,
    })),
    {
      id: "numeric",
      versionId: "numeric-v",
      objectiveIds: ["objective"],
      difficulty: "advanced",
      prompt: "Synthetic numerical task",
      sourceReference: "Synthetic fixture",
      type: "numeric",
      points: 25,
      unit: "PKR",
    },
    {
      id: "written",
      versionId: "written-v",
      objectiveIds: ["objective"],
      difficulty: "advanced",
      prompt: "Synthetic written response task",
      sourceReference: "Synthetic fixture",
      type: "written",
      points: 25,
      rubricVersionId: "rubric-v",
      maxLength: 2000,
    },
  ],
});

describe("isolated V2 assessment contract", () => {
  it("accepts a minimum 10+2 module and computes its item points", () => {
    const result = ModuleAssessmentV2Schema.parse(fixture());
    expect(result.items.reduce((total, item) => total + item.points, 0)).toBe(150);
  });
  it("rejects incomplete or duplicate items", () => {
    const f = fixture();
    expect(ModuleAssessmentV2Schema.safeParse({ ...f, items: f.items.slice(1) }).success).toBe(
      false,
    );
    expect(
      ModuleAssessmentV2Schema.safeParse({ ...f, items: [...f.items, f.items[0]] }).success,
    ).toBe(false);
  });
  it("rejects private evaluator fields on the public DTO", () => {
    const f = fixture();
    expect(
      ModuleAssessmentV2Schema.safeParse({
        ...f,
        items: [{ ...f.items[0], privateEvaluation: { correct: "a" } }, ...f.items.slice(1)],
      }).success,
    ).toBe(false);
  });
  it("rejects unsupported pass policy or objective", () => {
    const f = fixture();
    expect(ModuleAssessmentV2Schema.safeParse({ ...f, passPercent: 80 }).success).toBe(false);
    expect(ModuleAssessmentV2Schema.safeParse({ ...f, objectiveIds: ["other"] }).success).toBe(
      false,
    );
  });
});
