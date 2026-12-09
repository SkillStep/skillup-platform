import { describe, expect, it } from "vitest";

import {
  buildCampaignAttributionSpreadsheetXml,
  buildTikTokClientDailySpreadsheetXml,
} from "./campaign-attribution-xlsx";

describe("campaign attribution spreadsheet", () => {
  it("emits admin Daily attribution + Detailed sheets without ops funnel columns", () => {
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
        },
      ],
    });
    expect(xml).toContain('ss:ID="Header"');
    expect(xml).toContain('ss:Color="#E8EAED"');
    expect(xml).toContain("Daily report");
    expect(xml).not.toContain("Traffic on landing page");
    expect(xml).not.toContain("Insufficient balance");
    expect(xml).toContain("TikTok");
    expect(xml).toContain("Default");
    expect(xml).toContain("Landing 2 (T)");
    expect(xml).toContain("Landing (Default)");
    expect(xml).toContain("scotty");
    expect(xml).toContain("Total Sub");
  });

  it("builds TikTok Excel with daily ops plus campaign-wise history sheets", () => {
    const xml = buildTikTokClientDailySpreadsheetXml({
      basic: [
        {
          date: "2026-12-04",
          platform: "T",
          package: "2",
          parameter: "scotty",
          subscriptions: 1,
        },
        {
          date: "2026-12-04",
          platform: "D",
          package: "default",
          parameter: "default",
          subscriptions: 2,
        },
      ],
      detailed: {
        platformByParameter: [
          { date: "2026-12-04", platform: "T", parameter: "scotty", subscriptions: 1 },
        ],
        packageByParameter: [
          { date: "2026-12-04", package: "2", parameter: "scotty", subscriptions: 1 },
        ],
      },
      daily: [
        {
          date: "2026-12-04",
          subscriptions: 1,
          byPlatform: { T: 1 },
          byPackage: { "2": 1 },
          byParameter: { scotty: 1 },
          tiktokPaidOps: {
            landingTraffic: 5,
            paywallTraffic: 5,
            heTraffic: 2,
            nonHeTraffic: 1,
            untaggedNetworkTraffic: 2,
            jazzcashPaywallTraffic: 3,
            mpinCount: 1,
            successCount: 1,
            failureCount: 0,
            failureReasons: [],
            insufficientBalanceCount: 0,
          },
        },
      ],
    });
    expect(xml).toContain("TikTok Daily");
    expect(xml).toContain("Recovery Notes");
    expect(xml).toContain("Campaign Basic");
    expect(xml).toContain("Traffic on Landing Page");
    expect(xml).toContain("scotty");
    expect(xml).toContain("Landing 2 (T)");
    expect(xml).not.toContain("Landing (Default)");
  });

  it("marks unrecovered pre-ttclid-field days as Tracking Data Unavailable for landing", () => {
    const xml = buildTikTokClientDailySpreadsheetXml({
      basic: [],
      detailed: { platformByParameter: [], packageByParameter: [] },
      daily: [
        {
          date: "2026-12-09",
          subscriptions: 0,
          byPlatform: {},
          byPackage: {},
          byParameter: {},
          tiktokPaidOps: {
            landingTraffic: 10,
            paywallTraffic: 10,
            heTraffic: 0,
            nonHeTraffic: 0,
            untaggedNetworkTraffic: 10,
            jazzcashPaywallTraffic: 2,
            mpinCount: 2,
            successCount: 2,
            failureCount: 0,
            failureReasons: [],
            insufficientBalanceCount: 0,
          },
        },
      ],
    });
    expect(xml).toContain("2026-12-04");
    expect(xml).toContain("2026-12-05");
    expect(xml).toContain("2026-12-06");
    expect(xml).toContain("Tracking Data Unavailable");
  });
});
