import { describe, expect, it, vi } from "vitest";

import { loadCampaignOpsDailyMetricsByDateRange } from "./campaign-ops-daily-metrics.js";

describe("campaign ops daily metrics", () => {
  it("counts wallet-link success/failure separately from insufficient balance", async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (
          sql.includes("from commercial_events") &&
          sql.includes("event_name in") &&
          !sql.includes("he_tag")
        ) {
          return {
            rows: [
              { date: "2026-10-14", event_name: "landing_view", count: "40" },
              { date: "2026-10-14", event_name: "paywall_viewed", count: "38" },
            ],
          };
        }
        if (sql.includes("he_tag")) {
          return {
            rows: [
              { date: "2026-10-14", event_name: "landing_view", he_tag: "1", count: "25" },
              { date: "2026-10-14", event_name: "landing_view", he_tag: "0", count: "10" },
              { date: "2026-10-14", event_name: "landing_view", he_tag: null, count: "5" },
            ],
          };
        }
        if (
          sql.includes("from jazzcash_wallet_link_intents") &&
          sql.includes("created_at >=") &&
          !sql.includes("status in")
        ) {
          return { rows: [{ date: "2026-10-14", count: "18" }] };
        }
        if (
          sql.includes("from jazzcash_wallet_link_intents") &&
          sql.includes("status in ('completed', 'failed')")
        ) {
          return {
            rows: [
              { date: "2026-10-14", status: "completed", count: "7" },
              { date: "2026-10-14", status: "failed", count: "3" },
            ],
          };
        }
        if (
          sql.includes("from jazzcash_wallet_link_intents") &&
          sql.includes("status = 'failed'")
        ) {
          return {
            rows: [
              { date: "2026-10-14", reason: "Incorrect MPIN", count: "2" },
              { date: "2026-10-14", reason: "Invalid OTP", count: "1" },
            ],
          };
        }
        if (sql.includes("from payment_orders") && sql.includes("insufficient")) {
          return { rows: [{ date: "2026-10-14", count: "5" }] };
        }
        return { rows: [] };
      }),
    };

    const rows = await loadCampaignOpsDailyMetricsByDateRange(pool as never, {
      from: new Date("2026-10-13T19:00:00.000Z"),
      to: new Date("2026-10-14T19:00:00.000Z"),
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      date: "2026-10-14",
      landingTraffic: 40,
      paywallTraffic: 38,
      heTraffic: 25,
      nonHeTraffic: 10,
      untaggedNetworkTraffic: 5,
      jazzcashPaywallTraffic: 18,
      mpinCount: 10,
      successCount: 7,
      failureCount: 3,
      insufficientBalanceCount: 5,
      trafficFilter: "all",
    });
    expect(rows[0]?.failureReasons).toEqual([
      { reason: "Incorrect MPIN", count: 2 },
      { reason: "Invalid OTP", count: 1 },
    ]);
  });

  it("applies ttclid filter for TikTok paid traffic", async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        expect(sql).toMatch(/ttclid/);
        return { rows: [] };
      }),
    };

    await loadCampaignOpsDailyMetricsByDateRange(pool as never, {
      from: new Date("2026-10-13T19:00:00.000Z"),
      to: new Date("2026-10-14T19:00:00.000Z"),
      trafficFilter: "tiktok_paid",
    });

    expect(pool.query).toHaveBeenCalled();
  });
});
