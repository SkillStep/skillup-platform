import { describe, expect, it } from "vitest";

import { buildCampaignAttributionCsv } from "./campaign-attribution-csv";

describe("buildCampaignAttributionCsv", () => {
  it("emits admin Daily attribution rows without ops funnel columns", () => {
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
        },
      ],
    });

    expect(csv).not.toContain("Traffic on landing page");
    expect(csv).not.toContain("Insufficient balance");
    expect(csv).toContain("TikTok");
    expect(csv).toContain("Total Sub");
    expect(csv).toContain("2026-10-08,2,2,2,2");
    expect(csv).not.toContain(",none,");
  });
});
