import { afterEach, describe, expect, it, vi } from "vitest";

import { bootGtm, gtmNoscriptSrc, isGtmConfigured, SKILLUP_GTM_CONTAINER_ID } from "./gtm";

describe("gtm loader", () => {
  let appended: Array<{ id: string; src: string }> = [];
  let dataLayer: unknown[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    appended = [];
    dataLayer = [];
  });

  function stubBrowser(options: Readonly<{ metaId?: string; buildId?: string }> = {}): void {
    dataLayer = [];
    vi.stubGlobal("window", { dataLayer });
    vi.stubGlobal("document", {
      getElementById: () => null,
      querySelector: (sel: string) =>
        sel.includes("skillup-gtm-container-id") && options.metaId
          ? { getAttribute: () => options.metaId }
          : null,
      getElementsByTagName: () => [
        {
          parentNode: {
            insertBefore: (el: { id: string; src: string }) => {
              appended.push({ id: el.id, src: el.src });
            },
          },
        },
      ],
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
    if (options.buildId) vi.stubEnv("NEXT_PUBLIC_GTM_CONTAINER_ID", options.buildId);
  }

  it("defaults to the SkillUp GTM container id", () => {
    stubBrowser();
    expect(isGtmConfigured()).toBe(true);
    expect(bootGtm()).toBe(true);
    expect(SKILLUP_GTM_CONTAINER_ID).toBe("GTM-KX542Z7G");
    expect(appended[0]?.id).toBe("skillup-gtm");
    expect(appended[0]?.src).toContain("gtm.js?id=GTM-KX542Z7G");
    expect(dataLayer.some((entry) => (entry as { event?: string }).event === "gtm.js")).toBe(true);
  });

  it("prefers runtime meta over default", () => {
    stubBrowser({ metaId: "GTM-TEST1234" });
    expect(bootGtm()).toBe(true);
    expect(appended[0]?.src).toContain("gtm.js?id=GTM-TEST1234");
    expect(gtmNoscriptSrc()).toContain("ns.html?id=GTM-TEST1234");
  });

  it("never throws when document is unavailable", () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    expect(bootGtm()).toBe(false);
  });
});
