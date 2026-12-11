import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildLanding5Path,
  LANDING5_CAMPAIGN,
  normalizeLanding5Campaign,
  planCodeForLanding,
  planCodeForPackage,
} from "../../lib/landing-campaign";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("landing5 TikTok Interview campaign", () => {
  it("uses the client landing5 UTM structure", () => {
    expect(buildLanding5Path(LANDING5_CAMPAIGN)).toBe(
      "/landing5?utm=T&package=5&parameter=Interview&payment=jazzcash",
    );
    expect(normalizeLanding5Campaign({})).toEqual(LANDING5_CAMPAIGN);
    expect(planCodeForPackage("5")).toBe("premium-monthly");
    expect(planCodeForLanding("5", "landing5")).toBe("premium-monthly");
  });

  it("renders the Premium landing with shared JazzCash notice and TikTok analytics boot", () => {
    const subscribe = readFileSync(
      new URL("../mainLanding/landing-subscribe.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("LandingBanner");
    expect(source).toContain("/landing/tiktok-campaign-banner-web-interview.png");
    expect(source).toContain("/landing/tiktok-campaign-banner-mobile-interview.png");
    expect(source).toContain('landing="landing5"');
    expect(source).toContain("LandingAnalyticsBoot");
    expect(source).not.toContain("offerNotice");
    expect(subscribe).toContain(
      "Subscribe Now click kertay he aaj k din free trial milti hai. Us k bad PKR 990/month inclusive of tax lago hun gay.",
    );
    expect(source).toContain("buildLanding5Path");
    expect(source).toContain("normalizeLanding5Campaign");
    expect(source).toContain("What You Can Learn");
  });
});
