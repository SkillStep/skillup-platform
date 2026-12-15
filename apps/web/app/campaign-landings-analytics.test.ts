import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  campaignDefaultsForLandingSlug,
  campaignLandingSlugFromPath,
  isCampaignLandingPath,
  normalizeCampaignForLandingSlug,
  planCodeForLanding,
} from "../lib/landing-campaign";

describe("campaign landings analytics coverage", () => {
  it("recognizes mainLanding and any /landingN path", () => {
    expect(isCampaignLandingPath("/mainLanding")).toBe(true);
    expect(isCampaignLandingPath("/landing2")).toBe(true);
    expect(isCampaignLandingPath("/landing99")).toBe(true);
    expect(campaignLandingSlugFromPath("/landing8")).toBe("landing8");
    expect(isCampaignLandingPath("/en")).toBe(false);
  });

  it("defaults unknown landingN to TikTok monthly attribution shape", () => {
    const defaults = campaignDefaultsForLandingSlug("landing8");
    expect(defaults).toEqual({
      utm: "T",
      package: "8",
      parameter: "landing8",
      payment: "jazzcash",
    });
    expect(planCodeForLanding(defaults.package, "landing8")).toBe("premium-monthly");
    expect(normalizeCampaignForLandingSlug("landing8", { parameter: "newoffer" }).parameter).toBe(
      "newoffer",
    );
  });

  it("root layout mounts CampaignLandingsAnalytics for scalable coverage", () => {
    const layout = readFileSync(new URL("./layout.tsx", import.meta.url), "utf8");
    expect(layout).toContain("CampaignLandingsAnalytics");
  });

  it("every apps/web/app/landing* page still boots analytics (global + page dedupe)", () => {
    const appDir = join(process.cwd(), "app");
    const landingDirs = readdirSync(appDir, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && /^landing\d+$/.test(entry.name),
    );
    expect(landingDirs.length).toBeGreaterThanOrEqual(6);
    for (const dir of landingDirs) {
      const page = readFileSync(join(appDir, dir.name, "page.tsx"), "utf8");
      expect(page).toContain("LandingAnalyticsBoot");
      expect(page).toContain(`landing="${dir.name}"`);
    }
  });
});
