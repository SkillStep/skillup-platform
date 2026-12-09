import { describe, expect, it } from "vitest";

import { buildCampaignAttributionCsv } from "./campaign-attribution-csv";

describe("buildCampaignAttributionCsv", () => {
  it("emits wide Daily report rows with ops + platform labels", () => {
    const csv = buildCampaignAttributionCsv({
      detailed: {
        platformByParameter: [],
        packageByParameter: [],
      },
      daily: [
        {
          date: "2026-10-08",
          subscriptions: 2,
          byPlatform: { T: 2 },
          byPackage: { "2": 2 },
          byParameter: { scotty: 2 },
          ops: {
            landingTraffic: 10,
            paywallTraffic: 9,
            heTraffic: 4,
            nonHeTraffic: 3,
            untaggedNetworkTraffic: 3,
            jazzcashPaywallTraffic: 5,
            mpinCount: 2,
            successCount: 2,
            failureCount: 0,
            failureReasons: [],
            insufficientBalanceCount: 1,
          },
        },
      ],
    });

    expect(csv).toContain("Traffic on landing page");
    expect(csv).toContain("Insufficient balance");
    expect(csv).toContain("TikTok");
    expect(csv).toContain("Total Sub");
    expect(csv).toContain("2026-10-08,10,9,4,3,3,5,2,2,0,(none),1");
    expect(csv).not.toContain(",none,");
  });
});
