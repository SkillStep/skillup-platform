import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildLanding3Path,
  LANDING3_CAMPAIGN,
  normalizeLanding3Campaign,
  planCodeForLanding,
  planCodeForPackage,
} from "../../lib/landing-campaign";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("landing3 TikTok AI tools campaign", () => {
  it("uses the client landing3 UTM structure", () => {
    expect(buildLanding3Path(LANDING3_CAMPAIGN)).toBe(
      "/landing3?utm=T&package=3&parameter=3AItools&payment=jazzcash",
    );
    expect(normalizeLanding3Campaign({})).toEqual(LANDING3_CAMPAIGN);
    expect(planCodeForPackage("3")).toBe("premium-monthly");
    expect(planCodeForLanding("3", "landing3")).toBe("premium-monthly");
  });

  it("renders the Premium landing with shared JazzCash notice and TikTok analytics boot", () => {
    const subscribe = readFileSync(
      new URL("../mainLanding/landing-subscribe.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("LandingBanner");
    expect(source).toContain("/landing/tiktok-campaign-banner-web-aitools.png");
    expect(source).toContain("/landing/tiktok-campaign-banner-mobile-aitools.png");
    expect(source).toContain('mobileNudgeUp="more"');
    expect(source).toContain('landing="landing3"');
    expect(source).toContain("LandingAnalyticsBoot");
    expect(source).not.toContain("offerNotice");
    expect(subscribe).toContain(
      "Subscribe Now click kertay he aaj k din free trial milti hai. Us k bad PKR 990/month inclusive of tax lago hun gay.",
    );
    expect(source).toContain("buildLanding3Path");
    expect(source).toContain("normalizeLanding3Campaign");
    expect(source).toContain("What You Can Learn");
  });
});
