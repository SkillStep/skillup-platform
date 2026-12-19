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
      landingPath: "y".repeat(600),
    });
    expect(result.utm?.length).toBe(80);
    expect(result.utm_source?.length).toBe(80);
    expect(result.landingPath?.length).toBe(512);
  });

  it("recovers ttclid from landingPath and drops Preview click ids", () => {
    expect(
      sanitizePremiumAttribution({
        utm: "T",
        landingPath:
          "/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash&ttclid=E.C.P.Ct8B_paid_click_id",
      }).ttclid,
    ).toBe("E.C.P.Ct8B_paid_click_id");
    expect(
      sanitizePremiumAttribution({
        landingPath: "/landing2?utm=T&ttclid=E.C.P.Preview_B9gMD4PQh67VaS8eNexLH7CRFRqi0TXc9FzZdxs",
      }).ttclid,
    ).toBeUndefined();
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

  it("keeps valid GA client and session ids and drops anything else", () => {
    expect(
      PremiumAttributionInputSchema.parse({
        utm: "T",
        ga_client_id: "1234567890.1600000000",
        ga_session_id: "1700000001",
      }),
    ).toMatchObject({
      ga_client_id: "1234567890.1600000000",
      ga_session_id: "1700000001",
    });
    expect(() =>
      PremiumAttributionInputSchema.parse({ ga_client_id: "not-a-client-id" }),
    ).toThrow();
    expect(() => PremiumAttributionInputSchema.parse({ ga_session_id: "abc" })).toThrow();
    expect(
      sanitizePremiumAttribution({
        utm: "D",
        ga_client_id: "123.456",
        ga_session_id: "999",
        password: "secret",
      }),
    ).toEqual({
      utm: "D",
      utm_source: "D",
      ga_client_id: "123.456",
      ga_session_id: "999",
    });
    expect(
      sanitizePremiumAttribution({
        ga_client_id: "dropped",
        ga_session_id: "12ab",
      }),
    ).toEqual({});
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

  it("detects paid TikTok clicks via ttclid field or landingPath query", () => {
    expect(hasPaidTikTokClickId({ ttclid: "E.C.P.abc" })).toBe(true);
    expect(
      hasPaidTikTokClickId({
        landingPath: "/landing2?utm=T&ttclid=E.C.P.Ct8B_from_path",
      }),
    ).toBe(true);
    expect(hasPaidTikTokClickId({ utm: "T", package: "2" })).toBe(false);
    expect(hasPaidTikTokClickId({ ttclid: "   " })).toBe(false);
    expect(
      hasPaidTikTokClickId({
        landingPath: "/landing2?ttclid=E.C.P.Preview_test",
      }),
    ).toBe(false);
  });
});
