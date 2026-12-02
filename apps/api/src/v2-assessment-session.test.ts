import { describe, expect, it, vi } from "vitest";

import { createV2SessionService, projectV2Session } from "./v2-assessment-session.js";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const snapshot = {
  sessionId: id,
  assessmentVersionId: id,
  expiresAt: "2026-12-02T10:00:00+00:00",
  maximum: 150,
  earned: 0,
  complete: false,
  passed: null,
  pendingAttempts: 0,
  items: Array.from({ length: 12 }, (_, ordinal) => ({
    itemId: "e8007c13-8e30-432e-91b4-" + String(ordinal).padStart(12, "0"),
    ordinal,
    attemptsUsed: 0,
    bestPoints: null,
    pending: false,
    definition: {
      id: String(ordinal),
      versionId: "version-" + ordinal,
      objectiveIds: ["objective"],
      difficulty: "intermediate",
      prompt: "A synthetic workplace scenario for testing.",
      sourceReference: "Internal author reference",
      ...(ordinal < 10
        ? {
            type: "choice",
            category: "decision",
            points: 10,
            selectionLimit: 1,
            options: ["a", "b", "c", "d"].map((key) => ({ id: key, label: key })),
          }
        : {
            type: "written",
            points: 25,
            rubricVersionId: "internal-rubric",
            maxLength: 500,
          }),
    },
  })),
};

describe("V2 learner session projection", () => {
  it("returns pinned safe learner fields without internal metadata", () => {
    const view = projectV2Session(snapshot);
    expect(view.items).toHaveLength(12);
    expect(view.maximum).toBe(150);
    expect(JSON.stringify(view)).not.toContain("Internal author reference");
    expect(JSON.stringify(view)).not.toContain("internal-rubric");
  });

  it("rejects malformed or injected private payloads", () => {
    const altered = structuredClone(snapshot);
    Object.assign(altered.items[0]?.definition ?? {}, { privateEvaluation: { fixture: true } });
    expect(() => projectV2Session(altered)).toThrow();
    expect(() => projectV2Session({ ...snapshot, maximum: 151 })).toThrow();
  });

  it("keeps the service disabled without opening a database connection", async () => {
    const connect = vi.fn();
    const service = createV2SessionService({ pool: { connect } as never });
    await expect(service.start(id, id, "en")).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.read(id, id)).rejects.toMatchObject({ statusCode: 404 });
    expect(connect).not.toHaveBeenCalled();
  });
});
