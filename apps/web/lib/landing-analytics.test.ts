import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildLandingAnalyticsContext,
  ga4MediumFromTraffic,
  ga4SourceFromTraffic,
  LP_CONTEXT_STORAGE_KEY,
  LP_SENT_TOKENS_STORAGE_KEY,
  packageCommerceMapping,
  persistLandingAnalyticsContext,
  readLandingAnalyticsContext,
  rebuildLandingAnalyticsContext,
  trackAddToCart,
  trackJazzCashRedirect,
  trackLandingView,
  trackPaymentConversion,
  trackUnsubscribe,
  trackWalletLinkResult,
} from "./landing-analytics";
import { UTM_ATTRIBUTION_STORAGE_KEY } from "./utm-attribution";

describe("landing analytics mapping", () => {
  it("maps monthly package to subscribe @ 990", () => {
    expect(packageCommerceMapping("default", "default")).toEqual({
      conversion_event: "subscribe",
      value: 990,
      item_name: "SkillUp Premium Monthly",
    });
  });

  it("maps yearly 20% off to purchase @ 3999", () => {
    expect(packageCommerceMapping("2", "20percentoff")).toEqual({
      conversion_event: "purchase",
      value: 3999,
      item_name: "SkillUp Premium Yearly (20% off)",
    });
  });

  it("does not apply the 20% yearly discount to the scotty banner", () => {
    expect(packageCommerceMapping("2", "scotty")).toEqual({
      conversion_event: "purchase",
      value: 4999,
      item_name: "SkillUp Premium Yearly",
    });
  });

  it("maps utm T to tiktok traffic_source", () => {
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "scotty", payment: "jazzcash" },
      { landing: "landing2" },
    );
    expect(context.traffic_source).toBe("tiktok");
    expect(context.plan_code).toBe("premium-monthly");
    expect(context.conversion_event).toBe("subscribe");
    expect(context.value).toBe(990);
    expect(context.item_name).toBe("SkillUp Premium Monthly");
    expect(context.banner_parameter).toBe("scotty");
  });

  it("maps traffic_source to classic GA4 acquisition names", () => {
    expect(ga4SourceFromTraffic("tiktok")).toBe("tiktok");
    expect(ga4SourceFromTraffic("meta")).toBe("meta");
    expect(ga4SourceFromTraffic("direct")).toBe("direct");
    expect(ga4MediumFromTraffic("tiktok")).toBe("paid_social");
    expect(ga4MediumFromTraffic("direct")).toBe("none");
  });
});

