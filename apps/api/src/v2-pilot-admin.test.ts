import { describe, expect, it, vi } from "vitest";

import { createV2PilotAdminService } from "./v2-pilot-admin.js";

const id = "e8007c13-8e30-432e-91b4-bb82ab3ae993";

describe("V2 pilot administration", () => {
  it("fails closed without an explicit enable", async () => {
    const connect = vi.fn();
    const service = createV2PilotAdminService({
      pool: { connect } as never,
      releaseSha: "fixture",
    });
    await expect(service.apply(id, id, { action: "withdraw" }, id)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it("rejects forged actor identity and unbounded grants before connecting", async () => {
    const connect = vi.fn();
    const service = createV2PilotAdminService({
      pool: { connect } as never,
      enabled: true,
      releaseSha: "fixture",
    });
    for (const body of [
      { action: "withdraw", publisherId: id },
      { action: "grant_learner", userId: id, durationHours: 721 },
    ]) {
      await expect(service.apply(id, id, body, id)).rejects.toThrow();
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it("rolls back denied administrative identity", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    const release = vi.fn();
    const service = createV2PilotAdminService({
      pool: { connect: async () => ({ query, release }) } as never,
      enabled: true,
      releaseSha: "fixture",
    });
    await expect(service.apply(id, id, { action: "withdraw" }, id)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(query.mock.calls[2]).toEqual(["rollback"]);
    expect(query.mock.calls[3]?.[0]).toContain("'denied'");
    expect(query).toHaveBeenCalledTimes(4);
    expect(release).toHaveBeenCalledOnce();
  });

  it("checks security administrator authority for emergency withdrawal", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    const release = vi.fn();
    const service = createV2PilotAdminService({
      pool: { connect: async () => ({ query, release }) } as never,
      enabled: true,
      releaseSha: "fixture",
    });
    await expect(
      service.apply(id, id, { action: "emergency_withdraw", reasonCode: "security" }, id),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(query.mock.calls[1]?.[1]).toEqual([id, "security_admin"]);
    expect(query.mock.calls[2]).toEqual(["rollback"]);
    expect(query.mock.calls[3]?.[0]).toContain("'denied'");
    expect(query).toHaveBeenCalledTimes(4);
    expect(release).toHaveBeenCalledOnce();
  });

  it("rolls back withdrawal if atomic audit persistence fails", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ allowed: true }] })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 1 })
      .mockRejectedValueOnce(new Error("Synthetic private failure"))
      .mockResolvedValueOnce({});
    const release = vi.fn();
    const service = createV2PilotAdminService({
      pool: { connect: async () => ({ query, release }) } as never,
      enabled: true,
      releaseSha: "fixture",
    });
    await expect(service.apply(id, id, { action: "withdraw" }, id)).rejects.toMatchObject({
      statusCode: 503,
      message: "Pilot administration unavailable.",
    });
    expect(query).toHaveBeenLastCalledWith("rollback");
    expect(release).toHaveBeenCalledOnce();
  });
});
