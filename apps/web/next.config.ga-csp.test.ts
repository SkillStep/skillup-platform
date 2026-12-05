import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./next.config.ts", import.meta.url), "utf8");

describe("GA4 CSP connect hosts", () => {
  it("allows regional GA collect and Google tag worker hosts", () => {
    expect(source).toContain("https://*.google-analytics.com");
    expect(source).toContain("https://stats.g.doubleclick.net");
    expect(source).toContain("worker-src 'self' blob: https://www.googletagmanager.com");
  });

  it("allows GTM noscript iframe host", () => {
    expect(source).toContain("frame-src https://www.googletagmanager.com");
  });
});
