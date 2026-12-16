import { describe, expect, it } from "vitest";
import {
  aggregateModuleCredits,
  exactChoiceScore,
  numericMatches,
  rubricPoints,
} from "./module-scoring-v2.js";

describe("V2 scoring, isolated from live V1", () => {
  it("scores unordered exact multi-select and rejects forged or duplicate options", () => {
    const options = ["a", "b", "c", "d"];
    expect(exactChoiceScore(["b", "a"], ["a", "b"], options, 2)).toBe(10);
    expect(exactChoiceScore(["a"], ["a", "b"], options, 2)).toBe(0);
    expect(() => exactChoiceScore(["a", "a"], ["a", "b"], options, 2)).toThrow();
    expect(() => exactChoiceScore(["x"], ["a"], options, 1)).toThrow();
  });
  it("uses exact decimal arithmetic, units and inclusive tolerance", () => {
    const rule = { expected: "120.00", tolerance: "0.05", unit: "PKR", places: 2 };
    expect(numericMatches({ value: "120.05", unit: "PKR" }, rule)).toBe(true);
    expect(numericMatches({ value: "119.94", unit: "PKR" }, rule)).toBe(false);
    expect(numericMatches({ value: "120", unit: "USD" }, rule)).toBe(false);
    expect(() => numericMatches({ value: "1e2", unit: "PKR" }, rule)).toThrow();
  });
  it("computes rubric score server-side and rejects malformed criteria", () => {
    const scores = {
      accuracy: 5,
      reasoning: 4,
      completeness: 3,
      practical_relevance: 4,
      clarity: 2,
    };
    expect(rubricPoints(scores)).toBe(18);
    expect(() => rubricPoints({ ...scores, clarity: 6 })).toThrow();
    expect(() => rubricPoints({ ...scores, clarity: 2.5 })).toThrow();
    const extraScores = { ...scores, extra: 1 };
    expect(() => rubricPoints(extraScores)).toThrow();
  });
  it("never sums partial retry marks and preserves first/latest/best", () => {
    const items = [{ itemVersionId: "x", maxPoints: 25 }] as const;
    const result = aggregateModuleCredits(items, [
      { id: "a", itemVersionId: "x", ordinal: 1, status: "settled", points: 12 },
      { id: "b", itemVersionId: "x", ordinal: 2, status: "settled", points: 18 },
    ]);
    expect(result.earned).toBe(18);
    expect(result.credits["x"]).toEqual({ first: 12, latest: 18, best: 18 });
    expect(result.passed).toBe(true);
  });
  it("keeps pending evaluation separate from zero and rejects duplicate attempts", () => {
    const items = [{ itemVersionId: "x", maxPoints: 25 }] as const;
    const attempt = {
      id: "a",
      itemVersionId: "x",
      ordinal: 1,
      status: "pending",
      points: null,
    } as const;
    expect(aggregateModuleCredits(items, [attempt]).passed).toBeNull();
    expect(aggregateModuleCredits(items, [attempt]).pendingCount).toBe(1);
    expect(() => aggregateModuleCredits(items, [attempt, attempt])).toThrow();
  });
  it("honors 104 versus 105 points for a frozen 150-point assessment", () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      itemVersionId: String(i),
      maxPoints: (i < 10 ? 10 : 25) as 10 | 25,
    }));
    const attempts = (last: number) =>
      items.map((item, index) => ({
        id: "attempt-" + index,
        itemVersionId: item.itemVersionId,
        ordinal: 1,
        status: "settled" as const,
        points: index < 8 ? 10 : index < 10 ? 0 : index === 10 ? 20 : last,
      }));
    expect(aggregateModuleCredits(items, attempts(4)).passed).toBe(false);
    expect(aggregateModuleCredits(items, attempts(5)).passed).toBe(true);
  });
});
