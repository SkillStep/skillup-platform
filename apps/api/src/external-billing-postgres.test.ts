import { createHmac, randomUUID } from "node:crypto";

import { createDatabaseClient } from "@skillup/database";
import { afterAll, describe, expect, it } from "vitest";

import { createCommercialService } from "./commercial.js";
import { readApiConfig } from "./config.js";
import { createExternalBillingService } from "./external-billing.js";
import type {
  ExternalPaymentClient,
  ExternalPaymentPlan,
  ExternalPaymentStatus,
} from "./external-payment-client.js";
import { ExternalPaymentRequestError } from "./external-payment-client.js";

const databaseUrl = process.env["DATABASE_URL"];
const describeWithPostgres = databaseUrl ? describe : describe.skip;
const database = databaseUrl
  ? createDatabaseClient({
      connectionString: databaseUrl,
      applicationName: "skillup-external-billing-test",
      maxConnections: 4,
    })
  : null;

const webhookSecret = "external-payment-webhook-test-secret";
const fixedNow = new Date("2026-09-07T10:00:00.000Z");
const periodEnd = "2026-10-07T10:00:00.000Z";

const plans: readonly ExternalPaymentPlan[] = [
  {
    code: "monthly",
    interval: "monthly",
    fullAmountMinor: 99_000,
    stepAmountMinor: 60_000,
    trialHours: 24,
    currency: "PKR",
  },
  {
    code: "yearly",
    interval: "yearly",
    fullAmountMinor: 499_900,
    stepAmountMinor: 499_900,
    trialHours: 24,
    currency: "PKR",
  },
];

function statusFor(
  subscriptionStatus: "active" | "past_due" | "canceled" | "expired" | "payment_failed",
  lastPaymentStatus: "completed" | "failed" | "refunded" = "completed",
  subscriptionId = `subscription-test-${randomUUID()}`,
): ExternalPaymentStatus {
  const hasPaidPeriod = ["active", "past_due", "canceled"].includes(subscriptionStatus);
  return {
    wallet: {
      status: subscriptionStatus === "expired" ? "unlinked" : "linked",
      msisdn_masked: "0300***4567",
    },
    alreadySubscribed: ["active", "past_due"].includes(subscriptionStatus),
    status: {
      wallet_linked: subscriptionStatus !== "expired",
      subscription_status: subscriptionStatus,
      current_period_paid: hasPaidPeriod,
      next_due_at: subscriptionStatus === "active" ? periodEnd : null,
      last_payment_status: lastPaymentStatus,
      last_success_at: "2026-09-07T09:59:00.000Z",
    },
    subscriptions: [
      {
        id: subscriptionId,
        plan_code: "monthly",
        amount_minor: 99_000,
        step_amount_minor: 99_000,
        charge_tier: "full",
        currency: "PKR",
        interval: "monthly",
        status: subscriptionStatus,
        next_due_at: subscriptionStatus === "active" ? periodEnd : null,
        current_period_end: hasPaidPeriod ? periodEnd : "2026-09-01T10:00:00.000Z",
        trial_ends_at: null,
      },
    ],
  };
}

function signedEvent(
  userId: string,
  eventId: string,
  type:
    | "subscription.activated"
    | "subscription.canceled"
    | "subscription.expired"
    | "payment.refunded"
    | "payment.completed",
  createdAt: string,
  data: Readonly<Record<string, unknown>> = {},
): Readonly<{ rawBody: Buffer; signature: string; eventHeader: string }> {
  const rawBody = Buffer.from(JSON.stringify({ eventId, type, userId, createdAt, data }), "utf8");
  return {
    rawBody,
    signature: createHmac("sha256", webhookSecret).update(rawBody).digest("hex"),
    eventHeader: type,
  };
}

function fakeClient(readStatus: () => ExternalPaymentStatus): ExternalPaymentClient {
  return {
    listPlans: async () => plans,
    upsertPlans: async () => ({}),
    linkWallet: async () => {
      throw new Error("not used");
    },
    getWallet: async () => ({ status: "linked" }),
    unlinkWallet: async () => ({ status: "unlinked" }),
    getStatus: async () => readStatus(),
    createSubscription: async () => {
      throw new Error("not used");
    },
    cancelSubscription: async () => ({}),
    listPayments: async () => [],
    getPayment: async () => {
      throw new Error("not used");
    },
  };
}

