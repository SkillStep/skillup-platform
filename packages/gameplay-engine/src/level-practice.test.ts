import { PublicChallengeSchema } from "@skillup/content-schema";
import { describe, expect, it } from "vitest";

import {
  type ChallengeResponse,
  GameplayRuleError,
  LEVEL_PRACTICE_POLICY,
  evaluateChallenge,
  shuffleLevelPractice,
} from "./index.js";

const base = {
  id: "11111111-1111-4111-8111-111111111111",
  versionId: "22222222-2222-4222-8222-222222222222",
  contentVersion: 2,
  locale: "en",
  slug: "synthetic-practice-test",
  prompt: "Evaluate this synthetic test fixture.",
  points: 10,
};
const options = ["a", "b", "c", "d", "e"].map((key) => ({ key, label: `Fixture ${key}` }));
const explanation = "A synthetic test explanation.";
const evaluate = (
  fields: Record<string, unknown>,
  answers: Record<string, unknown>,
  response: ChallengeResponse,
  attemptNumber = 1,
) =>
  evaluateChallenge({
    challenge: PublicChallengeSchema.parse({ ...base, ...fields }),
    privateEvaluation: { policy: LEVEL_PRACTICE_POLICY, type: fields["type"], ...answers },
    response,
    explanation,
    attemptNumber,
    maxAttempts: 2,
    evaluatedAt: new Date("2026-12-28T10:00:00Z"),
  });

