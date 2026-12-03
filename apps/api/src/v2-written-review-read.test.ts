import { describe, expect, it, vi } from "vitest";

import { createV2WrittenReviewReadService } from "./v2-written-review-read.js";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const anchors = ["0: No evidence", "3: Partial evidence", "5: Full evidence"];
const fixture = {
  attemptId: id,
  evaluatorVersion: "synthetic-only",
  reviewMode: "advisory_review",
  prompt: "A synthetic scenario for review.",
  response: "Synthetic answer.",
  anchors: {
    accuracy: anchors,
    reasoning: anchors,
    completeness: anchors,
    practical_relevance: anchors,
    clarity: anchors,
  },
  reference: "Synthetic reference.",
};

describe("V2 restricted reviewer reads", () => {
  it("does not query when disabled", async () => {
    const query = vi.fn();
    const service = createV2WrittenReviewReadService({ pool: { query } as never });
    await expect(service.list(id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.read(id, id)).rejects.toMatchObject({ statusCode: 404 });
    expect(query).not.toHaveBeenCalled();
  });

  it("returns only bounded queue metadata and authorized review detail", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          { attempt_id: id, evaluator_version: "synthetic-only", review_mode: "advisory_review" },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ detail: fixture }] });
    const service = createV2WrittenReviewReadService({ pool: { query } as never, enabled: true });
    await expect(service.list(id)).resolves.toEqual([
      { attemptId: id, evaluatorVersion: "synthetic-only", reviewMode: "advisory_review" },
    ]);
    await expect(service.read(id, id)).resolves.toEqual(fixture);
    expect(query).toHaveBeenLastCalledWith("select v2_read_written_review($1, $2) as detail", [
      id,
      id,
    ]);
  });

  it("rejects extra private metadata and hides authorization errors", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ detail: { ...fixture, userId: id } }] })
      .mockRejectedValueOnce({ code: "42501", detail: "private fixture" });
    const service = createV2WrittenReviewReadService({ pool: { query } as never, enabled: true });
    await expect(service.read(id, id)).rejects.toMatchObject({ statusCode: 503 });
    await expect(service.read(id, id)).rejects.toMatchObject({
      statusCode: 404,
      message: "Review unavailable.",
    });
  });
});
