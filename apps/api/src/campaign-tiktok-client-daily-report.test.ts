import { describe, expect, it } from "vitest";

import type { CampaignOpsDailyMetrics } from "./campaign-ops-daily-metrics.js";
import {
  buildTikTokClientDailyReportCsv,
  buildTikTokClientDailyReportWorkbookXml,
  TIKTOK_CLIENT_DAILY_HEADERS,
} from "./campaign-tiktok-client-daily-report.js";

const sample: CampaignOpsDailyMetrics = {
  date: "2026-10-14",
  landingTraffic: 22,
  paywallTraffic: 22,
  heTraffic: 15,
  nonHeTraffic: 5,
  untaggedNetworkTraffic: 2,
  jazzcashPaywallTraffic: 10,
  mpinCount: 8,
  successCount: 2,
  failureCount: 1,
  failureReasons: [{ reason: "Incorrect MPIN", count: 1 }],
  insufficientBalanceCount: 3,
  trafficFilter: "tiktok_paid",
};

describe("TikTok client daily report", () => {
  it("builds a single-sheet workbook with the client column set", () => {
    const xml = buildTikTokClientDailyReportWorkbookXml([sample]);
    expect(xml).toContain('ss:Name="TikTok Daily"');
    for (const header of TIKTOK_CLIENT_DAILY_HEADERS) {
      expect(xml).toContain(header);
    }
    expect(xml).toContain("Incorrect MPIN (1)");
    expect(xml).not.toContain("Insufficient balance");
  });

  it("builds CSV without SkillUp paywall / insufficient-balance columns", () => {
    const csv = buildTikTokClientDailyReportCsv([sample]);
    expect(csv.split("\n")[0]).toBe(TIKTOK_CLIENT_DAILY_HEADERS.join(","));
    expect(csv).toContain("2026-10-14,22,15,5,10,8,2,1");
    expect(csv).not.toContain("insufficient");
  });
});