describe("landing analytics session + events", () => {
  const sessionStore = new Map<string, string>();
  const localStore = new Map<string, string>();
  const events: Array<{ name: string; params: Record<string, unknown> }> = [];
  const tiktokEvents: string[] = [];

  afterEach(() => {
    sessionStore.clear();
    localStore.clear();
    events.length = 0;
    tiktokEvents.length = 0;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function makeStorage(store: Map<string, string>) {
    return {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
  }

  function stubBrowser(): void {
    const sessionStorage = makeStorage(sessionStore);
    const localStorage = makeStorage(localStore);
    vi.stubGlobal("window", {
      sessionStorage,
      localStorage,
      location: { href: "https://skillupshop.codistan.org/landing2?utm=T", search: "?utm=T" },
      dataLayer: [],
      gtag: (...args: unknown[]) => {
        if (args[0] === "event" && typeof args[1] === "string") {
          events.push({
            name: args[1],
            params: (args[2] as Record<string, unknown>) ?? {},
          });
        }
      },
      ttq: {
        page: () => {
          tiktokEvents.push("PageView");
        },
        track: (name: string) => {
          tiktokEvents.push(name);
        },
        load: () => undefined,
        _loaded: true,
      },
      TiktokAnalyticsObject: "ttq",
    });
    vi.stubGlobal("document", {
      cookie: "",
      referrer: "",
      getElementById: () => ({ id: "skillup-ga4-gtag", content: "DBU5QHBC77UCDH70PUAG" }),
      querySelector: (sel: string) =>
        sel.includes("tiktok-pixel-id") ? { getAttribute: () => "DBU5QHBC77UCDH70PUAG" } : null,
      createElement: () => ({ id: "", async: false, src: "" }),
      getElementsByTagName: () => [],
      head: { appendChild: () => undefined },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      }),
    );
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-TESTMEASURE1");
    vi.stubEnv("NEXT_PUBLIC_TIKTOK_PIXEL_ID", "DBU5QHBC77UCDH70PUAG");
  }

  it("persists lp_context to session + localStorage and fires landing_view + view_item", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "D", package: "default", parameter: "default", payment: "jazzcash" },
      { landing: "mainLanding" },
    );
    expect(trackLandingView(context)).toBe(true);
    expect(sessionStore.has(LP_CONTEXT_STORAGE_KEY)).toBe(true);
    expect(localStore.has(LP_CONTEXT_STORAGE_KEY)).toBe(true);
    expect(readLandingAnalyticsContext()?.package_id).toBe("default");
    expect(events.map((event) => event.name)).toEqual([
      "landing_view",
      "landing_page_view",
      "view_item",
    ]);
    expect(events[0]?.params).toMatchObject({
      utm_source: "direct",
      utm_medium: "none",
      landing: "mainLanding",
      campaign_landing: "mainLanding",
    });
  });

  it("does not double-fire TikTok/GA4 landing_view on a second boot (global + page)", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "scotty", payment: "jazzcash" },
      { landing: "landing2" },
    );
    expect(trackLandingView(context)).toBe(true);
    expect(trackLandingView(context)).toBe(false);
    expect(events.filter((event) => event.name === "landing_view")).toHaveLength(1);
    expect(events.filter((event) => event.name === "landing_page_view")).toHaveLength(1);
    expect(tiktokEvents.filter((name) => name === "PageView")).toEqual(["PageView"]);
    expect(tiktokEvents.filter((name) => name === "ViewContent")).toEqual(["ViewContent"]);
  });

  it("tags TikTok landings with utm_source=tiktok for Traffic Acquisition", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "scotty", payment: "jazzcash" },
      { landing: "landing2" },
    );
    trackLandingView(context);
    expect(events[0]?.params).toMatchObject({
      utm_source: "tiktok",
      utm_medium: "paid_social",
      utm_campaign: "scotty",
      utm_content: "landing2",
      campaign_source: "tiktok",
      landing: "landing2",
      package_id: "2",
    });
  });

  it("recovers lp_context from localStorage when sessionStorage is empty (§3A)", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "20percentoff", payment: "jazzcash" },
      { landing: "landing2" },
    );
    persistLandingAnalyticsContext(context);
    sessionStore.clear();
    expect(readLandingAnalyticsContext()?.package_id).toBe("2");
    expect(sessionStore.has(LP_CONTEXT_STORAGE_KEY)).toBe(true);
  });

  it("rebuilds context from UTM attribution when lp_context is gone", () => {
    stubBrowser();
    localStore.set(
      UTM_ATTRIBUTION_STORAGE_KEY,
      JSON.stringify({
        attribution: {
          utm: "T",
          package: "2",
          parameter: "20percentoff",
          payment: "jazzcash",
          landing: "landing2",
        },
        capturedAt: Date.now(),
      }),
    );
    const rebuilt = rebuildLandingAnalyticsContext();
    expect(rebuilt.traffic_source).toBe("tiktok");
    expect(rebuilt.package_id).toBe("2");
    expect(rebuilt.landing).toBe("landing2");
  });

  it("rebuild defaults to direct/mainLanding when attribution is missing (not TikTok landing2)", () => {
    stubBrowser();
    const rebuilt = rebuildLandingAnalyticsContext();
    expect(rebuilt.traffic_source).toBe("direct");
    expect(rebuilt.landing).toBe("mainLanding");
    expect(rebuilt.package_id).toBe("default");
  });

  it("fires Subscribe even when session lp_context was cleared after JazzCash return", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "20percentoff", payment: "jazzcash" },
      { landing: "landing2" },
    );
    persistLandingAnalyticsContext(context);
    trackAddToCart(context);
    sessionStore.clear();

    trackPaymentConversion({
      paymentStatus: "succeeded",
      transactionId: "order-1",
      receiptVerified: true,
    });
    trackPaymentConversion({
      paymentStatus: "succeeded",
      transactionId: "order-1",
      receiptVerified: true,
    });

    expect(events.map((event) => event.name)).toEqual([
      "add_to_cart",
      "begin_checkout",
      "payment_result",
      "subscribe",
      "payment_result",
    ]);
    expect(tiktokEvents).toContain("InitiateCheckout");
    expect(tiktokEvents).toContain("AddPaymentInfo");
    expect(tiktokEvents.filter((name) => name === "Subscribe")).toEqual(["Subscribe"]);
    expect(localStore.get(LP_SENT_TOKENS_STORAGE_KEY)).toContain("order-1");
  });

  it("fires jazzcash_redirect once per call without a TikTok conversion", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "scotty", payment: "jazzcash" },
      { landing: "landing2" },
    );
    trackJazzCashRedirect(context);
    expect(events.map((event) => event.name)).toEqual(["jazzcash_redirect"]);
    expect(events[0]?.params["value"]).toBeUndefined();
    expect(events[0]?.params).toMatchObject({
      utm_source: "tiktok",
      landing: "landing2",
      package_id: "2",
      currency: "PKR",
    });
    expect(tiktokEvents).toEqual([]);
    const dataLayer = (window as unknown as { dataLayer: Array<{ event?: string }> }).dataLayer;
    expect(dataLayer.some((row) => row.event === "jazzcash_redirect")).toBe(true);
  });

  it("records wallet link success at Rs 0 and does not repeat it", () => {
    stubBrowser();
    trackWalletLinkResult({ outcome: "success", transactionId: "order-9" });
    trackWalletLinkResult({ outcome: "success", transactionId: "order-9" });
    expect(events.map((event) => event.name)).toEqual(["wallet_link_success"]);
    expect(events[0]?.params).toMatchObject({
      value: 0,
      currency: "PKR",
      transaction_id: "order-9",
    });
  });

  it("records wallet link failure with the reason already known to Skill Up", () => {
    stubBrowser();
    trackWalletLinkResult({
      outcome: "failed",
      transactionId: "order-9",
      failureReason: "Wallet does not exist or the provided information does not match",
    });
    expect(events.map((event) => event.name)).toEqual(["wallet_link_failed"]);
    expect(events[0]?.params).toMatchObject({
      value: 0,
      failure_reason: "Wallet does not exist or the provided information does not match",
    });
  });

  it("fires unsubscribe once and does not attach a revenue value", () => {
    stubBrowser();
    trackUnsubscribe();
    trackUnsubscribe();
    expect(events.map((event) => event.name)).toEqual(["unsubscribe"]);
    expect(events[0]?.params["value"]).toBeUndefined();
  });

  it("keeps landing_page_view aligned with landing_view and still sends one TikTok PageView", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "D", package: "default", parameter: "default", payment: "jazzcash" },
      { landing: "mainLanding" },
    );
    expect(trackLandingView(context)).toBe(true);
    expect(trackLandingView(context)).toBe(false);
    const landingView = events.find((event) => event.name === "landing_view");
    const required = events.find((event) => event.name === "landing_page_view");
    expect(required?.params).toEqual(landingView?.params);
    expect(required?.params).toMatchObject({ utm_source: "direct", value: 990 });
    expect(events.filter((event) => event.name === "landing_page_view")).toHaveLength(1);
    expect(tiktokEvents.filter((name) => name === "PageView")).toEqual(["PageView"]);
  });

  it("does not let a wallet-link beacon suppress the later payment conversion", () => {
    stubBrowser();
    const context = buildLandingAnalyticsContext(
      { utm: "T", package: "2", parameter: "scotty", payment: "jazzcash" },
      { landing: "landing2" },
    );
    trackWalletLinkResult({ outcome: "success", transactionId: "order-1", context });
    trackPaymentConversion({
      paymentStatus: "succeeded",
      transactionId: "order-1",
      context,
      receiptVerified: true,
    });
    expect(events.map((event) => event.name)).toEqual([
      "wallet_link_success",
      "payment_result",
      "subscribe",
    ]);
    expect(events[0]?.params["value"]).toBe(0);
    expect(events[2]?.params["value"]).toBe(990);
    expect(tiktokEvents.filter((name) => name === "Subscribe")).toEqual(["Subscribe"]);
  });

  it("still records a later wallet-link success after a failure for the same reference", () => {
    stubBrowser();
    trackWalletLinkResult({
      outcome: "failed",
      transactionId: "order-2",
      failureReason: "checkout_cancelled",
    });
    trackWalletLinkResult({ outcome: "success", transactionId: "order-2" });
    expect(events.map((event) => event.name)).toEqual([
      "wallet_link_failed",
      "wallet_link_success",
    ]);
  });

  it("keeps wallet-link dedupe when the tab session is cleared but localStorage remains", () => {
    stubBrowser();
    trackWalletLinkResult({ outcome: "success", transactionId: "order-3" });
    sessionStore.clear();
    trackWalletLinkResult({ outcome: "success", transactionId: "order-3" });
    expect(events.filter((event) => event.name === "wallet_link_success")).toHaveLength(1);
  });

  it("does not send subscribe or purchase when the return is not succeeded", () => {
    stubBrowser();
    trackPaymentConversion({ paymentStatus: "failed", transactionId: "order-4" });
    expect(events.map((event) => event.name)).toEqual(["payment_result"]);
    expect(events[0]?.params).toMatchObject({
      payment_status: "failed",
      transaction_id: "order-4",
    });
    expect(tiktokEvents).not.toContain("Subscribe");
  });

  it("uses a fallback wallet-link reason when the caller sends a blank one", () => {
    stubBrowser();
    trackWalletLinkResult({ outcome: "failed", transactionId: "order-5", failureReason: "   " });
    expect(events[0]?.params["failure_reason"]).toBe("wallet_link_failed");
  });
});
