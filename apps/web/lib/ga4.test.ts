import { afterEach, describe, expect, it, vi } from "vitest";

import { bootGa4, isGa4Configured, logGa4Event, trackGa4PageView } from "./ga4";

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
      dataLayer.some(
        (entry) => Array.isArray(entry) && entry[0] === "event" && entry[1] === "page_view",
      ),
    ).toBe(true);
  });

  it("never throws when measurement id is missing", () => {
    stubBrowser();
    expect(isGa4Configured()).toBe(false);
    expect(bootGa4()).toBe(false);
    expect(() => logGa4Event("landing_view", { utm_code: "D" })).not.toThrow();
    expect(() => trackGa4PageView()).not.toThrow();
    expect(appended).toEqual([]);
  });
});
