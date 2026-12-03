"use client";

import { useRef, useState } from "react";

import {
  type AssessmentAnswer,
  type AssessmentSession,
  canSubmit,
  nextItemIndex,
  toggleChoice,
} from "./v2-assessment-model";

/** Candidate presentation component; no live page, navigation or API registration.
 * Parent must supply authenticated transport and an authoritative session refresh.
 */
export function V2AssessmentPlayer({
  initialSession,
  submitAndRefresh,
  refresh,
}: Readonly<{
  initialSession: AssessmentSession;
  submitAndRefresh: (
    itemId: string,
    idempotencyKey: string,
    answer: AssessmentAnswer,
  ) => Promise<AssessmentSession>;
  refresh: () => Promise<AssessmentSession>;
}>) {
  const [session, setSession] = useState(initialSession);
  const [index, setIndex] = useState(() => nextItemIndex(initialSession.items));
  const [answer, setAnswer] = useState<AssessmentAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<{ itemId: string; key: string; answer: AssessmentAnswer } | null>(null);
  const locked = useRef(false);
  const item = session.items[index];

  function navigate(next: number) {
    if (locked.current || request.current) return;
    setIndex(next);
    setAnswer(null);
    setMessage("");
  }

  function accept(updated: AssessmentSession) {
    if (
      updated.sessionId !== session.sessionId ||
      updated.assessmentVersionId !== session.assessmentVersionId ||
      updated.items.length !== session.items.length ||
      updated.items.some((entry, i) => entry.itemId !== session.items[i]?.itemId)
    ) {
      throw new Error("Assessment session changed.");
    }
    setSession(updated);
  }

  async function send() {
    if (!item || locked.current) return;
    if (!request.current) {
      if (!answer || !canSubmit(item, answer)) return;
      if (Date.parse(session.expiresAt) <= Date.now()) {
        setMessage("This assessment session has expired.");
        return;
      }
      request.current = { itemId: item.itemId, key: crypto.randomUUID(), answer };
    }
    const pending = request.current;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      accept(await submitAndRefresh(pending.itemId, pending.key, pending.answer));
      request.current = null;
      setAnswer(null);
      setMessage("Response recorded. Scores reflect confirmed evaluations.");
    } catch {
      setMessage("Submission could not be confirmed. Retry the same response.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function reload() {
    if (locked.current || request.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      accept(await refresh());
      setMessage("Progress refreshed.");
    } catch {
      setMessage("Progress could not be refreshed.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  if (!item) return <p role="status">Assessment unavailable.</p>;
  const retry = request.current !== null;
  const disabled = busy || retry || item.pending || item.attemptsUsed >= 20;
  const selected = answer?.type === "choice" ? answer.selected : [];

  return (
    <section aria-label="Module assessment">
      <h1>Module assessment</h1>
      <p>
        Score: {session.earned} / {session.maximum}
      </p>
      <progress aria-label="Points earned" max={session.maximum} value={session.earned} />
      <p>
        Question {index + 1} of {session.items.length} · {item.points} points
      </p>
      <p>
        {session.complete
          ? session.passed
            ? "Assessment passed"
            : "Assessment completed"
          : session.pendingAttempts > 0
            ? "Evaluation pending"
            : "Assessment in progress"}
      </p>
      <fieldset disabled={disabled}>
        <legend>{item.prompt}</legend>
        {item.type === "choice" ? (
          <>
            <p>Select up to {item.selectionLimit} option(s).</p>
            {item.options.map((option) => (
              <label key={option.id}>
                <input
                  type={item.selectionLimit === 1 ? "radio" : "checkbox"}
                  name={item.itemId}
                  checked={selected.includes(option.id)}
                  onChange={() =>
                    setAnswer({
                      type: "choice",
                      selected: toggleChoice(selected, option.id, item.selectionLimit),
                    })
                  }
                />
                {option.label}
              </label>
            ))}
          </>
        ) : item.type === "numeric" ? (
          <label>
            Answer ({item.unit || "number"})
            <input
              inputMode="decimal"
              value={answer?.type === "numeric" ? answer.value : ""}
              onChange={(event) =>
                setAnswer({ type: "numeric", value: event.target.value, unit: item.unit })
              }
            />
          </label>
        ) : (
          <label>
            Written response (maximum {item.maxLength} characters)
            <textarea
              maxLength={item.maxLength}
              value={answer?.type === "written" ? answer.value : ""}
              onChange={(event) => setAnswer({ type: "written", value: event.target.value })}
            />
          </label>
        )}
      </fieldset>
      <p>
        Attempts: {item.attemptsUsed} · Best: {item.bestPoints ?? "Not graded"}
        {item.pending ? " · Evaluation pending" : ""}
      </p>
      <button
        type="button"
        disabled={busy || (!retry && !canSubmit(item, answer))}
        onClick={() => void send()}
      >
        {retry ? "Retry submission" : "Submit response"}
      </button>
      <button type="button" disabled={busy || retry} onClick={() => void reload()}>
        Refresh progress
      </button>
      <nav aria-label="Assessment navigation">
        <button
          type="button"
          disabled={busy || retry || index === 0}
          onClick={() => navigate(index - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={busy || retry || index + 1 === session.items.length}
          onClick={() => navigate(index + 1)}
        >
          Next
        </button>
      </nav>
      <p role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
