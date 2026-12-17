import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  emitGa4PaymentWebhook,
  ga4EventsForPaymentWebhook,
  type PaymentWebhookAnalyticsEvent,
} from "./ga4-measurement-protocol.js";

const userId = "11111111-1111-4111-8111-111111111111";

function event(
  type: string,
  data: Readonly<Record<string, unknown>> = {},
): PaymentWebhookAnalyticsEvent {
  return { eventId: "evt-1", type, userId, data };
}

describe("GA4 payment webhook mapping", () => {
  it("maps a positive payment.completed to purchase in PKR", () => {
    expect(
      ga4EventsForPaymentWebhook(
        event("payment.completed", {
          paymentId: "pay-1",
          amountMinor: 99_000,
          planCode: "monthly",
        }),
      ),
    ).toEqual([
      {
        name: "purchase",
        params: {
          transaction_id: "pay-1",
          engagement_time_msec: 1,
          plan_code: "premium-monthly",
          currency: "PKR",
          value: 990,
          items: [
            {
              item_id: "premium-monthly",
              item_name: "premium-monthly",
              price: 990,
              quantity: 1,
            },
          ],
        },
      },
    ]);
  });

  it("does not emit purchase for a zero-amount completion", () => {
    expect(ga4EventsForPaymentWebhook(event("payment.completed", { paymentId: "pay-0" }))).toEqual(
      [],
    );
  });

  it("maps payment and renewal failures with the webhook reason", () => {
    expect(
      ga4EventsForPaymentWebhook(
        event("payment.failed", { paymentId: "pay-2", failure_message: "Insufficient balance" }),
      )[0],
    ).toMatchObject({
      name: "payment_failed",
      params: { transaction_id: "pay-2", failure_reason: "Insufficient balance" },
    });
    expect(
      ga4EventsForPaymentWebhook(event("subscription.payment_failed", { paymentId: "pay-3" }))[0],
    ).toMatchObject({
      name: "renewal_failed",
      params: { transaction_id: "pay-3", failure_reason: "renewal_failed" },
    });
    expect(
      ga4EventsForPaymentWebhook(
        event("subscription.renewed", { paymentId: "pay-4", amountMinor: 99_000 }),
      )[0],
    ).toMatchObject({
      name: "renewal_success",
      params: { transaction_id: "pay-4", currency: "PKR", value: 990 },
    });
  });

  it("ignores wallet.linked — the browser return already reports wallet_link_success", () => {
    expect(ga4EventsForPaymentWebhook(event("wallet.linked"))).toEqual([]);
  });

  it("does not invent events for activation, unlink, cancel, or refund webhooks", () => {
    for (const type of [
      "wallet.unlinked",
      "subscription.activated",
      "subscription.created",
      "subscription.canceled",
      "payment.refunded",
      "payment.pending",
    ]) {
      expect(
        ga4EventsForPaymentWebhook(event(type, { paymentId: "pay-x", amountMinor: 99_000 })),
      ).toEqual([]);
    }
  });

  it("treats a major-unit amount as PKR and prefers the nested failure reason", () => {
    expect(
      ga4EventsForPaymentWebhook(
        event("payment.completed", { paymentId: "pay-major", amount: 4999, planCode: "yearly" }),
      )[0]?.params,
    ).toMatchObject({ value: 4999, currency: "PKR", transaction_id: "pay-major" });

    const failed = ga4EventsForPaymentWebhook(
      event("payment.failed", {
        message: "Payment failed",
        payment: { failure_message: "Insufficient balance" },
      }),
    );
    expect(failed[0]?.params["failure_reason"]).toBe("Insufficient balance");
  });

  it("clips a very long failure reason and still emits renewal success without inventing an amount", () => {
    const reason = "x".repeat(400);
    expect(
      ga4EventsForPaymentWebhook(event("payment.failed", { failure_message: reason }))[0]?.params[
        "failure_reason"
      ],
    ).toBe("x".repeat(240));
    const renewal = ga4EventsForPaymentWebhook(
      event("subscription.renewed", { paymentId: "pay-r" }),
    );
    expect(renewal[0]?.name).toBe("renewal_success");
    expect(renewal[0]?.params["value"]).toBeUndefined();
    expect(renewal[0]?.params["currency"]).toBe("PKR");
  });

  it("falls back to the webhook event id when no payment id is present", () => {
    expect(
      ga4EventsForPaymentWebhook(event("payment.failed", {}))[0]?.params["transaction_id"],
    ).toBe("evt-1");
  });
});