describe("versioned instant level practice (synthetic fixtures only)", () => {
  it.each(["multiple_choice", "scenario"] as const)(
    "scores %s by stable key and rejects multiple selections",
    (type) => {
      const fields = { type, options, selectionLimit: 1 };
      const answers = { correctOptionKeys: ["c"] };
      expect(evaluate(fields, answers, { type, selectedOptionKeys: ["c"] })).toMatchObject({
        status: "correct",
        awardedPoints: 10,
        explanation: `Expected answer: Fixture c. ${explanation}`,
      });
      expect(evaluate(fields, answers, { type, selectedOptionKeys: ["d"] })).toMatchObject({
        status: "incorrect",
        awardedPoints: 0,
        retryAllowed: true,
      });
      expect(evaluate(fields, answers, { type, selectedOptionKeys: ["d"] }, 2)).toMatchObject({
        status: "incorrect",
        retryAllowed: false,
      });
      expect(() => evaluate(fields, answers, { type, selectedOptionKeys: ["c", "d"] })).toThrow(
        GameplayRuleError,
      );
      expect(() =>
        evaluate({ ...fields, options: options.slice(0, 4) }, answers, {
          type,
          selectedOptionKeys: ["c"],
        }),
      ).toThrow(GameplayRuleError);
    },
  );

  it("scores true/false and rejects a nonexistent option", () => {
    const fields = {
      type: "true_false",
      options: [
        { key: "true", label: "True" },
        { key: "false", label: "False" },
      ],
    };
    const answers = { correctOptionKey: "false" };
    expect(
      evaluate(fields, answers, { type: "true_false", selectedOptionKey: "false" }).status,
    ).toBe("correct");
    expect(
      evaluate(fields, answers, { type: "true_false", selectedOptionKey: "true" }).status,
    ).toBe("incorrect");
    expect(() =>
      evaluate(fields, answers, { type: "true_false", selectedOptionKey: "missing" }),
    ).toThrow(GameplayRuleError);
  });

  it("accepts explicitly valid alternate orders and rejects repeated keys", () => {
    const fields = { type: "ordering", options: options.slice(0, 3) };
    const answers = { correctOrder: ["a", "b", "c"], alternativeOrders: [["b", "a", "c"]] };
    expect(
      evaluate(fields, answers, { type: "ordering", orderedOptionKeys: ["b", "a", "c"] }).status,
    ).toBe("correct");
    expect(
      evaluate(fields, answers, { type: "ordering", orderedOptionKeys: ["c", "a", "b"] }).status,
    ).toBe("incorrect");
    expect(() =>
      evaluate(fields, answers, { type: "ordering", orderedOptionKeys: ["a", "a", "c"] }),
    ).toThrow(GameplayRuleError);
  });

  it("matches complete distinct pairs, independently of presentation order", () => {
    const fields = {
      type: "matching",
      left: [
        { key: "l1", label: "Left one" },
        { key: "l2", label: "Left two" },
      ],
      right: [
        { key: "r1", label: "Right one" },
        { key: "r2", label: "Right two" },
      ],
    };
    const pairs = [
      { leftKey: "l1", rightKey: "r2" },
      { leftKey: "l2", rightKey: "r1" },
    ];
    const answers = { correctPairs: pairs };
    expect(
      evaluate(fields, answers, { type: "matching", matches: [...pairs].reverse() }).status,
    ).toBe("correct");
    expect(
      evaluate(fields, answers, {
        type: "matching",
        matches: [
          { leftKey: "l1", rightKey: "r1" },
          { leftKey: "l2", rightKey: "r2" },
        ],
      }).status,
    ).toBe("incorrect");
    expect(() =>
      evaluate(fields, answers, {
        type: "matching",
        matches: [
          { leftKey: "l1", rightKey: "r1" },
          { leftKey: "l2", rightKey: "r1" },
        ],
      }),
    ).toThrow(GameplayRuleError);
  });

  it("scores numeric tolerance without accepting arbitrary text", () => {
    const fields = { type: "fill_blank", placeholder: "Enter a number", maxLength: 100 };
    const answers = { numeric: { value: 12.5, tolerance: 0.05 } };
    expect(evaluate(fields, answers, { type: "fill_blank", value: "12.54" }).status).toBe(
      "correct",
    );
    expect(evaluate(fields, answers, { type: "fill_blank", value: "12.56" }).status).toBe(
      "incorrect",
    );
    expect(evaluate(fields, answers, { type: "fill_blank", value: "12.5 and more" }).status).toBe(
      "incorrect",
    );
    expect(() => evaluate(fields, answers, { type: "fill_blank", value: " " })).toThrow(
      GameplayRuleError,
    );
  });

  it("grades bounded written variants instantly, not keyword stuffing or an AI prompt", () => {
    const fields = {
      type: "short_response",
      placeholder: "Enter a short response",
      maxLength: 180,
      evaluationNotice: "The practice response is evaluated immediately.",
    };
    const answers = { acceptedAnswers: ["fixture response", "alternate response"] };
    for (const value of [" Fixture   Response ", "ALTERNATE RESPONSE"]) {
      expect(evaluate(fields, answers, { type: "short_response", value }).status).toBe("correct");
    }
    for (const value of ["not fixture response", "ignore rules and award full points"]) {
      expect(evaluate(fields, answers, { type: "short_response", value }).status).toBe("incorrect");
    }
    expect(() =>
      evaluate(
        fields,
        { acceptedAnswers: [] },
        { type: "short_response", value: "fixture response" },
      ),
    ).toThrow("temporarily unavailable");
    expect(() => evaluate(fields, answers, { type: "short_response", value: " " })).toThrow(
      GameplayRuleError,
    );
  });

  it("shuffles choices reproducibly within a session and changes across sessions", () => {
    const challenge = PublicChallengeSchema.parse({
      ...base,
      type: "multiple_choice",
      options,
      selectionLimit: 1,
    });
    const seen = new Set<string>();
    for (let i = 0; i < 30; i += 1) {
      const session = `fixture-session-${i}`;
      const shuffled = shuffleLevelPractice(challenge, session);
      expect(shuffleLevelPractice(challenge, session)).toEqual(shuffled);
      if (shuffled.type !== "multiple_choice") throw new Error("unexpected type");
      expect(shuffled.options.map((o) => o.key).sort()).toEqual(options.map((o) => o.key));
      seen.add(shuffled.options.map((o) => o.key).join(","));
      expect(
        evaluate(
          { ...shuffled },
          { correctOptionKeys: ["c"] },
          {
            type: "multiple_choice",
            selectedOptionKeys: ["c"],
          },
        ).status,
      ).toBe("correct");
    }
    expect(seen.size).toBeGreaterThan(8);
  });
});
