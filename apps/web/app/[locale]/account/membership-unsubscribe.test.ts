import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./membership-account.tsx", import.meta.url), "utf8");

describe("Premium unsubscribe profile lock", () => {
  it("does not treat unsubscribe 409 as a successful redirect", () => {
    expect(source).toContain("entitlementBody.cancelled !== true");
    expect(source).toContain("No active Premium subscription was found to unsubscribe");
    expect(source).not.toContain(
      "if (!entitlementResponse.ok && entitlementResponse.status !== 409)",
    );
  });

  it("treats Premium Active from entitlement only", () => {
    expect(source).toContain(
      'const premiumActive = Boolean(entitlement && ["active", "grace"].includes(entitlement.status));',
    );
    expect(source).toContain("entitlement-authoritative");
  });

  it("does not render payment history on the account page", () => {
    expect(source).not.toContain("Payment history");
    expect(source).not.toContain("payment-history-title");
    expect(source).not.toContain("/api/v1/billing/payments");
  });
});

it("delegates cancellation to the server once, including billing-only subscriptions", () => {
  expect(source).not.toContain("/api/v1/billing/subscriptions/");
  expect(source).toContain("/api/v1/commercial/premium/unsubscribe");
  expect(source).toContain("premiumActive || subscription");
  expect(source).not.toContain("billing?.subscriptions[0]");
});
