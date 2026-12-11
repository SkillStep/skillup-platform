import { describe, expect, it, vi } from "vitest";

import { createAssessmentTransport, parseAssessmentSession } from "./v2-assessment-transport";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const fixture = {
  sessionId: id,
  assessmentVersionId: id,
  expiresAt: "2026-12-02T10:00:00.000Z",
  maximum: 150,
  earned: 0,
  complete: false,
  passed: null,
  pendingAttempts: 0,
  items: Array.from({ length: 12 }, (_, ordinal) => ({
    itemId: `e8007c13-8e30-432e-91b4-${String(ordinal).padStart(12, "0")}`,
    ordinal,
    prompt: "Synthetic workplace question",
    points: ordinal < 10 ? 10 : 25,
    attemptsUsed: 0,
    bestPoints: null,
    pending: false,
    ...(ordinal < 10
      ? {
          type: "choice",
          options: ["a", "b", "c", "d"].map((key) => ({ id: key, label: key })),
          selectionLimit: 1,
        }
      : { type: "written", maxLength: 500 }),
  })),
};

function json(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200 });
}

describe("V2 authenticated assessment transport", () => {
  it("rejects unexpected private data and inconsistent aggregate scores", () => {
    expect(parseAssessmentSession(fixture).items).toHaveLength(12);
    expect(() => parseAssessmentSession({ ...fixture, privateResponse: "synthetic" })).toThrow();
    expect(() => parseAssessmentSession({ ...fixture, earned: 10 })).toThrow();
  });

  it("starts by canonical module and locale with private same-origin transport", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(json(fixture));
    const service = createAssessmentTransport(fetcher);
    await expect(service.start(id, "en")).resolves.toMatchObject({ sessionId: id });
    expect(fetcher).toHaveBeenCalledWith(`/api/v1/assessments/v2/modules/${id}/sessions`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale: "en" }),
    });
  });

  it("refreshes authoritative progress after a receipt and preserves the retry key", async () => {
    const receipt = { attemptId: id, status: "settled", awardedPoints: 10, maxPoints: 10 };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(receipt))
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(json(receipt))
      .mockResolvedValueOnce(json(fixture));
    const service = createAssessmentTransport(fetcher);
    const answer = { type: "choice" as const, selected: ["a"] };
    await expect(service.submitAndRefresh(id, id, id, answer)).rejects.toThrow();
    await expect(service.submitAndRefresh(id, id, id, answer)).resolves.toMatchObject({
      sessionId: id,
    });
    expect(fetcher.mock.calls[0]).toEqual(fetcher.mock.calls[2]);
  });

  it("rejects unavailable sessions and does not read after an invalid receipt", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        json({ attemptId: id, status: "pending", awardedPoints: 10, maxPoints: 10 }),
      );
    const service = createAssessmentTransport(fetcher);
    await expect(service.read(id)).rejects.toMatchObject({ status: 404 });
    await expect(
      service.submitAndRefresh(id, id, id, { type: "choice", selected: ["a"] }),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
