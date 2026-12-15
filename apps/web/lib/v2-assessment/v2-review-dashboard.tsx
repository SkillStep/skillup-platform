"use client";

import { useId, useRef, useState } from "react";

import {
  type ReviewDetail,
  type ReviewJob,
  ReviewRequestError,
  type ReviewScores,
  createReviewTransport,
  reviewCriteria,
  reviewTotal,
} from "./v2-review-transport";

/** Candidate dashboard only. No live page, navigation, role grants or storage. */
export function V2ReviewerDashboard({ expansion = false }: { expansion?: boolean }) {
  const [jobs, setJobs] = useState<ReviewJob[]>([]);
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [scores, setScores] = useState<Partial<ReviewScores>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const locked = useRef(false);
  const retry = useRef(false);
  const service = createReviewTransport(fetch, expansion);
  const total = reviewTotal(scores);
  const fieldPrefix = useId();

  function clearDetail() {
    setDetail(null);
    setScores({});
    setConfirmed(false);
    retry.current = false;
  }

  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      if (error instanceof ReviewRequestError && [401, 403, 404, 409].includes(error.status)) {
        clearDetail();
        setJobs([]);
        setMessage("Review unavailable or changed. Reload the queue.");
      } else {
        setMessage("Request could not be confirmed. Retry or reload the queue.");
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function loadQueue() {
    void run(async () => {
      clearDetail();
      setJobs([]);
      setJobs(await service.list());
      setMessage("Queue refreshed.");
    });
  }

  function open(job: ReviewJob) {
    void run(async () => {
      clearDetail();
      const next = await service.read(job.attemptId);
      if (next.evaluatorVersion !== job.evaluatorVersion) {
        throw new Error("Review version changed.");
      }
      setDetail(next);
    });
  }

  function settle() {
    if (!detail || !confirmed || total === null || locked.current) return;
    void run(async () => {
      retry.current = true;
      const points = await service.settle(detail, scores as ReviewScores);
      clearDetail();
      setJobs((previous) => previous.filter((job) => job.attemptId !== detail.attemptId));
      setMessage(`Review recorded: ${points}/25 points.`);
    });
  }

  return (
    <section aria-label="Written assessment reviews">
      <h1>Written assessment reviews</h1>
      <button type="button" disabled={busy} onClick={loadQueue}>
        Reload review queue
      </button>
      <p>Pending reviews (up to 50): {jobs.length}</p>
      <ul>
        {jobs.map((job) => (
          <li key={job.attemptId}>
            <button type="button" disabled={busy || retry.current} onClick={() => open(job)}>
              {job.reviewMode === "manual_fallback" ? "Manual review" : "Advisory review"} ·{" "}
              {job.attemptId}
            </button>
          </li>
        ))}
      </ul>
      {detail && (
        <section aria-label="Assessment review">
          <h2>Scenario</h2>
          <p>{detail.prompt}</p>
          <h2>Learner response</h2>
          <p>{detail.response}</p>
          <h2>Reference</h2>
          <p>{detail.reference}</p>
          <fieldset disabled={busy || retry.current}>
            <legend>Independent rubric assessment</legend>
            {reviewCriteria.map((key) => (
              <div key={key}>
                <label htmlFor={`${fieldPrefix}-${key}`}>{key.replaceAll("_", " ")}</label>
                <select
                  id={`${fieldPrefix}-${key}`}
                  value={scores[key] ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setConfirmed(false);
                    setScores((previous) => {
                      const next = { ...previous };
                      if (value === "") delete next[key];
                      else next[key] = Number(value);
                      return next;
                    });
                  }}
                >
                  <option value="">Choose a score</option>
                  {[0, 1, 2, 3, 4, 5].map((score) => (
                    <option key={score} value={score}>
                      {score}
                    </option>
                  ))}
                </select>
                <ul>
                  {detail.anchors[key].map((anchor, index) => (
                    <li key={`${key}-${index}`}>{expansion ? `${index}: ${anchor}` : anchor}</li>
                  ))}
                </ul>
              </div>
            ))}
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              I independently reviewed the response and approve these final scores.
            </label>
          </fieldset>
          <p>Total: {total === null ? "Incomplete" : `${total}/25`}</p>
          <button type="button" disabled={busy || !confirmed || total === null} onClick={settle}>
            {retry.current ? "Retry same settlement" : "Confirm final settlement"}
          </button>
          <button type="button" disabled={busy} onClick={clearDetail}>
            Close review
          </button>
        </section>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
    </section>
  );
}
