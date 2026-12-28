import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./level-player.tsx", import.meta.url), "utf8");

describe("playable level source boundary", () => {
  it("contains explicit loading, restoration and safe retry states", () => {
    expect(source).toContain("Preparing your level");
    expect(source).toContain("restoring your exact challenge and saved progress");
    expect(source).toContain("Retry same answer");
    expect(source).toContain("idempotencyKey: window.crypto.randomUUID()");
  });

  it("shows version-pinned lesson materials and optional formative hints as text", () => {
    expect(source).toContain("session.lessonMaterial.instructions");
    expect(source).toContain("<summary>Lesson:");
    expect(source).toContain("<summary>Practice hint</summary>");
    expect(source).not.toContain("dangerouslySetInnerHTML");
  });

  it("preserves an ambiguous submission for a same-key retry and labels five-way options", () => {
    expect(source).toContain("response.status >= 500 ? payload : null");
    expect(source).toContain("sendSubmission(pendingSubmission)");
    expect(source).toContain("String.fromCharCode(65 + index)");
    expect(source).toContain('aria-label="Answer order"');
    expect(source).toContain('aria-label="Your response"');
    expect(source).toContain('role="status"');
  });

  it("does not reference protected evaluator fields", () => {
    expect(source).not.toContain("privateEvaluation");
    expect(source).not.toContain("correctOptionKeys");
    expect(source).not.toContain("correctOrder");
    expect(source).not.toContain("rubric");
  });
});
