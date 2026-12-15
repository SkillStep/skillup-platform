import { describe, expect, it, vi } from "vitest";

import {
  createExpansionTransport,
  parseCourseProjection,
  parseExpansionRun,
} from "./expansion-transport";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const other = "e8007c13-8e30-432e-91b4-bb82ab3ae994";
const score = { earned: 0, maximum: 150, complete: false, scoreOutOf100: 0, passed: null };
const fixture = {
  runId: id,
  state: "active",
  unlockAt: null,
  score,
  next: {
    slotId: "synthetic-slot",
    variantId: "synthetic-variant",
    definition: {
      type: "choice",
      prompt: "Synthetic question",
      options: [
        { id: "a", label: "Option A" },
        { id: "b", label: "Option B" },
      ],
      selectionLimit: 1,
    },
    attemptsRemaining: 2,
    hint: null,
  },
};
const moduleFixture = { moduleId: id, state: "not_started", score: null, unlockAt: null };
function json(value: unknown) {
  return new Response(JSON.stringify(value), { status: 200 });
}

describe("expansion assessment transport regression", () => {
  it("projects only public fields and rejects inconsistent pass or lock state", () => {
    const parsed = parseExpansionRun({
      ...fixture,
      privatePayload: "synthetic-private",
      next: {
        ...fixture.next,
        definition: { ...fixture.next.definition, correctOptionKeys: ["a"] },
      },
    });
    expect(parsed).toEqual(fixture);
    expect(() => parseExpansionRun({ ...fixture, state: "locked" })).toThrow();
    expect(() => parseExpansionRun({ ...fixture, score: { ...score, passed: true } })).toThrow();
    expect(() =>
      parseExpansionRun({
        ...fixture,
        score: { ...score, complete: true, earned: 104, passed: true },
      }),
    ).toThrow();
  });

  it("rejects duplicate modules or more than six modules in a course", () => {
    const courseResult = { score: null, passed: null };
    expect(parseCourseProjection({ modules: [moduleFixture], courseResult }).modules).toHaveLength(
      1,
    );
    expect(() =>
      parseCourseProjection({ modules: [moduleFixture, moduleFixture], courseResult }),
    ).toThrow();
    expect(() =>
      parseCourseProjection({ modules: Array(7).fill(moduleFixture), courseResult }),
    ).toThrow();
  });

  it("rejects mismatched run identities and unavailable results", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ ...fixture, runId: other }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const transport = createExpansionTransport(fetcher);
    await expect(transport.read(id)).rejects.toThrow();
    await expect(transport.read(id)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledWith(`/api/v1/assessments/expansion/runs/${id}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
    });
  });

  it("reuses the identical submission when the receipt succeeds but refresh fails", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ accepted: true }))
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(json({ accepted: true }))
      .mockResolvedValueOnce(json(fixture));
    const transport = createExpansionTransport(fetcher);
    const payload = {
      slotId: "synthetic-slot",
      variantId: "synthetic-variant",
      requestKey: other,
      response: { type: "choice" as const, selected: ["a"] },
    };
    await expect(transport.submit(id, payload)).rejects.toThrow();
    await expect(transport.submit(id, payload)).resolves.toEqual(fixture);
    expect(fetcher.mock.calls[0]).toEqual(fetcher.mock.calls[2]);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
