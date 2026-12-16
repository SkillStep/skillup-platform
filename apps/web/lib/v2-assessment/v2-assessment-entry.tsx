"use client";

import { useRef, useState } from "react";

import type { AssessmentSession } from "./v2-assessment-model";
import { V2AssessmentPlayer } from "./v2-assessment-player";
import { AssessmentRequestError, createAssessmentTransport } from "./v2-assessment-transport";

/** Opt-in candidate only. Not mounted by any live page or navigation. */
export function V2AssessmentEntry({
  moduleId,
  locale,
}: Readonly<{ moduleId: string; locale: "en" | "ur" }>) {
  const [session, setSession] = useState<AssessmentSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const locked = useRef(false);
  const transport = createAssessmentTransport();

  async function start() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      setSession(await transport.start(moduleId, locale));
    } catch (error) {
      setMessage(
        error instanceof AssessmentRequestError && error.status === 401
          ? "Sign in to continue."
          : "This assessment is currently unavailable.",
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  if (session) {
    return (
      <V2AssessmentPlayer
        key={session.sessionId}
        initialSession={session}
        refresh={() => transport.read(session.sessionId)}
        submitAndRefresh={(itemId, key, answer) =>
          transport.submitAndRefresh(session.sessionId, itemId, key, answer)
        }
      />
    );
  }
  return (
    <section aria-label="Module assessment entry">
      <button type="button" disabled={busy} onClick={() => void start()}>
        {busy ? "Opening assessment…" : "Start or resume assessment"}
      </button>
      <p role="status">{message}</p>
    </section>
  );
}
