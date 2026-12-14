/** Pure expansion policy. The caller must use authoritative server time and persist
 * transitions atomically; these helpers do not grant access or alter legacy rewards. */
export const EXPANSION_PASS_PERCENT = 70;
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export function nextPktMidnight(now: Date): Date {
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid server time");
  const local = new Date(now.getTime() + PKT_OFFSET_MS);
  local.setUTCHours(24, 0, 0, 0);
  return new Date(local.getTime() - PKT_OFFSET_MS);
}

export type ObjectiveOutcome =
  | Readonly<{ state: "credited"; attemptsUsed: 1 | 2 }>
  | Readonly<{ state: "retry"; attemptsUsed: 1 }>
  | Readonly<{ state: "locked"; attemptsUsed: 2; unlockAt: string }>;

/** Call only after response validation and stale-variant/replay checks in the transaction. */
export function objectiveOutcome(
  attemptsUsed: 0 | 1,
  correct: boolean,
  serverNow: Date,
): ObjectiveOutcome {
  if (attemptsUsed !== 0 && attemptsUsed !== 1) throw new Error("Attempt limit reached");
  if (!Number.isFinite(serverNow.getTime())) throw new Error("Invalid server time");
  if (correct) return { state: "credited", attemptsUsed: attemptsUsed === 0 ? 1 : 2 };
  if (attemptsUsed === 0) return { state: "retry", attemptsUsed: 1 };
  return { state: "locked", attemptsUsed: 2, unlockAt: nextPktMidnight(serverNow).toISOString() };
}

export function mayRestartAt(unlockAt: string, serverNow: Date): boolean {
  const unlock = Date.parse(unlockAt);
  if (!Number.isFinite(unlock) || !Number.isFinite(serverNow.getTime())) {
    throw new Error("Invalid cooldown timestamp");
  }
  return serverNow.getTime() >= unlock;
}

function exactPermutation(actual: readonly string[], available: readonly string[]) {
  return (
    actual.length === available.length &&
    new Set(available).size === available.length &&
    new Set(actual).size === actual.length &&
    actual.every((key) => available.includes(key))
  );
}

export function orderingScore(
  submitted: readonly string[],
  expected: readonly string[],
  available: readonly string[],
): number {
  if (available.length < 3 || available.length > 10 || !exactPermutation(expected, available)) {
    throw new Error("Invalid ordering evaluator");
  }
  if (!exactPermutation(submitted, available)) throw new Error("Invalid ordering submission");
  return submitted.every((key, i) => key === expected[i]) ? 10 : 0;
}

type Pair = Readonly<{ leftKey: string; rightKey: string }>;
export function matchingScore(
  submitted: readonly Pair[],
  expected: readonly Pair[],
  left: readonly string[],
  right: readonly string[],
): number {
  const valid = (pairs: readonly Pair[]) =>
    exactPermutation(
      pairs.map((p) => p.leftKey),
      left,
    ) &&
    exactPermutation(
      pairs.map((p) => p.rightKey),
      right,
    );
  if (left.length < 3 || left.length > 10 || !valid(expected)) {
    throw new Error("Invalid matching evaluator");
  }
  if (!valid(submitted)) throw new Error("Invalid matching submission");
  const keys = new Map(expected.map((p) => [p.leftKey, p.rightKey]));
  return submitted.every((p) => keys.get(p.leftKey) === p.rightKey) ? 10 : 0;
}

type Slot = Readonly<{ slotId: string; maxPoints: 10 | 25 }>;
type Settlement = Readonly<{ slotId: string; points: number | null }>;
export type ExpansionModuleScore = Readonly<{
  earned: number;
  maximum: number;
  complete: boolean;
  scoreOutOf100: number;
  passed: boolean | null;
}>;

/** Inputs are authoritative per-slot settlements, never a sum of retry attempts. */
export function expansionModuleScore(
  slots: readonly Slot[],
  settlements: readonly Settlement[],
): ExpansionModuleScore {
  const byId = new Map(slots.map((slot) => [slot.slotId, slot.maxPoints]));
  if (
    slots.length < 12 ||
    slots.length > 15 ||
    byId.size !== slots.length ||
    slots.some((slot) => !slot.slotId || (slot.maxPoints !== 10 && slot.maxPoints !== 25))
  ) {
    throw new Error("Invalid module manifest");
  }
  const seen = new Set<string>();
  let earned = 0;
  let pending = false;
  for (const row of settlements) {
    const max = byId.get(row.slotId);
    if (max === undefined || seen.has(row.slotId)) throw new Error("Invalid slot settlement");
    seen.add(row.slotId);
    if (row.points === null) {
      pending = true;
      continue;
    }
    if (!Number.isInteger(row.points) || row.points < 0 || row.points > max) {
      throw new Error("Invalid awarded points");
    }
    earned += row.points;
  }
  const maximum = slots.reduce((sum, slot) => sum + slot.maxPoints, 0);
  const complete = !pending && seen.size === slots.length;
  return {
    earned,
    maximum,
    complete,
    scoreOutOf100: Math.floor((earned * 10000) / maximum) / 100,
    passed: complete ? earned * 100 >= maximum * EXPANSION_PASS_PERCENT : null,
  };
}

/** Equal-weight six-module average, not rounded module display scores. */
export function expansionCourseScore(modules: readonly ExpansionModuleScore[]) {
  if (modules.length !== 6) throw new Error("Course requires six modules");
  if (modules.some((m) => !m.complete || m.passed === null)) return { score: null, passed: null };
  for (const m of modules) {
    if (
      !Number.isSafeInteger(m.earned) ||
      !Number.isSafeInteger(m.maximum) ||
      m.maximum < 1 ||
      m.earned < 0 ||
      m.earned > m.maximum ||
      m.passed !== m.earned * 100 >= m.maximum * EXPANSION_PASS_PERCENT
    ) {
      throw new Error("Invalid module result");
    }
  }
  const average = modules.reduce((sum, m) => sum + m.earned / m.maximum, 0) / 6;
  // Proposed policy: every module must pass, hence exact per-module comparisons
  // imply the course average is at least 70 without floating-point pass decisions.
  return {
    score: Math.floor(average * 10000 + 1e-9) / 100,
    passed: modules.every((m) => m.passed),
  };
}
