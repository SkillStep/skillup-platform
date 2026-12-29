import { describe, expect, it } from "vitest";

import { DEFAULT_LANDING_BANNER } from "./landing-campaign-config";

describe("landing campaign config", () => {
  it("keeps the current mainLanding default banner as the fallback", () => {
    expect(DEFAULT_LANDING_BANNER.desktopSrc).toBe("/landing/skillup-premium-banner-v2.jpg");
    expect(DEFAULT_LANDING_BANNER.mobileSrc).toBe("/landing/skillup-premium-banner-mobile-v3.jpg");
  });
});
