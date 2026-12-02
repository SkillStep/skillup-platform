import { describe, expect, it, vi } from "vitest";

import { createV2SubmissionService, evaluateV2Submission } from "./v2-assessment-submission.js";

const common = {
  id: "synthetic-item",
  versionId: "synthetic-version",
  objectiveIds: ["objective"],
  difficulty: "intermediate",
  prompt: "A synthetic scenario for assessment testing.",
  sourceReference: "synthetic",
};
const choice = {
  ...common,
  type: "choice",
  category: "multi_select",
  points: 10,
  selectionLimit: 2,
  options: ["a", "b", "c", "d"].map((id) => ({ id, label: "Option " + id })),
};
const rule = { correctOptionKeys: ["a", "b"] };

describe("V2 submission service candidate", () => {
  it("uses exact multi-select and rejects unknown or duplicate choices", () => {
    expect(evaluateV2Submission(choice, rule, { type: "choice", selected: ["b", "a"] })).toBe(10);
    expect(evaluateV2Submission(choice, rule, { type: "choice", selected: ["a"] })).toBe(0);
    expect(() =>
      evaluateV2Submission(choice, rule, { type: "choice", selected: ["a", "a"] }),
    ).toThrow();
    expect(() => evaluateV2Submission(choice, rule, { type: "choice", selected: ["x"] })).toThrow();
  });
  it("scores numerical responses and leaves written responses pending", () => {
    const numeric = { ...common, type: "numeric", points: 25, unit: "PKR" };
    const numericRule = { expected: "20", tolerance: "0.05", places: 2, unit: "PKR" };
    expect(
      evaluateV2Submission(numeric, numericRule, { type: "numeric", value: "20.05", unit: "PKR" }),
    ).toBe(25);
    expect(
      evaluateV2Submission(numeric, numericRule, { type: "numeric", value: "20.06", unit: "PKR" }),
    ).toBe(0);
    const written = {
      ...common,
      type: "written",
      points: 25,
      rubricVersionId: "rubric",
      maxLength: 100,
    };
    expect(
      evaluateV2Submission(written, {}, { type: "written", value: "Synthetic response" }),
    ).toBeNull();
  });
  it("fails closed by default, without touching the database", async () => {
    const connect = vi.fn();
    const service = createV2SubmissionService({
      pool: { connect } as never,
      verifyAccess: async () => true,
    });
    await expect(service.submit("actor", "session", {})).rejects.toMatchObject({ statusCode: 404 });
    expect(connect).not.toHaveBeenCalled();
  });
  it("rolls back without submitting when trusted access is denied", async () => {
    const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ assessment_version_id: id }] })
      .mockResolvedValueOnce({ rows: [] });
    const release = vi.fn();
    const service = createV2SubmissionService({
      pool: { connect: async () => ({ query, release }) } as never,
      enabled: true,
      verifyAccess: async () => false,
    });
    await expect(
      service.submit(id, id, {
        itemId: id,
        idempotencyKey: id,
        response: { type: "choice", selected: ["a"] },
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(query).toHaveBeenCalledTimes(3);
    expect(query).toHaveBeenLastCalledWith("rollback");
    expect(release).toHaveBeenCalledOnce();
  });
});