afterAll(async () => {
  await database?.close();
});

describeWithPostgres("external payment-service webhook entitlement lifecycle", () => {
  it("verifies signature, dedupes, ignores stale events, locks Premium on cancel, and revokes on refund", async () => {
    if (!database || !databaseUrl) {
      throw new Error("DATABASE_URL is required for the external billing test.");
    }

    const config = readApiConfig({
      APP_ENV: "test",
      PUBLIC_APP_URL: "https://skillup.example",
      DATABASE_URL: databaseUrl,
      SESSION_SECRET: "external-billing-test-secret-at-least-32-bytes",
      FEATURE_PREMIUM_ENABLED: "true",
      FEATURE_PAYMENT_SERVICE_ENABLED: "true",
      PAYMENT_SERVICE_BASE_URL: "https://payments.example",
      PAYMENT_SERVICE_API_KEY: "external-billing-api-key",
      PAYMENT_SERVICE_WEBHOOK_SECRET: webhookSecret,
    });

    const user = await database.pool.query<{ id: string }>(
      "insert into users (status) values ('active') returning id",
    );
    const userId = user.rows[0]?.id;
    expect(userId).toBeTruthy();
    if (!userId) return;

    const subscriptionId = `subscription-test-${randomUUID()}`;
    let authoritativeStatus = statusFor("active", "completed", subscriptionId);
    const service = createExternalBillingService({
      pool: database.pool,
      config,
      client: fakeClient(() => authoritativeStatus),
      now: () => fixedNow,
    });

    const invalid = signedEvent(
      userId,
      `invalid-${randomUUID()}`,
      "subscription.activated",
      "2026-09-07T10:01:00.000Z",
    );
    await expect(
      service.handleWebhook({ ...invalid, signature: "0".repeat(64) }),
    ).rejects.toMatchObject({ statusCode: 401, errorCode: "invalid_payment_signature" });

    const wrongHeader = signedEvent(
      userId,
      `header-${randomUUID()}`,
      "subscription.activated",
      "2026-09-07T10:02:00.000Z",
    );
    await expect(
      service.handleWebhook({ ...wrongHeader, eventHeader: "payment.failed" }),
    ).rejects.toMatchObject({ statusCode: 400, errorCode: "payment_event_mismatch" });

    const activated = signedEvent(
      userId,
      `active-${randomUUID()}`,
      "subscription.activated",
      "2026-09-07T10:03:00.000Z",
    );
    expect(await service.handleWebhook(activated)).toEqual({ duplicate: false, stale: false });
    expect(await service.handleWebhook(activated)).toEqual({ duplicate: true, stale: false });

    let entitlement = await database.pool.query<{ status: string; ends_at: Date }>(
      `select e.status, e.ends_at
         from payment_service_subscription_state s
         join entitlements e on e.id = s.entitlement_id
        where s.user_id = $1`,
      [userId],
    );
    expect(entitlement.rows[0]?.status).toBe("active");
    expect(entitlement.rows[0]?.ends_at.toISOString()).toBe(periodEnd);

    authoritativeStatus = statusFor("canceled", "completed", subscriptionId);
    const canceled = signedEvent(
      userId,
      `cancel-${randomUUID()}`,
      "subscription.canceled",
      "2026-09-07T10:10:00.000Z",
    );
    expect(await service.handleWebhook(canceled)).toEqual({ duplicate: false, stale: false });
    entitlement = await database.pool.query<{ status: string; ends_at: Date }>(
      `select e.status, e.ends_at
         from payment_service_subscription_state s
         join entitlements e on e.id = s.entitlement_id
        where s.user_id = $1`,
      [userId],
    );
    expect(entitlement.rows[0]?.status).toBe("cancelled");
    expect(entitlement.rows[0]?.ends_at.toISOString()).toBe(periodEnd);

    authoritativeStatus = statusFor("expired", "failed", subscriptionId);
    const stale = signedEvent(
      userId,
      `stale-${randomUUID()}`,
      "subscription.expired",
      "2026-09-07T10:05:00.000Z",
    );
    expect(await service.handleWebhook(stale)).toEqual({ duplicate: false, stale: true });
    const staleEntitlement = await database.pool.query<{ status: string }>(
      `select e.status
         from payment_service_subscription_state s
         join entitlements e on e.id = s.entitlement_id
        where s.user_id = $1`,
      [userId],
    );
    expect(staleEntitlement.rows[0]?.status).toBe("cancelled");

    authoritativeStatus = statusFor("canceled", "refunded", subscriptionId);
    const refunded = signedEvent(
      userId,
      `refund-${randomUUID()}`,
      "payment.refunded",
      "2026-09-07T10:20:00.000Z",
    );
    expect(await service.handleWebhook(refunded)).toEqual({ duplicate: false, stale: false });

    const finalState = await database.pool.query<{
      entitlement_status: string;
      refund_events: number;
      stale_events: number;
      processed_events: number;
    }>(
      `select
         (select e.status
            from payment_service_subscription_state s
            join entitlements e on e.id = s.entitlement_id
           where s.user_id = $1) as entitlement_status,
         (select count(*)::integer
            from entitlement_events ee
            join payment_service_subscription_state s on s.entitlement_id = ee.entitlement_id
           where s.user_id = $1 and ee.action = 'refund') as refund_events,
         (select count(*)::integer
            from payment_service_webhook_events
           where user_id = $1 and processing_status = 'ignored_stale') as stale_events,
         (select count(*)::integer
            from payment_service_webhook_events
           where user_id = $1 and processing_status = 'processed') as processed_events`,
      [userId],
    );
    expect(finalState.rows[0]).toMatchObject({
      entitlement_status: "refunded",
      refund_events: 1,
      stale_events: 1,
      processed_events: 3,
    });
  });

  it("records a succeeded payment_orders row with stored attribution on payment.completed", async () => {
    if (!database || !databaseUrl) {
      throw new Error("DATABASE_URL is required for the external billing test.");
    }

    const config = readApiConfig({
      APP_ENV: "test",
      PUBLIC_APP_URL: "https://skillup.example",
      DATABASE_URL: databaseUrl,
      SESSION_SECRET: "external-billing-test-secret-at-least-32-bytes",
      FEATURE_PREMIUM_ENABLED: "true",
      FEATURE_PAYMENT_SERVICE_ENABLED: "true",
      PAYMENT_SERVICE_BASE_URL: "https://payments.example",
      PAYMENT_SERVICE_API_KEY: "external-billing-api-key",
      PAYMENT_SERVICE_WEBHOOK_SECRET: webhookSecret,
    });

    const user = await database.pool.query<{ id: string }>(
      "insert into users (status) values ('active') returning id",
    );
    const userId = user.rows[0]?.id;
    expect(userId).toBeTruthy();
    if (!userId) return;

    await database.pool.query(
      `update users
          set premium_attribution = $2::jsonb
        where id = $1`,
      [
        userId,
        JSON.stringify({
          utm: "T",
          package: "2",
          parameter: "20percentoff",
          payment: "jazzcash",
          landing: "landing2",
        }),
      ],
    );

    const subscriptionId = `subscription-test-${randomUUID()}`;
    const service = createExternalBillingService({
      pool: database.pool,
      config,
      client: fakeClient(() => statusFor("active", "completed", subscriptionId)),
      now: () => fixedNow,
    });

    const paymentId = `pay-${randomUUID()}`;
    const completed = signedEvent(
      userId,
      `completed-${randomUUID()}`,
      "payment.completed",
      "2026-09-07T10:30:00.000Z",
      {
        paymentId,
        subscriptionId,
        amountMinor: 99_000,
        planCode: "monthly",
        chargeKind: "full",
        txn_ref_no: "TXN-TEST-1",
      },
    );
    expect(await service.handleWebhook(completed)).toEqual({ duplicate: false, stale: false });
    expect(await service.handleWebhook(completed)).toEqual({ duplicate: true, stale: false });

    const order = await database.pool.query<{
      status: string;
      amount_minor: number;
      attribution: Record<string, unknown>;
      idempotency_key: string;
      provider_reference: string | null;
    }>(
      `select status, amount_minor, attribution, idempotency_key, provider_reference
         from payment_orders
        where user_id = $1
          and idempotency_key = $2`,
      [userId, `payment-service:${paymentId}`],
    );
    expect(order.rows[0]).toMatchObject({
      status: "succeeded",
      amount_minor: 99_000,
      idempotency_key: `payment-service:${paymentId}`,
      provider_reference: "TXN-TEST-1",
      attribution: {
        utm: "T",
        utm_source: "T",
        package: "2",
        parameter: "20percentoff",
        payment: "jazzcash",
        landing: "landing2",
      },
    });
    expect(order.rows[0]?.attribution["omitFromCampaignReport"]).toBeUndefined();
  });
});

