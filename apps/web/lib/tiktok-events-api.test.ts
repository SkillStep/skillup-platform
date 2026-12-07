import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildTikTokEventsApiPayload,
  normalizePhoneE164,
  normalizeTikTokEventsApiEventName,
  sendTikTokEventsApiEvent,
} from "./tiktok-events-api";

describe("tiktok-events-api helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("normalizes PageView aliases to Pageview", () => {
    expect(normalizeTikTokEventsApiEventName("PageView")).toBe("Pageview");
    expect(normalizeTikTokEventsApiEventName("Pageview")).toBe("Pageview");
    expect(normalizeTikTokEventsApiEventName("Subscribe")).toBe("Subscribe");
    expect(normalizeTikTokEventsApiEventName("CompletePayment")).toBeNull();
  });

  it("normalizes Pakistan MSISDN to E.164", () => {
    expect(normalizePhoneE164("03123456789")).toBe("+923123456789");
    expect(normalizePhoneE164("+923123456789")).toBe("+923123456789");
  });

  it("builds Events API payload with shared event_id and hashed email", () => {
    const payload = buildTikTokEventsApiPayload(
      {
        event: "Subscribe",
        eventId: "order-42",
        eventTime: 1_700_000_000,
        pageUrl: "https://skillupshop.codistan.org/en?payment=succeeded",
        user: {
          ttclid: "tt.click.1",
          ttp: "ttp-cookie",
          ip: "1.2.3.4",
          userAgent: "Vitest",
          email: " Alice@Example.com ",
        },
        properties: {
          value: 3999,
          currency: "pkr",
          contentId: "premium-yearly",
          contentName: "SkillUp Premium Yearly",
          orderId: "order-42",
        },
      },
      { pixelId: "DBU5QHBC77UCDH70PUAG" },
    );

    expect(payload.event_source).toBe("web");
    expect(payload.event_source_id).toBe("DBU5QHBC77UCDH70PUAG");
    const row = payload.data[0] as Readonly<{
      event: string;
      event_id: string;
      event_time: number;
      user: Record<string, unknown>;
      page: Record<string, unknown>;
      properties: Record<string, unknown>;
    }>;
    expect(row.event).toBe("Subscribe");
    expect(row.event_id).toBe("order-42");
    expect(row.event_time).toBe(1_700_000_000);
    expect(row.user["ttclid"]).toBe("tt.click.1");
    expect(row.user["ttp"]).toBe("ttp-cookie");
    expect(row.user["ip"]).toBe("1.2.3.4");
    expect(typeof row.user["email"]).toBe("string");
    expect(String(row.user["email"])).toHaveLength(64);
    expect(row.page["url"]).toContain("payment=succeeded");
    expect(row.properties["value"]).toBe(3999);
    expect(row.properties["currency"]).toBe("PKR");
    expect(row.properties["order_id"]).toBe("order-42");
  });

  it("skips send when access token is missing", async () => {
    vi.stubEnv("TIKTOK_EVENTS_API_ACCESS_TOKEN", "");
    const result = await sendTikTokEventsApiEvent({
      event: "ViewContent",
      eventId: "evt-1",
      pageUrl: "https://example.com/",
    });
    expect(result).toEqual({ ok: false, skipped: true, reason: "token_missing" });
  });

  it("posts to TikTok Events API when configured", async () => {
    vi.stubEnv("TIKTOK_EVENTS_API_ACCESS_TOKEN", "test-token-abcdefghijklmnopqrstuvwxyz");
    vi.stubEnv("TIKTOK_PIXEL_ID", "DBU5QHBC77UCDH70PUAG");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ code: 0, message: "OK" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendTikTokEventsApiEvent({
      event: "InitiateCheckout",
      eventId: "evt-checkout-1",
      pageUrl: "https://skillupshop.codistan.org/landing2",
      user: { ttclid: "abc" },
      properties: { value: 990, currency: "PKR", contentId: "premium-monthly" },
    });

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/open_api/v1.3/event/track/");
    expect((init.headers as Record<string, string>)["Access-Token"]).toBe(
      "test-token-abcdefghijklmnopqrstuvwxyz",
    );
    const body = JSON.parse(String(init.body)) as {
      data: Array<{ event: string; event_id: string }>;
    };
    expect(body.data[0]?.event).toBe("InitiateCheckout");
    expect(body.data[0]?.event_id).toBe("evt-checkout-1");
  });
});
