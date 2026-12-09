import { describe, expect, it } from "vitest";

import {
  hasPaidTikTokClickId,
  PremiumAttributionInputSchema,
  sanitizePremiumAttribution,
} from "./premium-attribution.js";

describe("sanitizePremiumAttribution", () => {
  it("returns empty object for non-objects", () => {
    expect(sanitizePremiumAttribution(null)).toEqual({});
    expect(sanitizePremiumAttribution(undefined)).toEqual({});
    expect(sanitizePremiumAttribution(["utm", "T"])).toEqual({});
    expect(sanitizePremiumAttribution("Tiktok")).toEqual({});
  });

  it("allowlists keys and copies utm to utm_source", () => {
    expect(
      sanitizePremiumAttribution({
        utm: "T",
        package: "2",
        parameter: "20percentoff",
        payment: "jazzcash",
        landing: "landing2",
        landingPath: "/landing2?utm=T&package=2&parameter=20percentoff&payment=jazzcash",
        otp: "123456",
        msisdn: "03123456789",
      }),
    ).toEqual({
      utm: "T",
      utm_source: "T",
      package: "2",
      parameter: "20percentoff",
      payment: "jazzcash",
      landing: "landing2",
      landingPath: "/landing2?utm=T&package=2&parameter=20percentoff&payment=jazzcash",
    });
  });

  it("clips string lengths", () => {
    const result = sanitizePremiumAttribution({
      utm: "x".repeat(100),
      landingPath: "y".repeat(200),
    });
    expect(result.utm?.length).toBe(80);
    expect(result.utm_source?.length).toBe(80);
    expect(result.landingPath?.length).toBe(120);
  });

  it("preserves omitFromCampaignReport when boolean", () => {
    expect(
      sanitizePremiumAttribution({
        utm: "T",
        omitFromCampaignReport: true,
      }),
    ).toEqual({
      utm: "T",
      utm_source: "T",
      omitFromCampaignReport: true,
    });
  });
});

describe("PremiumAttributionInputSchema", () => {
  it("accepts empty and campaign-shaped bodies", () => {
    expect(PremiumAttributionInputSchema.parse({})).toEqual({});
    expect(
      PremiumAttributionInputSchema.parse({
        utm: "D",
        package: "default",
        parameter: "default",
        payment: "jazzcash",
        landing: "mainLanding",
      }),
    ).toMatchObject({
      utm: "D",
      package: "default",
      parameter: "default",
      payment: "jazzcash",
      landing: "mainLanding",
    });
  });

  it("rejects unknown client keys", () => {
    expect(() =>
      PremiumAttributionInputSchema.parse({
        utm: "T",
        otp: "123456",
      }),
    ).toThrow();
  });

  it("accepts ttclid for TikTok Events API matching", () => {
    expect(
      PremiumAttributionInputSchema.parse({
        utm: "T",
        package: "2",
        parameter: "scotty",
        payment: "jazzcash",
        landing: "landing2",
        ttclid: "e2e_subscribe_listen",
      }),
    ).toMatchObject({
      utm: "T",
      ttclid: "e2e_subscribe_listen",
    });
    expect(
      sanitizePremiumAttribution({
        utm: "T",
        ttclid: "e2e_subscribe_listen",
        otp: "nope",
      }),
    ).toEqual({
      utm: "T",
      utm_source: "T",
      ttclid: "e2e_subscribe_listen",
    });
  });

  it("detects paid TikTok clicks via ttclid only", () => {
    expect(hasPaidTikTokClickId({ ttclid: "E.C.P.abc" })).toBe(true);
    expect(hasPaidTikTokClickId({ utm: "T", package: "2" })).toBe(false);
    expect(hasPaidTikTokClickId({ ttclid: "   " })).toBe(false);
  });
});
