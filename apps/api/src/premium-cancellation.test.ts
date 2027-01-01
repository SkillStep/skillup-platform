import { describe, expect, it } from "vitest";

import { readApiConfig } from "./config.js";
import {
  type ExternalPaymentStatus,
  ExternalPaymentRequestError,
} from "./external-payment-client.js";
import {
  cancelAtProvider,
  CancellationUnavailable,
  unlinkWalletAtProvider,
} from "./premium-cancellation.js";

const config = readApiConfig({
  APP_ENV: "test",
  PUBLIC_APP_URL: "https://skillup.example",
  DATABASE_URL: "postgres://skillup:skillup@127.0.0.1:5432/skillup_test",
  SESSION_SECRET: "premium-cancellation-test-secret-32b",
  FEATURE_PREMIUM_ENABLED: "true",
  FEATURE_PAYMENT_SERVICE_ENABLED: "true",
  PAYMENT_SERVICE_BASE_URL: "https://payments.example",
  PAYMENT_SERVICE_API_KEY: "premium-cancellation-api-key",
  PAYMENT_SERVICE_WEBHOOK_SECRET: "premium-cancellation-webhook-secret",
});

function activeStatus(): ExternalPaymentStatus {
  return {
    wallet: { status: "linked" as const, msisdn_masked: "0300***4567" },
    alreadySubscribed: true,
    status: {
      wallet_linked: true,
      subscription_status: "active" as const,
      current_period_paid: true,
      last_payment_status: "completed" as const,
    },
    subscriptions: [
      {
        id: "sub-1",
        plan_code: "monthly",
        amount_minor: 99_000,
        currency: "PKR" as const,
        interval: "monthly" as const,
        status: "active" as const,
      },
    ],
  };
}

function canceledStatus(): ExternalPaymentStatus {
  return {
    wallet: { status: "linked", msisdn_masked: "0300***4567" },
    alreadySubscribed: false,
    status: {
      wallet_linked: true,
      subscription_status: "canceled",
      current_period_paid: true,
      last_payment_status: "completed",
    },
    subscriptions: [
      {
        id: "sub-1",
        plan_code: "monthly",
        amount_minor: 99_000,
        currency: "PKR",
        interval: "monthly",
        status: "canceled",
      },
    ],
  };
}

describe("premium cancellation rate-limit recovery", () => {
  it("retries a 429 status readback after a successful provider cancel", async () => {
    let statusCalls = 0;
    const client = {
      getStatus: async () => {
        statusCalls += 1;
        if (statusCalls === 1) return activeStatus();
        if (statusCalls === 2) {
          throw new ExternalPaymentRequestError(429, "rate_limited", "Product rate limit exceeded");
        }
        return canceledStatus();
      },
      cancelSubscription: async () => ({}),
      unlinkWallet: async () => ({ status: "unlinked" as const }),
    };

    await expect(cancelAtProvider(config, client, "user-1")).resolves.toMatchObject({
      targets: [{ id: "sub-1" }],
    });
    expect(statusCalls).toBe(3);
  });

  it("still fails closed when status remains rate-limited after retries", async () => {
    const client = {
      getStatus: async () => {
        throw new ExternalPaymentRequestError(429, "rate_limited", "Product rate limit exceeded");
      },
      cancelSubscription: async () => ({}),
      unlinkWallet: async () => ({ status: "unlinked" as const }),
    };

    await expect(cancelAtProvider(config, client, "user-1")).rejects.toBeInstanceOf(
      CancellationUnavailable,
    );
  });

  it("treats an already unlinked wallet as success", async () => {
    const client = {
      getStatus: async () => canceledStatus(),
      cancelSubscription: async () => ({}),
      unlinkWallet: async () => {
        throw new ExternalPaymentRequestError(404, "not_found", "Wallet not found");
      },
    };

    await expect(unlinkWalletAtProvider(client, "user-1")).resolves.toBeUndefined();
  });
});
