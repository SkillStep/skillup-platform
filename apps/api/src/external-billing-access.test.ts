import { describe, expect, it } from "vitest";

import { chooseAccess } from "./external-billing.js";
import type { ExternalPaymentStatus } from "./external-payment-client.js";

const now = new Date("2026-09-07T10:00:00.000Z");
const future = "2026-10-07T10:00:00.000Z";
const past = "2026-09-01T10:00:00.000Z";

function status(input: {
  subscriptionStatus: ExternalPaymentStatus["subscriptions"][number]["status"];
  currentPeriodPaid?: boolean;
  periodEnd?: string | null;
  lastPaymentStatus?: "completed" | "failed" | "refunded" | null;
}): ExternalPaymentStatus {
  return {
    wallet: { status: "linked", msisdn_masked: "0300***4567" },
    alreadySubscribed: true,
    status: {
      wallet_linked: true,
      subscription_status: input.subscriptionStatus,
      current_period_paid: input.currentPeriodPaid ?? false,
      next_due_at: input.periodEnd ?? future,
      last_payment_status: input.lastPaymentStatus ?? "failed",
      last_success_at: null,
    },
    subscriptions: [
      {
        id: "sub-1",
        plan_code: "monthly",
        amount_minor: 99_000,
        step_amount_minor: 99_000,
        charge_tier: "full",
        currency: "PKR",
        interval: "monthly",
        status: input.subscriptionStatus,
        next_due_at: input.periodEnd ?? future,
        current_period_end: input.periodEnd === undefined ? future : input.periodEnd,
        trial_ends_at: null,
      },
    ],
  };
}

describe("chooseAccess payment-failure restriction flag", () => {
  it("revokes payment_failed when restriction is enabled", () => {
    const decision = chooseAccess(
      status({ subscriptionStatus: "payment_failed", periodEnd: past }),
      now,
      true,
    );
    expect(decision.mode).toBe("none");
  });

  it("keeps access on payment_failed when restriction is disabled", () => {
    const decision = chooseAccess(
      status({ subscriptionStatus: "payment_failed", periodEnd: past }),
      now,
      false,
    );
    expect(decision.mode).toBe("grace");
    expect(decision.endsAt?.getTime()).toBeGreaterThan(now.getTime());
  });

  it("keeps unpaid active access when restriction is disabled", () => {
    const decision = chooseAccess(
      status({
        subscriptionStatus: "active",
        currentPeriodPaid: false,
        periodEnd: future,
        lastPaymentStatus: "failed",
      }),
      now,
      false,
    );
    expect(decision.mode).toBe("grace");
    expect(decision.endsAt?.toISOString()).toBe(future);
  });

  it("still removes access on refund even when restriction is disabled", () => {
    const decision = chooseAccess(
      status({
        subscriptionStatus: "active",
        currentPeriodPaid: true,
        periodEnd: future,
        lastPaymentStatus: "refunded",
      }),
      now,
      false,
    );
    expect(decision.mode).toBe("none");
  });

  it("still removes access on cancel even when restriction is disabled", () => {
    const decision = chooseAccess(
      status({
        subscriptionStatus: "canceled",
        currentPeriodPaid: true,
        periodEnd: future,
        lastPaymentStatus: "completed",
      }),
      now,
      false,
    );
    expect(decision.mode).toBe("none");
  });
});