async function cancellationFixture() {
  if (!database || !databaseUrl) throw new Error("Missing disposable database");
  const config = readApiConfig({
    APP_ENV: "test",
    PUBLIC_APP_URL: "https://skillup.example",
    DATABASE_URL: databaseUrl,
    SESSION_SECRET: "external-billing-test-secret-at-least-32-bytes",
    FEATURE_PREMIUM_ENABLED: "true",
    FEATURE_PAYMENT_SERVICE_ENABLED: "true",
    PAYMENT_SERVICE_BASE_URL: "https://payments.example",
    PAYMENT_SERVICE_API_KEY: "external-billing-api-key",
    PAYMENT_SERVICE_WEBHOOK_SECRET: webhookSecret,
  });

  const pool = database.pool;
  const userId = randomUUID();
  const number =
    "0399" + String(Number.parseInt(userId.slice(0, 7), 16) % 10000000).padStart(7, "0");
  await pool.query("insert into users (id,status) values ($1,'active')", [userId]);
  await pool.query(
    "insert into user_phone_identities (user_id,phone_normalized,phone_display,verified_at,created_at,updated_at) values ($1,$2,$3,now(),now(),now())",
    [userId, "+92" + number.slice(1), number],
  );
  const id = "test-" + randomUUID();
  const calls: string[] = [];
  const provider = {
    state: statusFor("active", "completed", id),
    cancel: async (target: string) => {
      provider.state = statusFor("canceled", "completed", target);
    },
  };
  const client: ExternalPaymentClient = {
    ...fakeClient(() => provider.state),
    cancelSubscription: async (target) => {
      calls.push(target);
      await provider.cancel(target);
      return {};
    },
  };
  const billing = createExternalBillingService({ pool, config, client, now: () => fixedNow });
  const premium = (enabled: boolean) =>
    createCommercialService({
      pool,
      config: { ...config, FEATURE_PAYMENT_SERVICE_ENABLED: enabled },
      paymentClient: client,
      now: () => new Date(fixedNow.valueOf() + 60000),
    });
  const active = async () =>
    (
      await pool.query(
        "select 1 from entitlements where user_id=$1 and status in ('active','grace')",
        [userId],
      )
    ).rows.length;
  const confirmations = async () =>
    (
      await pool.query(
        "select 1 from commercial_events where user_id=$1 and event_name='premium_unsubscribed'",
        [userId],
      )
    ).rows.length;
  return {
    pool,
    userId,
    number,
    id,
    provider,
    calls,
    billing,
    service: premium(true),
    local: premium(false),
    active,
    confirmations,
  };
}

