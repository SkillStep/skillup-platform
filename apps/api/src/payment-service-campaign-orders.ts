import { createHash, randomBytes } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import {
  type PremiumAttribution,
  premiumAttributionJson,
  sanitizePremiumAttribution,
} from "./premium-attribution.js";

const GET_STATUS_TIMEOUT_MS = 8_000;

export type PaymentServiceCampaignEvent = Readonly<{
  eventId: string;
  type: string;
  userId: string;
  createdAt: string;
  data: Readonly<Record<string, unknown>>;
}>;

export type RecordedCampaignOrder = Readonly<{
  orderId: string;
  created: boolean;
  attribution: PremiumAttribution;
  attributionEmpty: boolean;
  paymentId: string;
  amountMinor: number;
  planCode: "premium-monthly" | "premium-yearly";
}>;

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asPositiveInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Readonly<Record<string, unknown>>;
}

function pakistanStamp(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${get("second")}`;
}

/** Same shape as JazzCash V11 merchant references (Goo + PKT stamp + 2 hex). */
export function paymentServiceMerchantReference(now: Date): string {
  return `Goo${pakistanStamp(now)}${randomBytes(1).toString("hex").toUpperCase()}`;
}

export function extractPaymentServicePaymentId(
  data: Readonly<Record<string, unknown>>,
): string | null {
  const payment = asRecord(data["payment"]);
  return (
    asNonEmptyString(data["paymentId"]) ??
    asNonEmptyString(data["payment_id"]) ??
    asNonEmptyString(payment?.["id"]) ??
    asNonEmptyString(payment?.["paymentId"]) ??
    asNonEmptyString(data["id"])
  );
}

export function extractPaymentServiceAmountMinor(
  data: Readonly<Record<string, unknown>>,
): number | null {
  const payment = asRecord(data["payment"]);
  const direct =
    asPositiveInt(data["amountMinor"]) ??
    asPositiveInt(data["amount_minor"]) ??
    asPositiveInt(data["stepAmountMinor"]) ??
    asPositiveInt(data["step_amount_minor"]) ??
    asPositiveInt(payment?.["amountMinor"]) ??
    asPositiveInt(payment?.["amount_minor"]);
  if (direct) return direct;

  // Digisphere sometimes sends PKR major units (e.g. 4999) instead of minor (499900).
  const majorOrMinor =
    asPositiveInt(data["amount"]) ??
    asPositiveInt(data["fullAmountMinor"]) ??
    asPositiveInt(payment?.["amount"]);
  if (!majorOrMinor) return null;
  if (majorOrMinor >= 100_000) return majorOrMinor;
  return majorOrMinor * 100;
}

export function extractPaymentServicePlanCode(
  data: Readonly<Record<string, unknown>>,
): "premium-monthly" | "premium-yearly" | null {
  const raw =
    asNonEmptyString(data["planCode"]) ??
    asNonEmptyString(data["plan_code"]) ??
    asNonEmptyString(data["localPlanCode"]);
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "premium-yearly" || normalized === "yearly" || normalized === "year") {
    return "premium-yearly";
  }
  if (normalized === "premium-monthly" || normalized === "monthly" || normalized === "month") {
    return "premium-monthly";
  }
  return null;
}

export function shouldRecordCampaignOrderFromWebhook(type: string): boolean {
  return type === "payment.completed" || type === "subscription.activated";
}

/**
 * Resolve last-touch campaign attribution Digisphere never sends.
 * Prefer users.premium_attribution, then latest JazzCash wallet-link intent.
 */
export async function loadStoredPremiumAttribution(
  client: Pool | PoolClient,
  userId: string,
): Promise<Readonly<{ attribution: PremiumAttribution; source: "user" | "intent" | "empty" }>> {
  const userRow = await client.query<{ premium_attribution: unknown }>(
    `select premium_attribution
       from users
      where id = $1`,
    [userId],
  );
  const fromUser = sanitizePremiumAttribution(userRow.rows[0]?.premium_attribution);
  if (Object.keys(fromUser).length > 0) {
    return { attribution: fromUser, source: "user" };
  }

  const intentRow = await client.query<{ attribution: unknown }>(
    `select attribution
       from jazzcash_wallet_link_intents
      where user_id = $1
      order by
        case when status = 'completed' then 0 else 1 end,
        updated_at desc,
        created_at desc
      limit 1`,
    [userId],
  );
  const fromIntent = sanitizePremiumAttribution(intentRow.rows[0]?.attribution);
  if (Object.keys(fromIntent).length > 0) {
    return { attribution: fromIntent, source: "intent" };
  }

  return { attribution: {}, source: "empty" };
}

async function resolveLocalPlanCode(
  client: Pool | PoolClient,
  userId: string,
  data: Readonly<Record<string, unknown>>,
): Promise<"premium-monthly" | "premium-yearly" | null> {
  const fromEvent = extractPaymentServicePlanCode(data);
  if (fromEvent) return fromEvent;

  const intent = await client.query<{ plan_code: string }>(
    `select plan_code
       from jazzcash_wallet_link_intents
      where user_id = $1
      order by
        case when status = 'completed' then 0 else 1 end,
        updated_at desc,
        created_at desc
      limit 1`,
    [userId],
  );
  const intentCode = intent.rows[0]?.plan_code;
  if (intentCode === "premium-monthly" || intentCode === "premium-yearly") return intentCode;

  const entitlement = await client.query<{ code: string }>(
    `select p.code
       from entitlements e
       join commercial_plan_versions v on v.id = e.plan_version_id
       join commercial_plans p on p.id = v.plan_id
      where e.user_id = $1
        and e.status in ('active', 'grace')
      order by e.updated_at desc
      limit 1`,
    [userId],
  );
  const code = entitlement.rows[0]?.code;
  if (code === "premium-monthly" || code === "premium-yearly") return code;
  return null;
}

/**
 * Idempotently record a succeeded SkillUp payment_orders row for Digisphere charges
 * so Campaign Daily/Detailed can count the Sub with stored landing attribution.
 */
export async function recordPaymentServiceCampaignOrder(
  pool: Pool,
  event: PaymentServiceCampaignEvent,
  now: Date = new Date(),
): Promise<RecordedCampaignOrder | null> {
  if (!shouldRecordCampaignOrderFromWebhook(event.type)) return null;

  const paymentId = extractPaymentServicePaymentId(event.data);
  if (!paymentId) {
    console.warn(
      `[payment-service-campaign] ${event.type} missing paymentId; campaign order skipped eventId=${event.eventId}`,
    );
    return null;
  }

  const connection = await pool.connect();
  try {
    await connection.query("begin");

    const planCode = await resolveLocalPlanCode(connection, event.userId, event.data);
    if (!planCode) {
      await connection.query("rollback");
      console.warn(
        `[payment-service-campaign] could not resolve local plan for user=${event.userId} paymentId=${paymentId}`,
      );
      return null;
    }

    const plan = await connection.query<{ plan_version_id: string; amount_minor: number }>(
      `select plan_version_id, amount_minor
         from active_commercial_plan_catalog
        where code = $1
        for share`,
      [planCode],
    );
    const planVersionId = plan.rows[0]?.plan_version_id;
    const catalogAmountMinor = plan.rows[0]?.amount_minor ?? null;
    if (!planVersionId || !catalogAmountMinor) {
      await connection.query("rollback");
      console.warn(
        `[payment-service-campaign] active plan missing for code=${planCode} paymentId=${paymentId}`,
      );
      return null;
    }

    const extractedAmountMinor = extractPaymentServiceAmountMinor(event.data);
    const amountMinor = extractedAmountMinor ?? catalogAmountMinor;
    if (extractedAmountMinor == null) {
      console.warn(
        `[payment-service-campaign] ${event.type} missing amountMinor; using catalog amount ${catalogAmountMinor} for ${planCode} paymentId=${paymentId}`,
      );
    }

    const loaded = await loadStoredPremiumAttribution(connection, event.userId);
    if (loaded.source === "empty") {
      console.warn(
        `[payment-service-campaign] attribution empty for user=${event.userId} paymentId=${paymentId}; order will still be recorded`,
      );
    }

    // payment_orders_expiry requires checkout_expires_at > created_at.
    const checkoutExpiresAt = new Date(now.getTime() + 30 * 60_000);
    const idempotencyKey = `payment-service:${paymentId}`;
    const providerReference =
      asNonEmptyString(event.data["txn_ref_no"]) ??
      asNonEmptyString(event.data["txnRefNo"]) ??
      asNonEmptyString(event.data["jazzcash_rrn"]) ??
      asNonEmptyString(event.data["jazzcashRrn"]) ??
      asNonEmptyString(event.data["rrn"]) ??
      paymentId;

    const existing = await connection.query<{ id: string }>(
      `select id
         from payment_orders
        where user_id = $1
          and idempotency_key = $2
        for update`,
      [event.userId, idempotencyKey],
    );
    const existingId = existing.rows[0]?.id;
    if (existingId) {
      await connection.query(
        `update payment_orders
            set status = 'succeeded',
                completed_at = coalesce(completed_at, $2::timestamptz),
                provider_reference = coalesce(provider_reference, $3),
                attribution = case
                  when attribution = '{}'::jsonb then $4::jsonb
                  else attribution
                end,
                updated_at = $2::timestamptz,
                failure_code = null,
                failure_message = null
          where id = $1`,
        [existingId, now, providerReference, premiumAttributionJson(loaded.attribution)],
      );
      await connection.query(
        `update entitlements
            set source_order_id = coalesce(source_order_id, $2),
                updated_at = $3
          where user_id = $1
            and status in ('active', 'grace')
            and source_order_id is null`,
        [event.userId, existingId, now],
      );
      await connection.query("commit");
      return {
        orderId: existingId,
        created: false,
        attribution: loaded.attribution,
        attributionEmpty: loaded.source === "empty",
        paymentId,
        amountMinor,
        planCode,
      };
    }

    let orderId: string | null = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const merchantReference = paymentServiceMerchantReference(new Date(now.getTime() + attempt));
      try {
        await connection.query("savepoint ps_campaign_order");
        const inserted = await connection.query<{ id: string }>(
          `insert into payment_orders (
             user_id, plan_version_id, provider, status, amount_minor, currency,
             idempotency_key, merchant_reference, provider_reference,
             checkout_expires_at, completed_at, attribution, created_at, updated_at
           )
           values (
             $1, $2, 'jazzcash', 'succeeded', $3, 'PKR',
             $4, $5, $6,
             $7::timestamptz, $8::timestamptz, $9::jsonb, $8::timestamptz, $8::timestamptz
           )
           returning id`,
          [
            event.userId,
            planVersionId,
            amountMinor,
            idempotencyKey,
            merchantReference,
            providerReference,
            checkoutExpiresAt,
            now,
            premiumAttributionJson(loaded.attribution),
          ],
        );
        await connection.query("release savepoint ps_campaign_order");
        orderId = inserted.rows[0]?.id ?? null;
        break;
      } catch (error) {
        await connection.query("rollback to savepoint ps_campaign_order").catch(() => undefined);
        const constraint =
          typeof error === "object" &&
          error !== null &&
          "constraint" in error &&
          typeof (error as Readonly<{ constraint?: unknown }>).constraint === "string"
            ? (error as Readonly<{ constraint: string }>).constraint
            : null;
        if (
          constraint === "payment_orders_merchant_reference_key" ||
          constraint === "payment_orders_merchant_reference_unique"
        ) {
          continue;
        }
        if (constraint === "payment_orders_user_idempotency_unique") {
          const raced = await connection.query<{ id: string }>(
            `select id from payment_orders where user_id = $1 and idempotency_key = $2`,
            [event.userId, idempotencyKey],
          );
          orderId = raced.rows[0]?.id ?? null;
          break;
        }
        throw error;
      }
    }

    if (!orderId) {
      await connection.query("rollback");
      throw new Error(`Could not allocate payment_orders row for payment-service ${paymentId}`);
    }

    await connection.query(
      `insert into payment_events (
         order_id, provider, provider_event_id, event_type, provider_status,
         signature_verified, payload_digest, received_at
       )
       values ($1, 'jazzcash', $2, 'ipn', 'completed', true, $3, $4)
       on conflict (provider, provider_event_id) do nothing`,
      [
        orderId,
        `payment-service:${event.eventId}`,
        createHash("sha256").update(`${event.eventId}:${paymentId}`).digest("hex"),
        now,
      ],
    );

    await connection.query(
      `update entitlements
          set source_order_id = coalesce(source_order_id, $2),
              updated_at = $3
        where user_id = $1
          and status in ('active', 'grace')
          and source_order_id is null`,
      [event.userId, orderId, now],
    );

    await connection.query("commit");
    return {
      orderId,
      created: true,
      attribution: loaded.attribution,
      attributionEmpty: loaded.source === "empty",
      paymentId,
      amountMinor,
      planCode,
    };
  } catch (error) {
    await connection.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export async function getStatusWithTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number = GET_STATUS_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`payment_status_timeout_after_${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export { GET_STATUS_TIMEOUT_MS };
