"use client";

import { useEffect, useRef, useState } from "react";
import {
  createExpansionTransport,
  type CourseProjection,
  type ExpansionAnswer,
  type ExpansionRun,
} from "./expansion-transport";

const transport = createExpansionTransport();
type Module = { id: string; title: string };
type Pending = { slotId: string; variantId: string; requestKey: string; response: ExpansionAnswer };

export function ExpansionCoursePanel({ slug, modules }: { slug: string; modules: Module[] }) {
  const [projection, setProjection] = useState<CourseProjection | null>(null);
  const [run, setRun] = useState<ExpansionRun | null>(null);
  const [moduleId, setModuleId] = useState("");
  const [answer, setAnswer] = useState<ExpansionAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(0);
  const pending = useRef<Pending | null>(null);
  const guard = useRef(false);
  useEffect(() => {
    let alive = true;
    void transport
      .course(slug)
      .then((value) => {
        if (alive) setProjection(value);
      })
      .catch(() => {
        if (alive) setProjection(null);
      });
    return () => {
      alive = false;
    };
  }, [slug]);
  useEffect(() => {
    if (run?.state !== "locked") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [run?.state]);
  function accept(value: ExpansionRun) {
    setRun(value);
    setAnswer(null);
    setNow(Date.now());
  }
  async function perform(action: () => Promise<void>) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch {
      setMessage("Request could not be confirmed. Refresh or retry the same response.");
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  async function start(id: string) {
    if (pending.current) return;
    await perform(async () => {
      accept(await transport.start(id));
      setModuleId(id);
      setProjection(await transport.course(slug));
    });
  }
  async function refresh() {
    if (!run || pending.current) return;
    await perform(async () => {
      accept(await transport.read(run.runId));
      setProjection(await transport.course(slug));
    });
  }
  async function submit() {
    if (!run?.next) return;
    const next = run.next;
    if (!pending.current && !answer) return;
    if (!pending.current && answer) {
      pending.current = {
        slotId: next.slotId,
        variantId: next.variantId,
        requestKey: crypto.randomUUID(),
        response: answer,
      };
    }
    const request = pending.current;
    if (!request) return;
    await perform(async () => {
      const updated = await transport.submit(run.runId, request);
      pending.current = null;
      accept(updated);
      setProjection(await transport.course(slug));
      setMessage("Response recorded.");
    });
  }
  if (!projection?.modules.length) return null;
  const current = run?.next;
  const item = current?.definition;
  const disabled = busy || pending.current !== null;
  const seconds = run?.unlockAt
    ? Math.max(0, Math.ceil((Date.parse(run.unlockAt) - now) / 1000))
    : 0;
  const ready =
    item &&
    answer &&
    item.type === answer.type &&
    (answer.type === "choice"
      ? answer.selected.length > 0
      : answer.type === "ordering"
        ? item.type === "ordering" && answer.ordered.length === item.options.length
        : answer.type === "matching"
          ? item.type === "matching" && answer.matches.length === item.left.length
          : answer.type === "numeric"
            ? /^-?\d{1,12}(?:\.\d{1,6})?$/.test(answer.value)
            : answer.value.trim().length > 0);
  return (
    <section aria-label="Professional module assessments">
      <h2>Module assessments</h2>
      <p>Pass each reviewed assessment at 70/100. Written responses require manual review.</p>
      {projection.courseResult.score !== null ? (
        <p>Course score: {projection.courseResult.score}/100</p>
      ) : null}
      <ul>
        {projection.modules.map((entry) => (
          <li key={entry.moduleId}>
            <button type="button" disabled={disabled} onClick={() => void start(entry.moduleId)}>
              {modules.find((m) => m.id === entry.moduleId)?.title ?? "Reviewed module"} —{" "}
              {entry.state.replaceAll("_", " ")}
              {entry.score ? ` · ${entry.score.scoreOutOf100}/100` : ""}
            </button>
          </li>
        ))}
      </ul>
      {run ? (
        <div>
          <p role="status">Module score: {run.score.scoreOutOf100}/100</p>
          {run.state === "locked" ? (
            <div>
              <p>
                Daily retry limit reached. Retry after{" "}
                {run.unlockAt
                  ? new Date(run.unlockAt).toLocaleString("en-PK", { timeZone: "Asia/Karachi" })
                  : "the server unlock time"}{" "}
                PKT.
              </p>
              <p>
                {Math.floor(seconds / 3600)}h {Math.floor((seconds % 3600) / 60)}m {seconds % 60}s
                remaining
              </p>
              <button
                type="button"
                disabled={busy || seconds > 0}
                onClick={() => void start(moduleId)}
              >
                Start next attempt
              </button>
            </div>
          ) : null}
          {run.state === "passed" ? <p>Module passed.</p> : null}
          {run.state === "active" && !current ? (
            <p>Written submissions await review. Refresh to check your result.</p>
          ) : null}
          {current && item ? (
            <fieldset disabled={disabled}>
              <legend>{item.prompt}</legend>
              <p>{current.attemptsRemaining} attempt(s) remaining</p>
              {current.hint ? <p>Hint: {current.hint}</p> : null}
              {item.type === "choice"
                ? item.options.map((option) => {
                    const selected = answer?.type === "choice" ? answer.selected : [];
                    return (
                      <label key={option.id} style={{ display: "block", marginBlock: 8 }}>
                        <input
                          type={item.selectionLimit === 1 ? "radio" : "checkbox"}
                          name={current.variantId}
                          checked={selected.includes(option.id)}
                          onChange={() =>
                            setAnswer({
                              type: "choice",
                              selected:
                                item.selectionLimit === 1
                                  ? [option.id]
                                  : selected.includes(option.id)
                                    ? selected.filter((id) => id !== option.id)
                                    : selected.length < item.selectionLimit
                                      ? [...selected, option.id]
                                      : selected,
                            })
                          }
                        />{" "}
                        {option.label}
                      </label>
                    );
                  })
                : null}
              {item.type === "ordering" ? (
                <div>
                  <p>Choose items in the correct order.</p>
                  {item.options.map((option) => {
                    const ordered = answer?.type === "ordering" ? answer.ordered : [];
                    return (
                      <button
                        key={option.id}
                        type="button"
                        disabled={ordered.includes(option.id)}
                        onClick={() =>
                          setAnswer({ type: "ordering", ordered: [...ordered, option.id] })
                        }
                      >
                        {option.label}
                        {ordered.includes(option.id) ? ` (${ordered.indexOf(option.id) + 1})` : ""}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setAnswer({ type: "ordering", ordered: [] })}
                  >
                    Reset order
                  </button>
                </div>
              ) : null}
              {item.type === "matching"
                ? item.left.map((left) => {
                    const matches = answer?.type === "matching" ? answer.matches : [];
                    return (
                      <label key={left.id} style={{ display: "block", marginBlock: 8 }}>
                        {left.label}{" "}
                        <select
                          value={matches.find((m) => m.leftKey === left.id)?.rightKey ?? ""}
                          onChange={(event) => {
                            const rightKey = event.target.value;
                            setAnswer({
                              type: "matching",
                              matches: [
                                ...matches.filter(
                                  (m) => m.leftKey !== left.id && m.rightKey !== rightKey,
                                ),
                                ...(rightKey ? [{ leftKey: left.id, rightKey }] : []),
                              ],
                            });
                          }}
                        >
                          <option value="">Choose a match</option>
                          {item.right.map((right) => (
                            <option key={right.id} value={right.id}>
                              {right.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })
                : null}
              {item.type === "numeric" ? (
                <label>
                  Answer ({item.unit}){" "}
                  <input
                    inputMode="decimal"
                    value={answer?.type === "numeric" ? answer.value : ""}
                    onChange={(e) =>
                      setAnswer({ type: "numeric", value: e.target.value, unit: item.unit })
                    }
                  />
                </label>
              ) : null}
              {item.type === "written" ? (
                <label>
                  Written response
                  <textarea
                    rows={6}
                    maxLength={item.maxLength}
                    value={answer?.type === "written" ? answer.value : ""}
                    onChange={(e) => setAnswer({ type: "written", value: e.target.value })}
                  />
                </label>
              ) : null}
            </fieldset>
          ) : null}
          {current ? (
            <button
              type="button"
              disabled={busy || (!pending.current && !ready)}
              onClick={() => void submit()}
            >
              {pending.current ? "Retry same response" : "Submit response"}
            </button>
          ) : null}
          <button type="button" disabled={disabled} onClick={() => void refresh()}>
            Refresh progress
          </button>
        </div>
      ) : null}
      <p role="status">{message}</p>
    </section>
  );
}
