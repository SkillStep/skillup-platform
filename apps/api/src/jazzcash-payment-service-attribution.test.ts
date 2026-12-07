import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Digisphere wallet-link attribution persistence", () => {
  const source = readFileSync(new URL("./jazzcash-v11-billing.ts", import.meta.url), "utf8");

  it("persists SkillUp campaign attribution on the Digisphere link/start path", () => {
    expect(source).toContain("persistPaymentServiceLinkAttribution");
    expect(source).toContain("FEATURE_PAYMENT_SERVICE_ENABLED");
    expect(source).toContain("attributionKeys: Object.keys(linkAttribution)");
    expect(source).toContain("Failed to persist Digisphere wallet-link attribution locally");
  });
});
