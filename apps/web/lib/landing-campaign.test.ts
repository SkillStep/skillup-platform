import { describe, expect, it } from "vitest";

import {
  buildDynamicLandingPath,
  buildLanding2Path,
  buildLanding3Path,
  buildLanding4Path,
  buildLanding5Path,
  buildLanding6Path,
  buildLanding7Path,
  buildLandingPath,
  DEFAULT_LANDING_CAMPAIGN,
  LANDING2_CAMPAIGN,
  LANDING3_CAMPAIGN,
  LANDING4_CAMPAIGN,
  LANDING5_CAMPAIGN,
  LANDING6_CAMPAIGN,
  LANDING7_CAMPAIGN,
  landingOfferNotice,
  normalizeLanding2Campaign,
  normalizeLanding3Campaign,
  normalizeLanding4Campaign,
  normalizeLanding5Campaign,
  normalizeLanding6Campaign,
  normalizeLanding7Campaign,
  normalizeLandingCampaign,
  planCodeForLanding,
  planCodeForPackage,
} from "./landing-campaign";

describe("landing-campaign", () => {
  it("keeps SkillUp landings on monthly checkout even when package=2", () => {
    for (const pack of ["yearly", "2"]) {
      const monthly = planCodeForLanding(pack, "mainLanding");
      expect(landingOfferNotice(monthly, "PKR 990/month")).toContain("PKR 990/month");
      expect(planCodeForLanding(pack, "landing")).toBe("premium-monthly");
      expect(planCodeForLanding(pack, "landing2")).toBe("premium-monthly");
    }
  });

  it("builds the dynamic /landing campaign URL", () => {
    expect(buildDynamicLandingPath(DEFAULT_LANDING_CAMPAIGN)).toBe(
      "/landing?utm=D&package=default&parameter=default&payment=jazzcash",
    );
  });

  it("builds the client-approved mainLanding UTM URL", () => {
    expect(buildLandingPath(DEFAULT_LANDING_CAMPAIGN)).toBe(
      "/mainLanding?utm=D&package=default&parameter=default&payment=jazzcash",
    );
  });

  it("builds the client landing2 scotty UTM URL", () => {
    expect(buildLanding2Path(LANDING2_CAMPAIGN)).toBe(
      "/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash",
    );
    expect(normalizeLanding2Campaign({})).toEqual(LANDING2_CAMPAIGN);
  });

  it("builds landing3–7 TikTok campaign UTM URLs", () => {
    expect(buildLanding3Path(LANDING3_CAMPAIGN)).toBe(
      "/landing3?utm=T&package=3&parameter=3AItools&payment=jazzcash",
    );
    expect(buildLanding4Path(LANDING4_CAMPAIGN)).toBe(
      "/landing4?utm=T&package=4&parameter=RanchersVouchers&payment=jazzcash",
    );
    expect(buildLanding5Path(LANDING5_CAMPAIGN)).toBe(
      "/landing5?utm=T&package=5&parameter=Interview&payment=jazzcash",
    );
    expect(buildLanding6Path(LANDING6_CAMPAIGN)).toBe(
      "/landing6?utm=T&package=6&parameter=Fiverorder&payment=jazzcash",
    );
    expect(buildLanding7Path(LANDING7_CAMPAIGN)).toBe(
      "/landing7?utm=T&package=7&parameter=englishseekho&payment=jazzcash",
    );
    expect(normalizeLanding3Campaign({})).toEqual(LANDING3_CAMPAIGN);
    expect(normalizeLanding4Campaign({})).toEqual(LANDING4_CAMPAIGN);
    expect(normalizeLanding5Campaign({})).toEqual(LANDING5_CAMPAIGN);
    expect(normalizeLanding6Campaign({})).toEqual(LANDING6_CAMPAIGN);
    expect(normalizeLanding7Campaign({})).toEqual(LANDING7_CAMPAIGN);
  });

  it("normalizes missing campaign params to defaults", () => {
    expect(normalizeLandingCampaign({ utm: "M", package: "2" })).toEqual({
      utm: "M",
      package: "2",
      parameter: "default",
      payment: "jazzcash",
    });
    expect(planCodeForPackage("default")).toBe("premium-monthly");
    expect(planCodeForPackage("2")).toBe("premium-yearly");
    expect(planCodeForPackage("9")).toBe("premium-monthly");
    expect(planCodeForLanding("2", "landing2")).toBe("premium-monthly");
    expect(planCodeForLanding("yearly", "landing2")).toBe("premium-monthly");
    expect(planCodeForLanding("2", "mainLanding")).toBe("premium-monthly");
    expect(planCodeForLanding("2", "landing")).toBe("premium-monthly");
    expect(planCodeForLanding("3", "landing3")).toBe("premium-monthly");
    expect(planCodeForLanding("4", "landing4")).toBe("premium-monthly");
    expect(planCodeForLanding("5", "landing5")).toBe("premium-monthly");
    expect(planCodeForLanding("6", "landing6")).toBe("premium-monthly");
    expect(planCodeForLanding("2", "landing6")).toBe("premium-monthly");
    expect(planCodeForLanding("7", "landing7")).toBe("premium-monthly");
    expect(planCodeForLanding("2", "landing7")).toBe("premium-monthly");
    // Future /landingN routes stay monthly without editing MONTHLY sets.
    expect(planCodeForLanding("8", "landing8")).toBe("premium-monthly");
    expect(planCodeForLanding("2", "landing99")).toBe("premium-monthly");
  });
});
