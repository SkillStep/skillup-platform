import { describe, expect, it } from "vitest";

import { buildCampaignAttributionSpreadsheetXml } from "./campaign-attribution-xlsx";

describe("campaign attribution spreadsheet", () => {
  it("emits admin-shaped Daily report with ops + Detailed sheets", () => {
    const xml = buildCampaignAttributionSpreadsheetXml({
      detailed: {
        platformByParameter: [
          { date: "2026-10-14", platform: "T", parameter: "scotty", subscriptions: 2 },
          { date: "2026-10-14", platform: "D", parameter: "default", subscriptions: 1 },
        ],
        packageByParameter: [
          { date: "2026-10-14", package: "2", parameter: "scotty", subscriptions: 2 },
        ],
      },
      daily: [
        {
          date: "2026-10-14",
          subscriptions: 3,
          byPlatform: { T: 2, D: 1 },
          byPackage: { "2": 2 },
          byParameter: { scotty: 2, default: 1 },
          ops: {
            landingTraffic: 40,
            paywallTraffic: 38,
            heTraffic: 25,
            nonHeTraffic: 10,
            untaggedNetworkTraffic: 5,
            jazzcashPaywallTraffic: 18,
            mpinCount: 12,
            successCount: 3,
            failureCount: 1,
            failureReasons: [{ reason: "Timeout", count: 1 }],
            insufficientBalanceCount: 4,
          },
        },
      ],
    });
    expect(xml).toContain('ss:ID="Header"');
    expect(xml).toContain('ss:Color="#E8EAED"');
    expect(xml).toContain("Daily report");
    expect(xml).toContain("Traffic on landing page");
    expect(xml).toContain("Insufficient balance");
    expect(xml).toContain("TikTok");
    expect(xml).toContain("Default");
    expect(xml).toContain("Landing 2 (T)");
    expect(xml).toContain("Landing (Default)");
    expect(xml).toContain("scotty");
  });
});
