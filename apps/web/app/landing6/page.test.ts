import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildLanding6Path,
  LANDING6_CAMPAIGN,
  normalizeLanding6Campaign,
  planCodeForLanding,
  planCodeForPackage,
} from "../../lib/landing-campaign";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("landing6 TikTok Fiverr order campaign", () => {
  it("uses the client landing6 UTM structure", () => {
    expect(buildLanding6Path(LANDING6_CAMPAIGN)).toBe(
      "/landing6?utm=T&package=6&parameter=Fiverorder&payment=jazzcash",
    );
    expect(normalizeLanding6Campaign({})).toEqual(LANDING6_CAMPAIGN);
    expect(planCodeForPackage("6")).toBe("premium-monthly");
    expect(planCodeForLanding("6", "landing6")).toBe("premium-monthly");
  });

  it("renders the Premium landing with shared JazzCash notice and TikTok analytics boot", () => {
    const subscribe = readFileSync(
      new URL("../mainLanding/landing-subscribe.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("LandingBanner");
    expect(source).toContain("/landing/tiktok-campaign-banner-web-fiverr.png");
    expect(source).toContain("/landing/tiktok-campaign-banner-mobile-fiverr.png");
    expect(source).toContain("mobileFitContain");
    expect(source).toContain("aboveFoldNatural");
    expect(source).toContain('landing="landing6"');
    expect(source).toContain("LandingAnalyticsBoot");
    expect(source).not.toContain("offerNotice");
    expect(subscribe).toContain(
      "Subscribe Now click kertay he aaj k din free trial milti hai. Us k bad PKR 990/month inclusive of tax lago hun gay.",
    );
    expect(source).toContain("buildLanding6Path");
    expect(source).toContain("normalizeLanding6Campaign");
    expect(source).toContain("What You Can Learn");
  });
});
