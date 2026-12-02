import { describe, expect, it, vi } from "vitest";

import { createV2WrittenQueueService } from "./v2-written-queue.js";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";
const fixture = {
  attemptId: id,
  leaseToken: id,
  evaluatorVersion: "rubric-fixture",
  modelRevision: "model-fixture",
};

describe("V2 written queue transport service", () => {
  it("never queries the database while disabled", async () => {
    const query = vi.fn();
    const service = createV2WrittenQueueService({ pool: { query } as never });
    await expect(service.claim(120)).rejects.toMatchObject({ statusCode: 404 });
    expect(query).not.toHaveBeenCalled();
  });

  it("returns lease metadata and accepts only scores or retry status", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [fixture] })
      .mockResolvedValueOnce({ rows: [{ id }] })
      .mockResolvedValueOnce({ rows: [{ state: "exhausted" }] });
    const service = createV2WrittenQueueService({ pool: { query } as never, enabled: true });
    await expect(service.claim(120)).resolves.toEqual(fixture);
    await expect(
      service.complete(id, { leaseToken: id, scores: [1, 2, 3, 4, 5] }),
    ).resolves.toEqual({
      attemptId: id,
      state: "review",
    });
    await expect(service.fail(id, { leaseToken: id, retryable: false })).resolves.toEqual({
      attemptId: id,
      state: "exhausted",
    });
    expect(query).toHaveBeenLastCalledWith("select v2_fail_written_job($1, $2, $3) as state", [
      id,
      id,
      false,
    ]);
  });

  it("rejects injected payload and sanitizes stale lease errors", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ ...fixture, privateResponse: "synthetic" }] })
      .mockRejectedValueOnce({ code: "42501", detail: "synthetic private error" });
    const service = createV2WrittenQueueService({ pool: { query } as never, enabled: true });
    await expect(service.claim(120)).rejects.toMatchObject({ statusCode: 503 });
    await expect(service.fail(id, { leaseToken: id, retryable: true })).rejects.toMatchObject({
      statusCode: 404,
      message: "Written lease unavailable.",
    });
    await expect(
      service.fail(id, { leaseToken: id, retryable: true, errorMessage: "synthetic" }),
    ).rejects.toThrow();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
