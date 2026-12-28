import { createHash } from "node:crypto";
import type { PublicChallenge } from "@skillup/content-schema";
import type { ChallengeResponse } from "./index.js";

export const LEVEL_PRACTICE_POLICY = "level_practice_v1";

export class LevelPracticeError extends Error {
  constructor(readonly kind: "configuration" | "response") {
    super(
      kind === "configuration"
        ? "This practice question is temporarily unavailable."
        : "Check your response and try again.",
    );
    this.name = "LevelPracticeError";
  }
}
function configured(condition: unknown): asserts condition {
  if (!condition) throw new LevelPracticeError("configuration");
}
function validResponse(condition: unknown): asserts condition {
  if (!condition) throw new LevelPracticeError("response");
}
type Option = Readonly<{ key: string; label: string }>;
type Pair = Readonly<{ leftKey: string; rightKey: string }>;
type Numeric = Readonly<{ value: number; tolerance: number }>;
type TextRule = Readonly<{ acceptedAnswers: readonly string[]; caseSensitive: boolean }>;
function normalized(value: string, caseSensitive = false): string {
  const text = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
  return caseSensitive ? text : text.toLocaleLowerCase("en-US");
}
function object(value: unknown): Record<string, unknown> {
  configured(value !== null && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function strings(value: unknown): string[] {
  configured(
    Array.isArray(value) &&
      value.length > 0 &&
      value.every((item) => typeof item === "string" && item.trim().length > 0),
  );
  return value as string[];
}
function unique(entries: readonly string[]): boolean {
  return new Set(entries).size === entries.length;
}
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && unique(a) && unique(b) && a.every((key) => b.includes(key));
}
function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}
function checkOptions(options: readonly Option[], count?: number): string[] {
  const keys = options.map((option) => option.key);
  configured(options.length >= 2 && (count === undefined || options.length === count));
  configured(
    unique(keys) &&
      unique(options.map((option) => normalized(option.label))) &&
      options.every((option) => option.label.trim().length > 0),
  );
  return keys;
}
function label(options: readonly Option[], key: string): string {
  const match = options.find((option) => option.key === key);
  configured(match !== undefined);
  return match.label;
}
function readPairs(value: unknown): Pair[] {
  configured(Array.isArray(value) && value.length >= 2);
  return value.map((entry) => {
    const pair = object(entry);
    configured(typeof pair["leftKey"] === "string" && typeof pair["rightKey"] === "string");
    return { leftKey: pair["leftKey"], rightKey: pair["rightKey"] };
  });
}
function textRule(evaluation: Record<string, unknown>): TextRule | Numeric {
  if (evaluation["numeric"] !== undefined) {
    configured(evaluation["acceptedAnswers"] === undefined);
    const rule = object(evaluation["numeric"]);
    const { value, tolerance } = rule;
    configured(
      typeof value === "number" &&
        Number.isFinite(value) &&
        typeof tolerance === "number" &&
        Number.isFinite(tolerance) &&
        tolerance >= 0,
    );
    return { value, tolerance };
  }
  const acceptedAnswers = strings(evaluation["acceptedAnswers"]);
  const caseSensitive = evaluation["caseSensitive"] === true;
  configured(
    evaluation["caseSensitive"] === undefined || typeof evaluation["caseSensitive"] === "boolean",
  );
  configured(
    acceptedAnswers.length <= 20 && acceptedAnswers.every((answer) => answer.length <= 500),
  );
  configured(unique(acceptedAnswers.map((answer) => normalized(answer, caseSensitive))));
  return { acceptedAnswers, caseSensitive };
}
function textMatches(value: string, rule: TextRule | Numeric): boolean {
  if ("value" in rule) {
    // A whole decimal only: no executable expressions, keyword matching or trailing text.
    const text = normalized(value);
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(text)) return false;
    const number = Number(text);
    return (
      Number.isFinite(number) &&
      Math.abs(number - rule.value) <=
        rule.tolerance + Number.EPSILON * Math.max(1, Math.abs(rule.value)) * 4
    );
  }
  return rule.acceptedAnswers.some(
    (answer) => normalized(answer, rule.caseSensitive) === normalized(value, rule.caseSensitive),
  );
}
type Score = Readonly<{ correct: boolean; expectedAnswer: string }>;

