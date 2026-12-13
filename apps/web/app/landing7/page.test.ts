import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildLanding7Path,
  LANDING7_CAMPAIGN,
  normalizeLanding7Campaign,
  planCodeForLanding,
  planCodeForPackage,
} from "../../lib/landing-campaign";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("landing7 TikTok English Seekho campaign", () => {
  it("uses the client landing7 UTM structure", () => {
    expect(buildLanding7Path(LANDING7_CAMPAIGN)).toBe(
      "/landing7?utm=T&package=7&parameter=englishseekho&payment=jazzcash",
    );
    expect(normalizeLanding7Campaign({})).toEqual(LANDING7_CAMPAIGN);
    expect(planCodeForPackage("7")).toBe("premium-monthly");
    expect(planCodeForLanding("7", "landing7")).toBe("premium-monthly");
  });

  it("renders the Premium landing with shared JazzCash notice and TikTok analytics boot", () => {
    const subscribe = readFileSync(
      new URL("../mainLanding/landing-subscribe.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("LandingBanner");
    expect(source).toContain("/landing/tiktok-campaign-banner-web-englishseekho.png");
    expect(source).toContain("/landing/tiktok-campaign-banner-mobile-englishseekho.png");
    expect(source).toContain("mobileFitContain");
    expect(source).toContain("aboveFoldNatural");
    expect(source).toContain('landing="landing7"');
    expect(source).toContain("LandingAnalyticsBoot");
    expect(source).not.toContain("offerNotice");
    expect(subscribe).toContain(
      "Subscribe Now click kertay he aaj k din free trial milti hai. Us k bad PKR 990/month inclusive of tax lago hun gay.",
    );
    expect(source).toContain("buildLanding7Path");
    expect(source).toContain("normalizeLanding7Campaign");
    expect(source).toContain("What You Can Learn");
  });
});
