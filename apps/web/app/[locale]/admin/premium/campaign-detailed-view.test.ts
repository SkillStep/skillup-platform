import { describe, expect, it } from "vitest";

import {
  adNetworkDetailedTitle,
  buildCampaignDetailedPivotTables,
  dailyReportPlatformLabel,
  landingDetailedTitle,
} from "./campaign-detailed-view";

describe("campaign detailed view pivots", () => {
  it("maps platform codes to Maidan-style titles", () => {
    expect(adNetworkDetailedTitle("T")).toBe("TikTok");
    expect(adNetworkDetailedTitle("D")).toBeNull();
    expect(landingDetailedTitle("D")).toBe("Landing (Default)");
    expect(landingDetailedTitle("T")).toBe("Landing 2 (T)");
    expect(dailyReportPlatformLabel("D")).toBe("Default");
    expect(dailyReportPlatformLabel("T")).toBe("TikTok");
  });

  it("builds left TikTok + right Landing pivots from platform×parameter rows", () => {
    const { left, right } = buildCampaignDetailedPivotTables([
      { date: "2026-12-08", platform: "T", parameter: "scotty", subscriptions: 2 },
      { date: "2026-12-08", platform: "D", parameter: "default", subscriptions: 4 },
      { date: "2026-12-07", platform: "T", parameter: "scotty", subscriptions: 1 },
      { date: "2026-12-07", platform: "D", parameter: "default", subscriptions: 2 },
    ]);

    expect(left.map((table) => table.title)).toEqual(["TikTok"]);
    expect(right.map((table) => table.title)).toEqual(["Landing (Default)", "Landing 2 (T)"]);

    const tiktok = left[0];
    expect(tiktok?.parameters).toEqual(["scotty"]);
    expect(tiktok?.cells["2026-12-08"]?.["scotty"]).toBe(2);
    expect(tiktok?.totals["2026-12-08"]).toBe(2);

    const landingT = right.find((table) => table.title === "Landing 2 (T)");
    expect(landingT?.cells["2026-12-08"]?.["scotty"]).toBe(2);
    expect(landingT?.totals["2026-12-07"]).toBe(1);

    const landingDefault = right.find((table) => table.title === "Landing (Default)");
    expect(landingDefault?.parameters).toEqual(["default"]);
    expect(landingDefault?.cells["2026-12-08"]?.["default"]).toBe(4);
  });
});