export function evaluateLevelPractice(
  challenge: PublicChallenge,
  evaluation: Record<string, unknown>,
  response: ChallengeResponse,
): Score {
  configured(
    evaluation["policy"] === LEVEL_PRACTICE_POLICY && evaluation["type"] === challenge.type,
  );
  validResponse(response.type === challenge.type);
  switch (challenge.type) {
    case "multiple_choice":
    case "scenario": {
      const keys = checkOptions(challenge.options, 5);
      if (challenge.type === "multiple_choice") configured(challenge.selectionLimit === 1);
      const correct = strings(evaluation["correctOptionKeys"]);
      configured(correct.length === 1 && keys.includes(correct[0] ?? ""));
      validResponse(response.type === "multiple_choice" || response.type === "scenario");
      validResponse(
        response.selectedOptionKeys.length === 1 &&
          keys.includes(response.selectedOptionKeys[0] ?? ""),
      );
      return {
        correct: sameSet(response.selectedOptionKeys, correct),
        expectedAnswer: label(challenge.options, correct[0] ?? ""),
      };
    }
    case "true_false": {
      const keys = checkOptions(challenge.options, 2);
      const correct = evaluation["correctOptionKey"];
      configured(typeof correct === "string" && keys.includes(correct));
      validResponse(response.type === "true_false" && keys.includes(response.selectedOptionKey));
      return {
        correct: response.selectedOptionKey === correct,
        expectedAnswer: label(challenge.options, correct),
      };
    }
    case "ordering": {
      const keys = checkOptions(challenge.options);
      const primary = strings(evaluation["correctOrder"]);
      const alternatives = evaluation["alternativeOrders"] ?? [];
      configured(Array.isArray(alternatives) && alternatives.length <= 10);
      const orders = [primary, ...alternatives.map(strings)];
      configured(orders.every((order) => sameSet(keys, order)));
      validResponse(response.type === "ordering" && sameSet(keys, response.orderedOptionKeys));
      return {
        correct: orders.some((order) => sameSequence(order, response.orderedOptionKeys)),
        expectedAnswer: primary.map((key) => label(challenge.options, key)).join(" → "),
      };
    }
    case "matching": {
      const left = checkOptions(challenge.left);
      const right = checkOptions(challenge.right);
      const correct = readPairs(evaluation["correctPairs"]);
      const validPairs = (pairs: readonly Pair[]) =>
        sameSet(
          left,
          pairs.map((pair) => pair.leftKey),
        ) &&
        sameSet(
          right,
          pairs.map((pair) => pair.rightKey),
        );
      configured(validPairs(correct));
      validResponse(response.type === "matching" && validPairs(response.matches));
      return {
        correct: response.matches.every((pair) =>
          correct.some(
            (answer) => answer.leftKey === pair.leftKey && answer.rightKey === pair.rightKey,
          ),
        ),
        expectedAnswer: correct
          .map(
            (pair) =>
              `${label(challenge.left, pair.leftKey)} → ${label(challenge.right, pair.rightKey)}`,
          )
          .join("; "),
      };
    }
    case "fill_blank":
    case "short_response": {
      const rule = textRule(evaluation);
      validResponse(
        (response.type === "fill_blank" || response.type === "short_response") &&
          response.value.trim().length > 0 &&
          response.value.length <= challenge.maxLength,
      );
      return {
        correct: textMatches(response.value, rule),
        expectedAnswer: "value" in rule ? String(rule.value) : (rule.acceptedAnswers[0] ?? ""),
      };
    }
  }
}

/** Reasonably uniform deterministic per-session permutation, keyed by stable identifiers.
 * No answer/evaluation is used to derive the presentation order. Only opted-in practice
 * versions use it. Retry, reload and other devices see the same order for that session.
 */
export function shuffleLevelPractice(
  challenge: PublicChallenge,
  sessionId: string,
): PublicChallenge {
  function permute<T extends { readonly key: string }>(options: readonly T[], domain: string): T[] {
    const fingerprint = (key: string) =>
      createHash("sha256")
        .update(
          JSON.stringify([LEVEL_PRACTICE_POLICY, sessionId, challenge.versionId, domain, key]),
        )
        .digest("hex");
    return [...options].sort(
      (a, b) => fingerprint(a.key).localeCompare(fingerprint(b.key)) || a.key.localeCompare(b.key),
    );
  }
  switch (challenge.type) {
    case "multiple_choice":
    case "scenario":
    case "ordering":
      return { ...challenge, options: permute(challenge.options, challenge.type) };
    case "matching":
      return { ...challenge, right: permute(challenge.right, "matching-targets") };
    default:
      return challenge;
  }
}
