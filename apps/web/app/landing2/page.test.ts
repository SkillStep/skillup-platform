import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildLanding2Path,
  LANDING2_CAMPAIGN,
  normalizeLanding2Campaign,
  planCodeForLanding,
  planCodeForPackage,
} from "../../lib/landing-campaign";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("landing2 TikTok scotty campaign", () => {
  it("uses the client landing2 UTM structure", () => {
    expect(buildLanding2Path(LANDING2_CAMPAIGN)).toBe(
      "/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash",
    );
    expect(normalizeLanding2Campaign({})).toEqual(LANDING2_CAMPAIGN);
    expect(planCodeForPackage("2")).toBe("premium-yearly");
    expect(planCodeForLanding("2", "landing2")).toBe("premium-monthly");
  });

  it("renders the Premium landing with shared JazzCash notice and TikTok analytics boot", () => {
    const subscribe = readFileSync(
      new URL("../mainLanding/landing-subscribe.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("LandingBanner");
    expect(source).toContain("/landing/tiktok-campaign-banner-web-scotty.png");
    expect(source).toContain("/landing/tiktok-campaign-banner-mobile-scotty.png");
    expect(source).toContain('landing="landing2"');
    expect(source).toContain("LandingAnalyticsBoot");
    expect(source).not.toContain("offerNotice");
    expect(subscribe).toContain(
      "Subscribe Now click kertay he aaj k din free trial milti hai. Us k bad PKR 990/month inclusive of tax lago hun gay.",
    );
    expect(source).toContain("buildLanding2Path");
    expect(source).toContain("normalizeLanding2Campaign");
    expect(source).toContain("What You Can Learn");
  });
});
