import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";

import { registerAdminCampaignRoutes } from "./admin-campaign-routes.js";
import { createAdminCampaignService } from "./admin-campaign-service.js";

const reports = vi.hoisted(() => ({
  daily: vi.fn(),
  attribution: vi.fn(),
}));
vi.mock("./campaign-ops-daily-metrics.js", () => ({
  loadCampaignOpsDailyMetricsByDateRange: reports.daily,
}));
vi.mock("./premium-campaign-attribution-report.js", () => ({
  loadCampaignAttributionReport: reports.attribution,
}));

const id = "11111111-1111-4111-8111-111111111111";
const from = new Date("2026-12-01T00:00:00.000Z");
const to = new Date("2026-12-02T00:00:00.000Z");
const range = { from, to };
const attributes = [
  { key: "utm", value: "T" },
  { key: "package", value: "2" },
  { key: "parameter", value: "synthetic" },
];
const match = { utm: "T", package: "2", parameter: "synthetic" };

function serviceFixture() {
  const query = vi.fn().mockResolvedValue({
    rows: [
      {
        id,
        name: "Synthetic campaign",
        landing_page_url: "/landing2",
        generated_url: "/landing2?utm=T",
        attributes,
        status: "active",
        created_at: from.toISOString(),
        updated_at: from.toISOString(),
      },
    ],
  });
  const pool = { query } as unknown as Parameters<typeof createAdminCampaignService>[0]["pool"];
  const service = createAdminCampaignService({ pool, adminService: { audit: vi.fn() } });
  return { service, pool, query };
}

describe("selected campaign reporting regression", () => {
  it("keeps daily conversion paid-only while attribution uses the same campaign without that filter", async () => {
    reports.daily.mockReset().mockResolvedValue([]);
    reports.attribution.mockReset().mockResolvedValue({ totals: { subscriptions: 2 } });
    const { service, pool, query } = serviceFixture();

    await expect(service.dailyLogs(id, range)).resolves.toMatchObject({
      campaign: { id },
      rows: [],
    });
    await expect(service.attributionReport(id, range)).resolves.toMatchObject({
      campaign: { id },
      report: { totals: { subscriptions: 2 } },
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("where id = $1"), [id]);
    expect(reports.daily).toHaveBeenCalledExactlyOnceWith(pool, {
      from,
      to,
      trafficFilter: "tiktok_paid",
      attributeMatch: match,
    });
    expect(reports.attribution).toHaveBeenCalledExactlyOnceWith(
      pool,
      { preset: "custom", aggregation: "daily", from: from.toISOString(), to: to.toISOString() },
      expect.any(Date),
      { attributeMatch: match },
    );
  });

  it("rejects unknown campaign IDs without querying either report", async () => {
    reports.daily.mockReset();
    reports.attribution.mockReset();
    const { service, query } = serviceFixture();
    query.mockResolvedValue({ rows: [] });

    await expect(service.dailyLogs(id, range)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.attributionReport(id, range)).rejects.toMatchObject({ statusCode: 404 });
    expect(reports.daily).not.toHaveBeenCalled();
    expect(reports.attribution).not.toHaveBeenCalled();
  });

  it("protects both report routes and forwards the selected campaign and date range", async () => {
    const app = Fastify();
    const dailyLogs = vi.fn().mockResolvedValue({ campaign: { id }, rows: [] });
    const attributionReport = vi.fn().mockResolvedValue({ campaign: { id }, report: {} });
    const resolveIdentity = vi.fn().mockResolvedValue(null);
    const audit = vi.fn();
    const config = { SESSION_COOKIE_NAME: "skillup_session" };
    const authService = { resolveSession: vi.fn().mockResolvedValue({ id }) };
    registerAdminCampaignRoutes(app, {
      config,
      authService,
      adminService: { resolveIdentity, audit },
      campaignService: { dailyLogs, attributionReport },
    } as unknown as Parameters<typeof registerAdminCampaignRoutes>[1]);

    try {
      const query = `?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
      const headers = { cookie: "skillup_session=synthetic-session" };
      const dailyUrl = `/v1/admin/campaigns/${id}/daily-logs${query}`;
      const attributionUrl = `/v1/admin/campaigns/${id}/attribution-report${query}`;
      for (const url of [dailyUrl, attributionUrl]) {
        expect((await app.inject({ url })).statusCode).toBe(401);
        expect((await app.inject({ url, headers })).statusCode).toBe(403);
      }
      expect(dailyLogs).not.toHaveBeenCalled();
      expect(attributionReport).not.toHaveBeenCalled();
      expect(audit).toHaveBeenCalledTimes(2);

      resolveIdentity.mockResolvedValue({
        userId: id,
        roles: [],
        capabilities: ["premium.report.read"],
      });
      expect((await app.inject({ url: dailyUrl, headers })).statusCode).toBe(200);
      expect((await app.inject({ url: attributionUrl, headers })).statusCode).toBe(200);
      expect(dailyLogs).toHaveBeenCalledExactlyOnceWith(id, range);
      expect(attributionReport).toHaveBeenCalledExactlyOnceWith(id, range);
    } finally {
      await app.close();
    }
  });
});
