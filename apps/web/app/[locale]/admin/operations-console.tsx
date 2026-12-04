"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

import { withReturnTo } from "../../../lib/return-to";
import styles from "./admin.module.css";

type AdminIdentity = Readonly<{
  userId: string;
  roles: readonly string[];
  capabilities: readonly string[];
}>;

type Metrics = Readonly<Record<string, string | number | null>>;

type ErrorPayload = Readonly<{ message?: string }>;

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as ErrorPayload;
    if (body.message) return body.message;
  } catch {
    // Non-JSON failures receive a safe generic message.
  }
  return "The requested operation could not be completed.";
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  return (await response.json()) as T;
}

function hasCapability(admin: AdminIdentity | null, capability: string): boolean {
  return admin?.capabilities.includes(capability) ?? false;
}

function metricLabel(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, "$1 $2");
}

export function OperationsConsole() {
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [metrics, setMetrics] = useState<Metrics>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadConsole = useCallback(async (signal: AbortSignal | null = null) => {
    setError(null);
    try {
      const sessionResponse = await fetch("/api/v1/admin/session", {
        credentials: "same-origin",
        cache: "no-store",
        signal,
      });
      if (sessionResponse.status === 401) {
        window.location.replace(
          withReturnTo("/en/admin/sign-in", "/en/admin/premium?tab=campaign"),
        );
        return;
      }
      if (sessionResponse.status === 403) {
        setError("Your account does not have administrative access.");
        return;
      }
      if (!sessionResponse.ok) throw new Error(await errorMessage(sessionResponse));
      const session = (await sessionResponse.json()) as Readonly<{ admin: AdminIdentity }>;
      setAdmin(session.admin);

      if (session.admin.capabilities.includes("metrics.read")) {
        const body = await requestJson<Readonly<{ metrics: Metrics }>>("/api/v1/admin/metrics", {
          signal,
        });
        setMetrics(body.metrics);
      }
    } catch (loadError) {
      if (!(loadError instanceof DOMException && loadError.name === "AbortError")) {
        setError(loadError instanceof Error ? loadError.message : "The console could not load.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadConsole(controller.signal);
    return () => controller.abort();
  }, [loadConsole]);

  async function runOperation(operation: () => Promise<void>, successMessage: string) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await operation();
      setMessage(successMessage);
      await loadConsole();
    } catch (operationError) {
      setError(
        operationError instanceof Error ? operationError.message : "The operation failed safely.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function createGenerationRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const requestedItems = Number(form.get("requestedItems"));
    await runOperation(async () => {
      await requestJson("/api/v1/admin/ai/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          task: form.get("task"),
          targetType: form.get("targetType"),
          targetId: form.get("targetId") || null,
          locale: form.get("locale"),
          promptVersion: form.get("promptVersion"),
          requestedItems,
        }),
      });
    }, "A bounded AI generation request was queued for worker processing.");
  }

  if (loading) return <p className={styles["message"]}>Loading secure operations console…</p>;

  return (
    <>
      {admin ? (
        <section className={styles["identity"]} aria-label="Effective administrative access">
          <p>
            <strong>Roles:</strong> {admin.roles.join(", ")}
          </p>
          <p>
            <strong>Capabilities:</strong> {admin.capabilities.join(", ")}
          </p>
        </section>
      ) : null}

      {message ? <p className={styles["message"]}>{message}</p> : null}
      {error ? (
        <p className={`${styles["message"]} ${styles["error"]}`} role="alert">
          {error}
        </p>
      ) : null}

      {hasCapability(admin, "metrics.read") ? (
        <section aria-labelledby="metrics-title">
          <h2 id="metrics-title">Operational snapshot</h2>
          <div className={styles["grid"]}>
            {Object.entries(metrics).map(([key, value]) => (
              <article className={styles["metric"]} key={key}>
                <span>{metricLabel(key)}</span>
                <strong>{value === null ? "—" : String(value)}</strong>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {hasCapability(admin, "ai.request") ? (
        <section className={styles["section"]} aria-labelledby="generation-title">
          <h2 id="generation-title">Create bounded AI generation request</h2>
          <form
            className={styles["form"]}
            onSubmit={(event) => void createGenerationRequest(event)}
          >
            <label className={styles["field"]}>
              <span className={styles["label"]}>Task</span>
              <select className={styles["select"]} name="task" defaultValue="generate_level">
                <option value="generate_level">Generate level</option>
                <option value="generate_distractors">Generate distractors</option>
                <option value="generate_explanation">Generate explanation</option>
                <option value="summarize_content">Summarize content</option>
                <option value="classify_difficulty">Classify difficulty</option>
                <option value="evaluate_content">Evaluate content</option>
                <option value="translate_content">Translate content</option>
              </select>
            </label>
            <label className={styles["field"]}>
              <span className={styles["label"]}>Target type</span>
              <input className={styles["input"]} name="targetType" defaultValue="level" required />
            </label>
            <label className={styles["field"]}>
              <span className={styles["label"]}>Target ID, when applicable</span>
              <input className={styles["input"]} name="targetId" />
            </label>
            <label className={styles["field"]}>
              <span className={styles["label"]}>Locale</span>
              <select className={styles["select"]} name="locale" defaultValue="en">
                <option value="en">English</option>
                <option value="ur">Urdu</option>
              </select>
            </label>
            <label className={styles["field"]}>
              <span className={styles["label"]}>Prompt version</span>
              <input
                className={styles["input"]}
                name="promptVersion"
                defaultValue="launch-v1"
                required
              />
            </label>
            <label className={styles["field"]}>
              <span className={styles["label"]}>Items, maximum 100</span>
              <input
                className={styles["input"]}
                name="requestedItems"
                type="number"
                min={1}
                max={100}
                defaultValue={1}
                required
              />
            </label>
            <button className={styles["button"]} type="submit" disabled={busy}>
              Queue reviewed draft generation
            </button>
          </form>
        </section>
      ) : null}
    </>
  );
}
