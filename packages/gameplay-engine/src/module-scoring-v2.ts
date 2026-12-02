/** Pure V2 scoring helpers. Not wired into existing gameplay, persistence or rewards. */
export const RUBRIC_CRITERIA_V2 = [
  "accuracy",
  "reasoning",
  "completeness",
  "practical_relevance",
  "clarity",
] as const;
type Criterion = (typeof RUBRIC_CRITERIA_V2)[number];

export function exactChoiceScore(
  selected: readonly string[],
  correct: readonly string[],
  available: readonly string[],
  selectionLimit: number,
): number {
  const allowed = new Set(available);
  if (
    allowed.size !== 4 ||
    !Number.isInteger(selectionLimit) ||
    selectionLimit < 1 ||
    selectionLimit > 4 ||
    !correct.length ||
    correct.length > selectionLimit ||
    new Set(correct).size !== correct.length ||
    correct.some((key) => !allowed.has(key))
  ) {
    throw new Error("Invalid private choice configuration");
  }
  if (
    !selected.length ||
    selected.length > selectionLimit ||
    new Set(selected).size !== selected.length ||
    selected.some((key) => !allowed.has(key))
  ) {
    throw new Error("Invalid choice submission");
  }
  const keys = new Set(selected);
  return keys.size === correct.length && correct.every((key) => keys.has(key)) ? 10 : 0;
}

/** Strict decimal parsing, with bounded precision and exact integer arithmetic.
 * No locale-dependent separator, exponent, expression, Infinity or implicit unit conversion. */
function scaledDecimal(value: string, places: number): bigint {
  if (!Number.isInteger(places) || places < 0 || places > 6) throw new Error("Invalid precision");
  const text = value.trim();
  const match = /^(-?)(\d{1,12})(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) throw new Error("Invalid decimal");
  const fraction = match[3] ?? "";
  if (fraction.length > places) throw new Error("Too many decimal places");
  const magnitude =
    BigInt(match[2] ?? "0") * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, "0") || "0");
  return match[1] === "-" ? -magnitude : magnitude;
}

export function numericMatches(
  submitted: { value: string; unit: string },
  rule: { expected: string; tolerance: string; unit: string; places: number },
): boolean {
  const expected = scaledDecimal(rule.expected, rule.places);
  const tolerance = scaledDecimal(rule.tolerance, rule.places);
  if (tolerance < 0n) throw new Error("Negative tolerance");
  const actual = scaledDecimal(submitted.value, rule.places);
  if (submitted.unit !== rule.unit) return false;
  const delta = actual - expected;
  return (delta < 0n ? -delta : delta) <= tolerance;
}

export function rubricPoints(criteria: Record<Criterion, number>): number {
  const keys = Object.keys(criteria);
  if (
    keys.length !== RUBRIC_CRITERIA_V2.length ||
    RUBRIC_CRITERIA_V2.some((key) => !Object.hasOwn(criteria, key))
  ) {
    throw new Error("Rubric must contain exactly five criteria");
  }
  return RUBRIC_CRITERIA_V2.reduce((sum, key) => {
    const score = criteria[key];
    if (!Number.isInteger(score) || score < 0 || score > 5)
      throw new Error("Invalid criterion score");
    return sum + score;
  }, 0);
}

type Attempt = Readonly<{
  id: string;
  itemVersionId: string;
  ordinal: number;
  status: "pending" | "settled";
  points: number | null;
}>;
type FrozenItem = Readonly<{ itemVersionId: string; maxPoints: 10 | 25 }>;

/** Aggregate one best settled credit per item, never sum retries. A pending
 * evaluation prevents the module from being finalized even if prior credit exists.
 * Callers must provide the authoritative append-only attempt snapshot. */
export function aggregateModuleCredits(items: readonly FrozenItem[], attempts: readonly Attempt[]) {
  const maxById = new Map(items.map((item) => [item.itemVersionId, item.maxPoints]));
  if (
    !items.length ||
    maxById.size !== items.length ||
    items.some((item) => item.maxPoints !== 10 && item.maxPoints !== 25)
  ) {
    throw new Error("Invalid frozen item manifest");
  }
  const ids = new Set<string>();
  const ordinals = new Set<string>();
  const credits = new Map<string, { first: number; latest: number; best: number }>();
  const pending = new Set<string>();
  for (const attempt of [...attempts].sort((a, b) => a.ordinal - b.ordinal)) {
    const max = maxById.get(attempt.itemVersionId);
    const ordinalKey = JSON.stringify([attempt.itemVersionId, attempt.ordinal]);
    if (
      !attempt.id ||
      ids.has(attempt.id) ||
      ordinals.has(ordinalKey) ||
      max === undefined ||
      !Number.isSafeInteger(attempt.ordinal) ||
      attempt.ordinal < 1
    ) {
      throw new Error("Invalid or duplicate attempt");
    }
    ids.add(attempt.id);
    ordinals.add(ordinalKey);
    if (attempt.status === "pending") {
      if (attempt.points !== null) throw new Error("Pending attempt cannot award points");
      pending.add(attempt.itemVersionId);
      continue;
    }
    if (
      attempt.status !== "settled" ||
      attempt.points === null ||
      !Number.isInteger(attempt.points) ||
      attempt.points < 0 ||
      attempt.points > max
    )
      throw new Error("Invalid settled credit");
    const previous = credits.get(attempt.itemVersionId);
    credits.set(attempt.itemVersionId, {
      first: previous?.first ?? attempt.points,
      latest: attempt.points,
      best: Math.max(previous?.best ?? 0, attempt.points),
    });
  }
  const maximum = items.reduce((sum, item) => sum + item.maxPoints, 0);
  const earned = [...credits.values()].reduce((sum, credit) => sum + credit.best, 0);
  const complete = credits.size === items.length && pending.size === 0;
  return {
    maximum,
    earned,
    complete,
    passed: complete ? earned * 100 >= maximum * 70 : null,
    pendingCount: pending.size,
    credits: Object.fromEntries(credits),
  };
}
