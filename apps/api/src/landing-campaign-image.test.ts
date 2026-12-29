import { describe, expect, it } from "vitest";

import { parseLandingBannerImage } from "./landing-campaign-image.js";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("landing campaign banner image", () => {
  it("reads PNG dimensions and rejects empty files", () => {
    const image = parseLandingBannerImage(PNG_1X1, "image/png");
    expect(image.mime).toBe("image/png");
    expect(image.width).toBe(1);
    expect(image.height).toBe(1);
    expect(() => parseLandingBannerImage(Buffer.alloc(0))).toThrow(/empty/i);
  });
});
