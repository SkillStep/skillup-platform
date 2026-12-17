import { afterEach, describe, expect, it, vi } from "vitest";

import { bootGa4, isGa4Configured, logGa4Event, readGa4BrowserIds, trackGa4PageView } from "./ga4";

describe("ga4 loader", () => {
  const events: Array<{ name: string; params: Record<string, unknown> }> = [];
  let appended: Array<{ id: string; src: string }> = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    events.length = 0;
    appended = [];
  });

  function stubBrowser(options: Readonly<{ metaId?: string; buildId?: string }> = {}): void {
    vi.stubGlobal("window", {
      dataLayer: [] as unknown[],
      location: {
        href: "https://skillup.example/en?utm=D",
        pathname: "/en",
        search: "?utm=D",
      },
    });
    vi.stubGlobal("document", {
      title: "SkillUp",
      getElementById: () => null,
      querySelector: (sel: string) =>
        sel.includes("skillup-ga-measurement-id") && options.metaId
          ? { getAttribute: () => options.metaId }
          : null,
      createElement: () => {
        const el: { id: string; async: boolean; src: string } = { id: "", async: false, src: "" };
        return el;
      },
      head: {
        appendChild: (el: { id: string; src: string }) => {
          appended.push({ id: el.id, src: el.src });
        },
      },
    });
    if (options.buildId) vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", options.buildId);
  }

  it("is configured from runtime meta or NEXT_PUBLIC id", () => {
    stubBrowser({ metaId: "G-GF9V7B4HSL" });
    expect(isGa4Configured()).toBe(true);
    expect(bootGa4()).toBe(true);
    expect(appended[0]?.id).toBe("skillup-ga4-gtag");
    expect(appended[0]?.src).toContain("gtag/js?id=G-GF9V7B4HSL");
  });

  it("sends explicit page_view after boot", () => {
    stubBrowser({ buildId: "G-TESTMEASURE1" });
    expect(bootGa4()).toBe(true);
    trackGa4PageView({ pagePath: "/en" });
    const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer ?? [];
    expect(
      dataLayer.some((entry) => {
        // Google stub pushes Arguments (array-like), not a rest Array.
        const row = entry as { [index: number]: unknown; length?: number } | null;
        return Boolean(row && row[0] === "event" && row[1] === "page_view");
      }),
    ).toBe(true);
  });

  it("queues gtag commands as Arguments objects (required for /g/collect)", () => {
    stubBrowser({ metaId: "G-GF9V7B4HSL" });
    expect(bootGa4()).toBe(true);
    const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer ?? [];
    const config = dataLayer.find((entry) => {
      const row = entry as { [index: number]: unknown } | null;
      return Boolean(row && row[0] === "config");
    }) as { [index: number]: unknown; length?: number } | undefined;
    expect(config?.[1]).toBe("G-GF9V7B4HSL");
    // Rest-array pushes break gtag.js; Arguments objects are array-like but not Arrays.
    expect(Array.isArray(config)).toBe(false);
    expect(typeof config?.length).toBe("number");
  });

  it("never throws when measurement id is missing", () => {
    stubBrowser();
    expect(isGa4Configured()).toBe(false);
    expect(bootGa4()).toBe(false);
    expect(() => logGa4Event("landing_view", { utm_code: "D" })).not.toThrow();
    expect(() => trackGa4PageView()).not.toThrow();
    expect(appended).toEqual([]);
  });

  it("does not inject a second gtag/js when GTM already loaded the Measurement ID", () => {
    stubBrowser({ metaId: "G-GF9V7B4HSL" });
    vi.stubGlobal("document", {
      title: "SkillUp",
      getElementById: () => null,
      querySelector: (sel: string) => {
        if (sel.includes("skillup-ga-measurement-id")) {
          return { getAttribute: () => "G-GF9V7B4HSL" };
        }
        if (sel.includes("gtag/js")) {
          return {
            src: "https://www.googletagmanager.com/gtag/js?id=G-GF9V7B4HSL&cx=c&gtm=4e6c21",
          };
        }
        return null;
      },
      createElement: () => {
        const el: { id: string; async: boolean; src: string } = { id: "", async: false, src: "" };
        return el;
      },
      head: {
        appendChild: (el: { id: string; src: string }) => {
          appended.push({ id: el.id, src: el.src });
        },
      },
    });
    expect(bootGa4()).toBe(true);
    expect(appended).toEqual([]);
    const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer ?? [];
    const config = dataLayer.find((entry) => {
      const row = entry as { [index: number]: unknown } | null;
      return Boolean(row && row[0] === "config" && row[1] === "G-GF9V7B4HSL");
    }) as { [index: number]: unknown } | undefined;
    // Still disable auto page_view so Ga4Boot owns Landing Page paths (/landing2, etc.).
    expect(config?.[2]).toEqual({ send_page_view: false });
  });

  it("reads GA4 client and session ids from the gtag cookies", () => {
    vi.stubGlobal("document", {
      cookie:
        "_ga=GA1.1.1234567890.1600000000; _ga_GF9V7B4HSL=GS1.1.1700000001.1.1.1700000001.0.0.0",
      querySelector: () => null,
    });
    expect(readGa4BrowserIds()).toEqual({
      ga_client_id: "1234567890.1600000000",
      ga_session_id: "1700000001",
    });
  });

  it("ignores a session cookie for a different measurement id", () => {
    vi.stubEnv("NEXT_PUBLIC_GA_MEASUREMENT_ID", "G-OTHER123");
    vi.stubGlobal("document", {
      cookie: "_ga=GA1.1.9.8; _ga_GF9V7B4HSL=GS1.1.1700000001.1.1.1700000001.0.0.0",
      querySelector: () => null,
    });
    expect(readGa4BrowserIds()).toEqual({ ga_client_id: "9.8" });
  });

  it("returns no ids when the document has no GA cookies", () => {
    vi.stubGlobal("document", { cookie: "skillup_session=abc", querySelector: () => null });
    expect(readGa4BrowserIds()).toEqual({});
  });

  it("page_view includes stable page_path for campaign landings", () => {
    const landingUrl =
      "https://skillupshop.com/landing2?utm=T&package=2&parameter=scotty&payment=jazzcash";
    stubBrowser({ buildId: "G-TESTMEASURE1" });
    expect(bootGa4()).toBe(true);
    trackGa4PageView({
      pagePath: "/landing2",
      pageLocation: landingUrl,
    });
    const dataLayer = (window as Window & { dataLayer?: unknown[] }).dataLayer ?? [];
    const pageView = dataLayer.find((entry) => {
      const row = entry as { [index: number]: unknown } | null;
      return Boolean(row && row[0] === "event" && row[1] === "page_view");
    }) as { [index: number]: unknown } | undefined;
    expect(pageView?.[2]).toMatchObject({
      page_path: "/landing2",
      page_location: landingUrl,
    });
  });
});
