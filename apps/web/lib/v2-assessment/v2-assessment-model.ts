// Learner-only data; no private scoring or evaluator fields.
export type AssessmentAnswer =
  | { type: "choice"; selected: string[] }
  | { type: "numeric"; value: string; unit: string }
  | { type: "written"; value: string };

type ItemBase = {
  itemId: string;
  ordinal: number;
  prompt: string;
  points: number;
  attemptsUsed: number;
  bestPoints: number | null;
  pending: boolean;
};

export type AssessmentItem = ItemBase &
  (
    | { type: "choice"; options: { id: string; label: string }[]; selectionLimit: number }
    | { type: "numeric"; unit: string }
    | { type: "written"; maxLength: number }
  );

export type AssessmentSession = {
  sessionId: string;
  assessmentVersionId: string;
  expiresAt: string;
  maximum: number;
  earned: number;
  complete: boolean;
  passed: boolean | null;
  pendingAttempts: number;
  items: AssessmentItem[];
};

export function canSubmit(item: AssessmentItem, answer: AssessmentAnswer | null): boolean {
  if (!answer || item.pending || item.attemptsUsed >= 20) return false;
  if (item.type === "choice" && answer.type === "choice") {
    return (
      answer.selected.length > 0 &&
      answer.selected.length <= item.selectionLimit &&
      new Set(answer.selected).size === answer.selected.length &&
      answer.selected.every((id) => item.options.some((option) => option.id === id))
    );
  }
  if (item.type === "numeric" && answer.type === "numeric") {
    return /^-?\d{1,12}(?:\.\d{1,6})?$/.test(answer.value) && answer.unit === item.unit;
  }
  if (item.type === "written" && answer.type === "written") {
    return answer.value.trim().length > 0 && answer.value.length <= item.maxLength;
  }
  return false;
}

export function nextItemIndex(items: readonly AssessmentItem[]): number {
  const unanswered = items.findIndex((item) => item.attemptsUsed === 0);
  if (unanswered >= 0) return unanswered;
  const pending = items.findIndex((item) => item.pending);
  return pending >= 0 ? pending : 0;
}

export function toggleChoice(selected: string[], key: string, limit: number): string[] {
  if (selected.includes(key)) return selected.filter((id) => id !== key);
  if (limit === 1) return [key];
  return selected.length < limit ? [...selected, key] : selected;
}
