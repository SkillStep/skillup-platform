import { describe, expect, it } from "vitest";

import {
  type AssessmentItem,
  canSubmit,
  nextItemIndex,
  toggleChoice,
} from "./v2-assessment-model";

const choice: AssessmentItem = {
  itemId: "synthetic",
  ordinal: 0,
  prompt: "Synthetic assessment prompt",
  points: 10,
  attemptsUsed: 0,
  bestPoints: null,
  pending: false,
  type: "choice",
  options: ["a", "b", "c", "d"].map((id) => ({ id, label: id })),
  selectionLimit: 2,
};

describe("V2 learner assessment model", () => {
  it("limits choice selection and rejects forged, duplicate or excessive options", () => {
    expect(toggleChoice(["a", "b"], "c", 2)).toEqual(["a", "b"]);
    expect(toggleChoice(["a"], "b", 1)).toEqual(["b"]);
    expect(toggleChoice(["a"], "a", 1)).toEqual([]);
    expect(canSubmit(choice, { type: "choice", selected: ["a", "b"] })).toBe(true);
    expect(canSubmit(choice, { type: "choice", selected: ["a", "a"] })).toBe(false);
    expect(canSubmit(choice, { type: "choice", selected: ["unknown"] })).toBe(false);
  });

  it("does not allow pending or exhausted items to submit again", () => {
    const answer = { type: "choice" as const, selected: ["a"] };
    expect(canSubmit({ ...choice, pending: true }, answer)).toBe(false);
    expect(canSubmit({ ...choice, attemptsUsed: 20 }, answer)).toBe(false);
  });

  it("resumes unanswered items before reviewing pending evaluations", () => {
    const pending = { ...choice, attemptsUsed: 1, pending: true };
    expect(nextItemIndex([pending, choice])).toBe(1);
    expect(nextItemIndex([{ ...choice, attemptsUsed: 1 }, pending])).toBe(1);
  });

  it("validates numeric syntax and written length", () => {
    const numeric = { ...choice, type: "numeric" as const, unit: "PKR" };
    expect(canSubmit(numeric, { type: "numeric", value: "12.50", unit: "PKR" })).toBe(true);
    expect(canSubmit(numeric, { type: "numeric", value: "1e3", unit: "PKR" })).toBe(false);
    const written = { ...choice, type: "written" as const, maxLength: 100 };
    expect(canSubmit(written, { type: "written", value: "   " })).toBe(false);
    expect(canSubmit(written, { type: "written", value: "x".repeat(101) })).toBe(false);
  });
});
