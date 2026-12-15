import { describe, expect, it } from "vitest";
import {
  expansionCourseScore,
  expansionModuleScore,
  matchingScore,
  mayRestartAt,
  nextPktMidnight,
  objectiveOutcome,
  orderingScore,
} from "./module-scoring-expansion.js";

describe("isolated expansion rules", () => {
  it("computes next midnight from server PKT, including the boundary", () => {
    const before = new Date("2026-12-14T18:59:59.999Z");
    const at = new Date("2026-12-14T19:00:00.000Z");
    expect(nextPktMidnight(before).toISOString()).toBe(at.toISOString());
    expect(nextPktMidnight(at).toISOString()).toBe("2026-12-15T19:00:00.000Z");
    expect(mayRestartAt(at.toISOString(), before)).toBe(false);
    expect(mayRestartAt(at.toISOString(), at)).toBe(true);
    expect(objectiveOutcome(0, false, before)).toEqual({ state: "retry", attemptsUsed: 1 });
    expect(objectiveOutcome(1, true, before)).toEqual({ state: "credited", attemptsUsed: 2 });
    expect(objectiveOutcome(1, false, before)).toEqual({
      state: "locked",
      attemptsUsed: 2,
      unlockAt: at.toISOString(),
    });
    expect(() => objectiveOutcome(2 as 1, false, before)).toThrow();
  });

  it("scores exact permutations and rejects forged or duplicate answers", () => {
    const keys = ["a", "b", "c"];
    expect(orderingScore(keys, keys, keys)).toBe(10);
    expect(orderingScore(["b", "a", "c"], keys, keys)).toBe(0);
    expect(() => orderingScore(["a", "a", "c"], keys, keys)).toThrow();
    const pairs = keys.map((leftKey) => ({ leftKey, rightKey: leftKey }));
    expect(matchingScore([...pairs].reverse(), pairs, keys, keys)).toBe(10);
    expect(() => matchingScore(pairs.slice(1), pairs, keys, keys)).toThrow();
    expect(
      matchingScore(
        [
          { leftKey: "a", rightKey: "b" },
          { leftKey: "b", rightKey: "a" },
          { leftKey: "c", rightKey: "c" },
        ],
        pairs,
        keys,
        keys,
      ),
    ).toBe(0);
  });

  it("normalizes exact pass boundaries, pending work and duplicate slots", () => {
    const slots = Array.from({ length: 12 }, (_, i) => ({
      slotId: String(i),
      maxPoints: (i < 10 ? 10 : 25) as 10 | 25,
    }));
    const result = (last: number | null) =>
      expansionModuleScore(
        slots,
        slots.map((slot, i) => ({
          slotId: slot.slotId,
          points: i < 8 ? 10 : i < 10 ? 0 : i === 10 ? 20 : last,
        })),
      );
    expect(result(4)).toMatchObject({ earned: 104, maximum: 150, passed: false });
    expect(result(5)).toMatchObject({ earned: 105, scoreOutOf100: 70, passed: true });
    expect(result(null)).toMatchObject({ complete: false, passed: null });
    expect(expansionCourseScore(Array(6).fill(result(5)))).toEqual({ score: 70, passed: true });
    expect(expansionCourseScore([result(4), ...Array(5).fill(result(5))])).toMatchObject({
      passed: false,
    });
    expect(() => expansionCourseScore(Array(5).fill(result(5)))).toThrow();
    for (const points of [-1, 26, 2.5, Number.NaN]) {
      expect(() => result(points)).toThrow();
    }
    expect(expansionCourseScore(Array(6).fill(result(null)))).toEqual({
      score: null,
      passed: null,
    });
    expect(() =>
      expansionModuleScore(slots, [
        { slotId: "0", points: 10 },
        { slotId: "0", points: 10 },
      ]),
    ).toThrow();
  });
});