describeWithPostgres("learner unsubscribe reconciliation", () => {
  it("checks ownership and stops delayed status and activation from undoing cancellation", async () => {
    const { userId, number, id, provider, calls, billing, service, active, confirmations } =
      await cancellationFixture();
    await billing.getStatus(userId);
    expect(await active()).toBe(1);
    const other = randomUUID();
    expect((await service.lookupPremiumByMsisdn(number, other)).subscribed).toBe(false);
    expect((await service.unsubscribePremiumByMsisdn(number, other)).cancelled).toBe(false);
    expect(calls).toEqual([]);
    expect(await service.lookupPremiumByMsisdn(number, userId)).toMatchObject({
      subscribed: true,
      planCode: "premium-monthly",
    });
    expect((await service.unsubscribePremiumByMsisdn(number, userId)).cancelled).toBe(true);
    await billing.getStatus(userId);
    expect((await service.unsubscribePremium(userId)).cancelled).toBe(false);
    expect(calls).toEqual([id]);
    expect(await confirmations()).toBe(1);
    expect(await active()).toBe(0);
    provider.state = statusFor("active", "completed", id);
    await expect(billing.getStatus(userId)).rejects.toMatchObject({ statusCode: 503 });
    await billing.handleWebhook(
      signedEvent(userId, randomUUID(), "subscription.activated", fixedNow.toISOString()),
    );
    expect(await active()).toBe(0);
    provider.state = statusFor("active");
    await billing.getStatus(userId);
    expect(await active()).toBe(1);
  });

  it.each([
    "timeout",
    "unchanged",
    "missing",
    "partial",
    "unknown",
    "wrong-plan",
    "readback-outage",
  ] as const)("never claims success during %s", async (mode) => {
    const { userId, provider, id, service, calls, billing, active, confirmations } =
      await cancellationFixture();
    await billing.getStatus(userId);
    if (mode === "unknown") provider.state = { ...provider.state, subscriptions: [] };
    if (mode === "wrong-plan")
      provider.state = {
        ...provider.state,
        subscriptions: provider.state.subscriptions.map((s) => ({ ...s, plan_code: "other" })),
      };
    if (mode === "partial")
      provider.state = {
        ...provider.state,
        subscriptions: [...provider.state.subscriptions, ...statusFor("past_due").subscriptions],
      };
    provider.cancel = async (target) => {
      if (mode === "timeout" || (mode === "partial" && target !== id))
        throw new Error("provider unavailable");
      if (mode === "readback-outage")
        Object.defineProperty(provider, "state", {
          get() {
            throw new Error("readback failed");
          },
        });
      if (mode === "missing") provider.state = { ...statusFor("canceled"), subscriptions: [] };
    };
    await expect(service.unsubscribePremium(userId)).rejects.toMatchObject({ statusCode: 503 });
    if (mode === "unknown" || mode === "wrong-plan") expect(calls).toEqual([]);
    expect(await active()).toBe(1);
    expect(await confirmations()).toBe(0);
  });

  it("confirms a concurrent provider 404 only on explicit closure and records one cancellation", async () => {
    const { userId, provider, id, service, billing, active, confirmations } =
      await cancellationFixture();
    await billing.getStatus(userId);
    provider.cancel = async () => {
      throw new ExternalPaymentRequestError(404, "missing", "missing");
    };
    await expect(service.unsubscribePremium(userId)).rejects.toMatchObject({ statusCode: 503 });
    provider.cancel = async () => {
      provider.state = statusFor("canceled", "completed", id);
      throw new ExternalPaymentRequestError(404, "missing", "missing");
    };
    const results = await Promise.all([
      service.unsubscribePremium(userId),
      service.unsubscribePremium(userId),
    ]);
    expect(results.filter((r) => r.cancelled)).toHaveLength(1);
    expect(await confirmations()).toBe(1);
    expect(await active()).toBe(0);
  });

  it("cancels all renewable plans even without a local entitlement", async () => {
    const { userId, provider, number, service, calls, confirmations } = await cancellationFixture();
    const states = ["initiated", "trialing", "paused", "past_due", "payment_failed"] as const;
    provider.state = {
      ...provider.state,
      subscriptions: states.flatMap((status) =>
        statusFor("active").subscriptions.map((s) => ({
          ...s,
          plan_code: "yearly",
          interval: "yearly" as const,
          status,
          amount_minor: 499900,
        })),
      ),
    };
    const ids = provider.state.subscriptions.map((s) => s.id);
    provider.cancel = async (target) => {
      provider.state = {
        ...statusFor("canceled"),
        subscriptions: provider.state.subscriptions.map((s) =>
          s.id === target ? { ...s, status: "canceled" as const } : s,
        ),
      };
    };
    expect((await service.lookupPremiumByMsisdn(number, userId)).planCode).toBe("premium-yearly");
    expect((await service.unsubscribePremium(userId)).cancelled).toBe(true);
    expect(calls).toEqual(ids);
    expect(await confirmations()).toBe(5);
  });

  it("keeps legacy local cancellation and refuses to skip known upstream renewals", async () => {
    const { userId, local, service, pool, calls, billing, active } = await cancellationFixture();
    expect((await local.unsubscribePremium(userId)).cancelled).toBe(false);
    await billing.getStatus(userId);
    await expect(local.unsubscribePremium(userId)).rejects.toMatchObject({ statusCode: 503 });
    expect(await active()).toBe(1);
    await pool.query("delete from payment_service_subscription_state where user_id=$1", [userId]);
    expect((await local.unsubscribePremium(userId)).cancelled).toBe(true);
    expect(await active()).toBe(0);
    expect(calls).toEqual([]);
    expect((await service.unsubscribePremium(userId)).cancelled).toBe(true);
  });
});
