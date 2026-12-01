import { describe, expect, it } from "vitest";

import { readApiConfig } from "./config.js";
import { assertSubscriptionLaunchContract } from "./external-billing.js";
import type { ExternalSubscription } from "./external-payment-client.js";

const config = readApiConfig({
  APP_ENV: "test",
  PUBLIC_APP_URL: "https://skillup.example",
  DATABASE_URL: "postgresql://skillup_test:test-only@127.0.0.1:5432/skillup_test",
  SESSION_SECRET: "step-charge-test-secret-at-least-32-bytes",
  FEATURE_PREMIUM_ENABLED: "true",
  FEATURE_PAYMENT_SERVICE_ENABLED: "true",
  PAYMENT_SERVICE_BASE_URL: "https://payments.example",
  PAYMENT_SERVICE_API_KEY: "test-product-api-key-at-least-16",
  PAYMENT_SERVICE_WEBHOOK_SECRET: "test-webhook-secret-at-least-16",
});

function monthly(input: Partial<ExternalSubscription> = {}): ExternalSubscription {
  return {
    id: "sub-step-1",
    plan_code: "monthly",
    amount_minor: 99_000,
    step_amount_minor: 99_000,
    charge_tier: "full",
    currency: "PKR",
    interval: "monthly",
    status: "active",
    next_due_at: "2026-10-07T10:00:00.000Z",
    current_period_end: "2026-10-07T10:00:00.000Z",
    trial_ends_at: null,
    ...input,
  };
}

describe("assertSubscriptionLaunchContract step charging", () => {
  it("accepts a full launch monthly charge", () => {
    expect(assertSubscriptionLaunchContract(config, monthly())).toBe("premium-monthly");
  });

  it("accepts Digisphere partial step charges below the full plan price", () => {
    expect(
      assertSubscriptionLaunchContract(
        config,
        monthly({
          amount_minor: 45_000,
          step_amount_minor: 45_000,
          charge_tier: "step",
        }),
      ),
    ).toBe("premium-monthly");
  });

  it("accepts a step charge when amount_minor stays at full and step_amount_minor is partial", () => {
    expect(
      assertSubscriptionLaunchContract(
        config,
        monthly({
          amount_minor: 99_000,
          step_amount_minor: 24_900,
          charge_tier: "step",
        }),
      ),
    ).toBe("premium-monthly");
  });

  it("rejects amounts above SkillUp launch full price", () => {
    expect(() =>
      assertSubscriptionLaunchContract(config, monthly({ amount_minor: 99_001 })),
    ).toThrow(/does not match SkillUp launch pricing/);
  });

  it("rejects zero or negative charged amounts", () => {
    expect(() =>
      assertSubscriptionLaunchContract(config, monthly({ amount_minor: 0, charge_tier: "step" })),
    ).toThrow(/does not match SkillUp launch pricing/);
  });

  it("still rejects currency or interval mismatches", () => {
    expect(() =>
      assertSubscriptionLaunchContract(
        config,
        monthly({
          amount_minor: 45_000,
          charge_tier: "step",
          interval: "yearly",
        }),
      ),
    ).toThrow(/does not match SkillUp launch pricing/);
  });
});
