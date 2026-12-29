import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

describe("dynamic landing page", () => {
  it("uses the mainLanding template and swaps only the published top banner", () => {
    expect(source).toContain("loadPublishedLandingBanner");
    expect(source).toContain("normalizeLandingCampaign");
    expect(source).toContain('landing="landing"');
    expect(source).toContain("LandingSubscribeCard");
    expect(source).toContain("What You Can Learn");
    expect(source).toContain("banner.desktopSrc");
    expect(source).toContain("banner.mobileSrc");
    expect(source).not.toContain("redirect(");
  });
});
