import { describe, expect, it } from "vitest";

import {
  extractPaymentServiceAmountMinor,
  extractPaymentServicePaymentId,
  extractPaymentServicePlanCode,
  paymentServiceMerchantReference,
  shouldRecordCampaignOrderFromWebhook,
} from "./payment-service-campaign-orders.js";

describe("payment-service campaign order helpers", () => {
  it("extracts Digisphere payment identifiers and amounts from camelCase or snake_case", () => {
    expect(extractPaymentServicePaymentId({ paymentId: "pay_123" })).toBe("pay_123");
    expect(extractPaymentServicePaymentId({ payment_id: "pay_456" })).toBe("pay_456");
    expect(extractPaymentServicePaymentId({ payment: { id: "pay_nested" } })).toBe("pay_nested");
    expect(extractPaymentServiceAmountMinor({ amountMinor: 499_900 })).toBe(499_900);
    expect(extractPaymentServiceAmountMinor({ amount_minor: "99000" })).toBe(99_000);
    expect(extractPaymentServiceAmountMinor({ amount: 4999 })).toBe(499_900);
    expect(extractPaymentServiceAmountMinor({ payment: { amountMinor: 99_000 } })).toBe(99_000);
  });

  it("maps Digisphere plan codes onto SkillUp commercial codes", () => {
    expect(extractPaymentServicePlanCode({ planCode: "yearly" })).toBe("premium-yearly");
    expect(extractPaymentServicePlanCode({ plan_code: "monthly" })).toBe("premium-monthly");
    expect(extractPaymentServicePlanCode({ planCode: "premium-yearly" })).toBe("premium-yearly");
    expect(extractPaymentServicePlanCode({ planCode: "unknown" })).toBeNull();
  });

  it("only records campaign orders for completed payment / activated subscription webhooks", () => {
    expect(shouldRecordCampaignOrderFromWebhook("payment.completed")).toBe(true);
    expect(shouldRecordCampaignOrderFromWebhook("subscription.activated")).toBe(true);
    expect(shouldRecordCampaignOrderFromWebhook("payment.pending")).toBe(false);
    expect(shouldRecordCampaignOrderFromWebhook("wallet.linked")).toBe(false);
  });

  it("builds JazzCash-compatible merchant references", () => {
    const ref = paymentServiceMerchantReference(new Date("2026-12-07T12:00:00.000Z"));
    expect(ref.startsWith("Goo")).toBe(true);
    expect(ref.length).toBeLessThanOrEqual(20);
  });
});
