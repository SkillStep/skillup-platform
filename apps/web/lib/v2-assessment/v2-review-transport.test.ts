import { describe, expect, it, vi } from "vitest";

import { createReviewTransport, parseReviewDetail, reviewTotal } from "./v2-review-transport";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const job = {
  attemptId: id,
  evaluatorVersion: "synthetic-only",
  reviewMode: "advisory_review" as const,
};
const scores = {
  accuracy: 1,
  reasoning: 2,
  completeness: 3,
  practical_relevance: 4,
  clarity: 5,
};

describe("V2 reviewer transport", () => {
  it("requires five independent integer scores", () => {
    expect(reviewTotal(scores)).toBe(15);
    expect(reviewTotal({ accuracy: 1 })).toBeNull();
    expect(reviewTotal({ ...scores, clarity: 6 })).toBeNull();
  });

  it("rejects unauthorized extra detail fields", () => {
    const anchors = Object.fromEntries(
      Object.keys(scores).map((key) => [key, ["0: none", "3: partial", "5: full"]]),
    );
    const detail = {
      ...job,
      prompt: "Synthetic prompt",
      response: "Test",
      anchors,
      reference: "Test",
    };
    expect(parseReviewDetail(detail).attemptId).toBe(id);
    expect(() => parseReviewDetail({ ...detail, learnerId: id })).toThrow();
  });

  it("posts only pinned evaluator and rubric criteria with private transport", async () => {
    const receipt = { attemptId: id, awardedPoints: 15, maxPoints: 25, status: "settled" };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(receipt));
    const service = createReviewTransport(fetcher);
    await expect(service.settle(job, scores)).resolves.toBe(15);
    expect(fetcher).toHaveBeenCalledWith(`/api/v1/assessments/v2/reviews/${id}/settlement`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ evaluatorVersion: job.evaluatorVersion, criteria: scores }),
    });
  });

  it("rejects a mismatched final receipt", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ attemptId: id, awardedPoints: 25, maxPoints: 25, status: "settled" }),
      );
    await expect(createReviewTransport(fetcher).settle(job, scores)).rejects.toThrow();
  });
});

describe("Expansion reviewer transport", () => {
  it("requires all six anchors and rejects a learner identifier", async () => {
    const detail = {
      ...job,
      reviewMode: "manual_fallback",
      prompt: "Synthetic prompt",
      response: "Synthetic response",
      reference: "Synthetic reference",
      anchors: Object.fromEntries(
        Object.keys(scores).map((key) => [key, Array.from({ length: 6 }, (_, n) => String(n))]),
      ),
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(detail))
      .mockResolvedValueOnce(Response.json({ ...detail, learnerId: id }));
    const service = createReviewTransport(fetcher, true);
    await expect(service.read(id)).resolves.toMatchObject({ attemptId: id });
    await expect(service.read(id)).rejects.toThrow();
    expect(() => parseReviewDetail(detail)).toThrow();
  });

  it("settles via the expansion route with the pinned evaluator", async () => {
    const receipt = { attemptId: id, awardedPoints: 15, maxPoints: 25, status: "settled" };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(receipt));
    await expect(createReviewTransport(fetcher, true).settle(job, scores)).resolves.toBe(15);
    expect(fetcher).toHaveBeenCalledWith(`/api/v1/assessments/expansion/reviews/${id}/settle`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ evaluatorVersion: job.evaluatorVersion, criteria: scores }),
    });
  });
});