describe("GA4 measurement protocol send", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("does nothing when GA4_API_SECRET is unset", async () => {
    const fetchImpl = vi.fn();
    await emitGa4PaymentWebhook(
      {} as never,
      event("payment.completed", { paymentId: "pay-1", amountMinor: 99_000 }),
      fetchImpl as unknown as typeof fetch,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts purchase with the stored GA client id when the secret is set", async () => {
    vi.stubEnv("GA4_API_SECRET", "test-secret");
    vi.stubEnv("GA4_MEASUREMENT_ID", "G-GF9V7B4HSL");
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [
          { premium_attribution: { utm: "T", ga_client_id: "123.456", ga_session_id: "999" } },
        ],
      }),
    };

    await emitGa4PaymentWebhook(
      pool as never,
      event("payment.completed", { paymentId: "pay-9", amountMinor: 499_900, planCode: "yearly" }),
      fetchImpl as unknown as typeof fetch,
    );

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as [URL, { body: string }];
    expect(String(url)).toContain("measurement_id=G-GF9V7B4HSL");
    expect(String(url)).toContain("api_secret=test-secret");
    const body = JSON.parse(init.body) as {
      client_id: string;
      events: Array<{ name: string; params: Record<string, unknown> }>;
    };
    expect(body.client_id).toBe("123.456");
    expect(body.events[0]?.name).toBe("purchase");
    expect(body.events[0]?.params).toMatchObject({
      transaction_id: "pay-9",
      value: 4999,
      currency: "PKR",
      utm_source: "tiktok",
      session_id: "999",
    });
  });

  it("does not send when the measurement id is invalid", async () => {
    vi.stubEnv("GA4_API_SECRET", "test-secret");
    vi.stubEnv("GA4_MEASUREMENT_ID", "not-a-ga4-id");
    const fetchImpl = vi.fn();
    await emitGa4PaymentWebhook(
      {} as never,
      event("payment.completed", { paymentId: "pay-1", amountMinor: 99_000 }),
      fetchImpl as unknown as typeof fetch,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("still posts with a synthetic client id when attribution lookup throws", async () => {
    vi.stubEnv("GA4_API_SECRET", "test-secret");
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    const pool = { query: vi.fn().mockRejectedValue(new Error("db down")) };
    await expect(
      emitGa4PaymentWebhook(
        pool as never,
        event("payment.completed", { paymentId: "pay-1", amountMinor: 99_000 }),
        fetchImpl as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
    const init = (fetchImpl.mock.calls[0] as [URL, { body: string }])[1];
    const body = JSON.parse(init.body) as { client_id: string };
    expect(body.client_id).toBe(`skillup.${userId}`);
  });

  it("ignores a stored client id that is not a GA cookie value", async () => {
    vi.stubEnv("GA4_API_SECRET", "test-secret");
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ premium_attribution: { utm: "D", ga_client_id: "nope", ga_session_id: "12ab" } }],
      }),
    };
    await emitGa4PaymentWebhook(
      pool as never,
      event("subscription.renewed", { paymentId: "pay-r" }),
      fetchImpl as unknown as typeof fetch,
    );
    const init = (fetchImpl.mock.calls[0] as [URL, { body: string }])[1];
    const body = JSON.parse(init.body) as {
      client_id: string;
      events: Array<{ name: string; params: Record<string, unknown> }>;
    };
    expect(body.client_id).toBe(`skillup.${userId}`);
    expect(body.events[0]?.name).toBe("renewal_success");
    expect(body.events[0]?.params["utm_source"]).toBe("direct");
    expect(body.events[0]?.params["session_id"]).toBeUndefined();
  });

  it("does not throw when Measurement Protocol is down", async () => {
    vi.stubEnv("GA4_API_SECRET", "test-secret");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      emitGa4PaymentWebhook(
        { query: vi.fn().mockResolvedValue({ rows: [] }) } as never,
        event("payment.failed", { paymentId: "pay-down", failure_message: "timeout" }),
        vi.fn().mockRejectedValue(new Error("network")) as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
    await expect(
      emitGa4PaymentWebhook(
        { query: vi.fn().mockResolvedValue({ rows: [] }) } as never,
        event("payment.failed", { paymentId: "pay-http" }),
        vi.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch,
      ),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("maps direct and meta campaign codes onto classic GA4 sources", async () => {
    vi.stubEnv("GA4_API_SECRET", "test-secret");
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    const pool = {
      query: vi.fn().mockResolvedValue({
        rows: [{ premium_attribution: { utm: "M", package: "4", landing: "landing4" } }],
      }),
    };
    await emitGa4PaymentWebhook(
      pool as never,
      event("payment.completed", { paymentId: "pay-m", amount: 990, planCode: "monthly" }),
      fetchImpl as unknown as typeof fetch,
    );
    const init = (fetchImpl.mock.calls[0] as [URL, { body: string }])[1];
    const body = JSON.parse(init.body) as {
      events: Array<{ params: Record<string, unknown> }>;
    };
    expect(body.events[0]?.params).toMatchObject({
      utm_source: "meta",
      utm_code: "M",
      package_id: "4",
      landing: "landing4",
      value: 990,
    });
  });
});

describe("webhook wiring", () => {
  it("sends GA4 only after a non-duplicate, non-stale webhook is accepted", () => {
    const source = readFileSync(new URL("./external-billing.ts", import.meta.url), "utf8");
    const duplicateReturn = source.indexOf("return { duplicate: true, stale: false }");
    const reportAt = source.indexOf("const reportGa4");
    const staleGuard = source.indexOf("if (!result.stale) reportGa4();");
    expect(reportAt).toBeGreaterThan(-1);
    expect(duplicateReturn).toBeGreaterThan(reportAt);
    expect(source.slice(reportAt, duplicateReturn)).not.toContain("reportGa4()");
    expect(staleGuard).toBeGreaterThan(duplicateReturn);
  });
});
