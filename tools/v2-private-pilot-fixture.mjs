import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const marketing = "campaign-metrics-budget-decisions";
export const interview = "evidence-based-star-answers";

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

export function writeSyntheticPilot(root) {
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
}
