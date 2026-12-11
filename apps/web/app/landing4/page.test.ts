import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildLanding4Path,
  LANDING4_CAMPAIGN,
  normalizeLanding4Campaign,
  planCodeForLanding,
  planCodeForPackage,
} from "../../lib/landing-campaign";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("landing4 TikTok Ranchers vouchers campaign", () => {
  it("uses the client landing4 UTM structure", () => {
    expect(buildLanding4Path(LANDING4_CAMPAIGN)).toBe(
      "/landing4?utm=T&package=4&parameter=RanchersVouchers&payment=jazzcash",
    );
    expect(normalizeLanding4Campaign({})).toEqual(LANDING4_CAMPAIGN);
    expect(planCodeForPackage("4")).toBe("premium-monthly");
    expect(planCodeForLanding("4", "landing4")).toBe("premium-monthly");
  });

  it("renders the Premium landing with shared JazzCash notice and TikTok analytics boot", () => {
    const subscribe = readFileSync(
      new URL("../mainLanding/landing-subscribe.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("LandingBanner");
    expect(source).toContain("/landing/tiktok-campaign-banner-web-ranchers.png");
    expect(source).toContain("/landing/tiktok-campaign-banner-mobile-ranchers.png");
    expect(source).toContain('mobileNudgeUp="footer"');
    expect(source).toContain('landing="landing4"');
    expect(source).toContain("LandingAnalyticsBoot");
    expect(source).not.toContain("offerNotice");
    expect(subscribe).toContain(
      "Subscribe Now click kertay he aaj k din free trial milti hai. Us k bad PKR 990/month inclusive of tax lago hun gay.",
    );
    expect(source).toContain("buildLanding4Path");
    expect(source).toContain("normalizeLanding4Campaign");
    expect(source).toContain("What You Can Learn");
  });
});
