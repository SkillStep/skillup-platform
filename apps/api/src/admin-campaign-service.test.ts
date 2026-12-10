import { describe, expect, it } from "vitest";

import {
  attributesToMatchMap,
  buildCampaignTrackingUrl,
  CAMPAIGN_ATTRIBUTE_SLOT_COUNT,
} from "./admin-campaign-service.js";

describe("admin campaign URL generator", () => {
  it("appends filled attributes onto an absolute landing URL", () => {
    const url = buildCampaignTrackingUrl("https://skillupshop.codistan.org/landing2", [
      { key: "utm", value: "T" },
      { key: "package", value: "2" },
      { key: "parameter", value: "20percentoff" },
      { key: "payment", value: "jazzcash" },
      { key: "", value: "" },
      { key: "he", value: "" },
      { key: "utm_campaign", value: "spring" },
      { key: "x", value: "y" },
    ]);
    expect(url).toContain("https://skillupshop.codistan.org/landing2?");
    expect(url).toContain("utm=T");
    expect(url).toContain("package=2");
    expect(url).toContain("parameter=20percentoff");
    expect(url).toContain("payment=jazzcash");
    expect(url).toContain("utm_campaign=spring");
    expect(url).not.toContain("he=");
  });

  it("keeps relative landing paths relative", () => {
    expect(
      buildCampaignTrackingUrl("/landing2", [
        { key: "utm", value: "T" },
        { key: "package", value: "2" },
      ]),
    ).toBe("/landing2?utm=T&package=2");
  });

  it("exposes eight attribute slots in the match map only when filled", () => {
    expect(CAMPAIGN_ATTRIBUTE_SLOT_COUNT).toBe(8);
    expect(
      attributesToMatchMap([
        { key: "utm", value: "T" },
        { key: "package", value: "" },
        { key: "", value: "ignored" },
      ]),
    ).toEqual({ utm: "T" });
  });
});
