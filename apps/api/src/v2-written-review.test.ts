import { describe, expect, it, vi } from "vitest";

import { createV2WrittenReviewService } from "./v2-written-review.js";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const input = {
  evaluatorVersion: "synthetic-only",
  criteria: {
    accuracy: 1,
    reasoning: 2,
    completeness: 3,
    practical_relevance: 4,
    clarity: 5,
  },
};

describe("V2 written review candidate", () => {
  it("is disabled by default and does not connect", async () => {
    const connect = vi.fn();
    const service = createV2WrittenReviewService({ pool: { connect } as never });
    await expect(service.settle(id, id, input)).rejects.toMatchObject({ statusCode: 404 });
    expect(connect).not.toHaveBeenCalled();
  });

  it("validates server-derived points and commits the authorized receipt", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id }] })
      .mockResolvedValueOnce({ rows: [{ awarded_points: 15, max_points: 25 }] })
      .mockResolvedValueOnce({ rows: [] });
    const release = vi.fn();
    const service = createV2WrittenReviewService({
      pool: { connect: async () => ({ query, release }) } as never,
      enabled: true,
    });
    await expect(service.settle(id, id, input)).resolves.toEqual({
      attemptId: id,
      awardedPoints: 15,
      maxPoints: 25,
      status: "settled",
    });
    expect(query).toHaveBeenCalledWith(
      "select v2_settle_written_review($1, $2, $3, $4::integer[]) as id",
      [id, id, "synthetic-only", [1, 2, 3, 4, 5]],
    );
    expect(query).toHaveBeenLastCalledWith("commit");
    expect(release).toHaveBeenCalledOnce();
  });

  it("sanitizes authorization and connection errors", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce({ code: "42501", detail: "private fixture" })
      .mockResolvedValueOnce({ rows: [] });
    const release = vi.fn();
    const service = createV2WrittenReviewService({
      pool: { connect: async () => ({ query, release }) } as never,
      enabled: true,
    });
    await expect(service.settle(id, id, input)).rejects.toMatchObject({
      statusCode: 404,
      message: "Review unavailable.",
    });
    expect(query).toHaveBeenLastCalledWith("rollback");
    expect(release).toHaveBeenCalledOnce();
    const unavailable = createV2WrittenReviewService({
      pool: { connect: async () => Promise.reject(new Error("private fixture")) } as never,
      enabled: true,
    });
    await expect(unavailable.settle(id, id, input)).rejects.toMatchObject({
      statusCode: 503,
      message: "Review temporarily unavailable.",
    });
  });
});
