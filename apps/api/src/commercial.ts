import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { DatabaseClient } from "@skillup/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { AuthRequestError, type AuthService, normalizePakistanMobile } from "./auth.js";
import {
  type ApiConfig,
  isJazzCashV11CheckoutEnabled,
  isPremiumCheckoutBypassEnabled,
} from "./config.js";
import {
  createExternalPaymentClient,
  type ExternalPaymentClient,
} from "./external-payment-client.js";
import type { JazzCashCpsClient } from "./jazzcash-cps.js";
import { acknowledgeJazzCashIpn, type ForwardedIpn } from "./jazzcash-ipn-forward.js";
import { verifyJazzCashV11SecureHash } from "./jazzcash-v11.js";
import {
  type PremiumAttribution,
  PremiumAttributionInputSchema,
  premiumAttributionJson,
  sanitizePremiumAttribution,
} from "./premium-attribution.js";
import {
  cancelAtProvider,
  recordCancellation,
  remotePremiumPlan,
  unlinkWalletAtProvider,
} from "./premium-cancellation.js";
import { BoundedRateLimitStore } from "./rate-limit.js";
import { requireAuthenticatedLearner, requireTrustedRequestOrigin } from "./request-auth.js";

const CreateOrderSchema = z
  .object({
    planCode: z.enum(["premium-monthly", "premium-yearly"]),
    idempotencyKey: z.string().trim().min(12).max(128),
    msisdn: z
      .string()
      .trim()
      .regex(/^\d{11,15}$/, "Enter a JazzCash mobile number using 11–15 digits.")
      .optional(),
  })
  .strict();

const OrderParamsSchema = z.object({ orderId: z.string().uuid() });
const OfferEventSchema = z
  .object({
    planCode: z.enum(["premium-monthly", "premium-yearly"]).optional(),
    surface: z.string().trim().min(2).max(80).default("pricing"),
  })
  .strict();

const BypassActivateSchema = z
  .object({
    planCode: z.enum(["premium-monthly", "premium-yearly"]),
    attribution: PremiumAttributionInputSchema.optional(),
  })
  .strict();

const MsisdnLookupSchema = z
  .object({
    msisdn: z
      .string()
      .trim()
      .regex(/^\d{11,15}$/, "Enter a JazzCash mobile number using 11–15 digits."),
  })
  .strict();

const MsisdnUnsubscribeConfirmSchema = z
  .object({
    msisdn: z
      .string()
      .trim()
      .regex(/^\d{11,15}$/, "Enter a JazzCash mobile number using 11–15 digits."),
    confirm: z.literal(true),
  })
  .strict();

type PaymentStatus =
  | "created"
  | "pending"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "expired"
  | "refunded";

type Plan = Readonly<{
  code: string;
  name: string;
  planVersionId: string;
  version: number;
  currency: "PKR";
  amountMinor: number;
  billingPeriod: "month" | "year";
  capabilities: readonly string[];
  termsVersion: string;
  checkoutAvailable: boolean;
  checkoutMode: "jazzcash_wallet_link" | "premium_bypass" | null;
}>;

type PaymentOrder = Readonly<{
  id: string;
  planCode: string;
  planName: string;
  status: PaymentStatus;
  amountMinor: number;
  currency: "PKR";
  merchantReference: string;
  providerReference: string | null;
  checkoutExpiresAt: string;
  createdAt: string;
}>;

type Entitlement = Readonly<{
  id: string;
  planCode: string;
  status: "active" | "grace" | "expired" | "cancelled" | "refunded" | "revoked";
  startsAt: string;
  endsAt: string;
  graceEndsAt: string | null;
  capabilities: readonly string[];
}>;

type Checkout = Readonly<{
  order: PaymentOrder;
  method?: "POST";
  action?: string;
  fields?: Readonly<Record<string, string>>;
  providerResponseCode?: string | null;
  providerResponseMessage?: string | null;
}>;

export type CommercialService = Readonly<{
  listPlans: () => Promise<readonly Plan[]>;
  getAccount: (
    userId: string,
  ) => Promise<Readonly<{ entitlement: Entitlement | null; orders: readonly PaymentOrder[] }>>;
  createOrder: (input: {
    userId: string;
    planCode: "premium-monthly" | "premium-yearly";
    idempotencyKey: string;
    msisdn?: string;
  }) => Promise<Checkout>;
  getOrder: (userId: string, orderId: string) => Promise<PaymentOrder>;
  handleJazzCashCallback: (fields: Readonly<Record<string, string>>) => Promise<PaymentOrder>;
  activatePremiumBypass: (input: {
    userId: string;
    planCode: "premium-monthly" | "premium-yearly";
    attribution?: PremiumAttribution;
  }) => Promise<Readonly<{ entitlement: Entitlement }>>;
  unsubscribePremium: (
    userId: string,
  ) => Promise<Readonly<{ entitlement: Entitlement | null; cancelled: boolean }>>;
  /**
   * Verify ownership for a pay-first learner and report
   * whether an active/grace Premium entitlement exists. Does not mutate state.
   */
  lookupPremiumByMsisdn: (
    msisdn: string,
    learnerId: string,
  ) => Promise<Readonly<{ subscribed: boolean; planCode: string | null }>>;
  /**
   * Confirm cancellation only for the authenticated owner.
   */
  unsubscribePremiumByMsisdn: (
    msisdn: string,
    learnerId: string,
  ) => Promise<Readonly<{ entitlement: Entitlement | null; cancelled: boolean }>>;
  recordOfferView: (input: {
    userId: string | null;
    planCode?: string | undefined;
    surface: string;
  }) => Promise<void>;
}>;

class CommercialRequestError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "CommercialRequestError";
    this.statusCode = statusCode;
  }
}

/** JazzCash checkout stores digits (03…); auth stores +923…. */
export function jazzCashMsisdnVariants(msisdn: string): Readonly<{
  digits: string;
  phoneNormalized: string;
  phoneDisplay: string;
}> {
  const digits = msisdn.trim().replace(/\D/g, "");
  if (!/^\d{11,15}$/.test(digits)) {
    throw new CommercialRequestError(400, "Enter a valid JazzCash mobile number.");
  }
  let phoneNormalized: string;
  try {
    phoneNormalized = normalizePakistanMobile(digits);
  } catch (error) {
    if (error instanceof AuthRequestError) {
      throw new CommercialRequestError(400, "Enter a valid JazzCash mobile number.");
    }
    throw error;
  }
  return {
    digits,
    phoneNormalized,
    phoneDisplay: `0${phoneNormalized.slice(3)}`,
  };
}

async function resolveUserIdByJazzCashMsisdn(
  pool: DatabaseClient["pool"],
  msisdn: string,
): Promise<string | null> {
  const variants = jazzCashMsisdnVariants(msisdn);
  const byPhone = await pool.query<{ user_id: string }>(
    `select ph.user_id
       from user_phone_identities ph
       join users u on u.id = ph.user_id
      where ph.phone_normalized = $1
        and u.status = 'active'
      limit 1`,
    [variants.phoneNormalized],
  );
  if (byPhone.rows[0]?.user_id) return byPhone.rows[0].user_id;

  const byWallet = await pool.query<{ user_id: string }>(
    `select wl.user_id
       from jazzcash_wallet_links wl
       join users u on u.id = wl.user_id
      where wl.msisdn in ($1, $2)
        and u.status = 'active' and wl.status = 'active'
      order by wl.updated_at desc
      limit 1`,
    [variants.digits, variants.phoneDisplay],
  );
  return byWallet.rows[0]?.user_id ?? null;
}

async function activePremiumPlanCode(
  pool: DatabaseClient["pool"],
  userId: string,
): Promise<"premium-monthly" | "premium-yearly" | null> {
  const result = await pool.query<{ plan_code: "premium-monthly" | "premium-yearly" }>(
    `select p.code as plan_code
       from entitlements e
       join commercial_plan_versions v on v.id = e.plan_version_id
       join commercial_plans p on p.id = v.plan_id
      where e.user_id = $1
        and e.status in ('active', 'grace')
      order by e.updated_at desc
      limit 1`,
    [userId],
  );
  return result.rows[0]?.plan_code ?? null;
}

function mapOrder(row: Record<string, unknown>): PaymentOrder {
  if (
    typeof row["id"] !== "string" ||
    typeof row["plan_code"] !== "string" ||
    typeof row["plan_name"] !== "string" ||
    typeof row["status"] !== "string" ||
    typeof row["amount_minor"] !== "number" ||
    typeof row["merchant_reference"] !== "string" ||
    !(row["checkout_expires_at"] instanceof Date) ||
    !(row["created_at"] instanceof Date)
  ) {
    throw new Error("The payment query returned an invalid order.");
  }

  return {
    id: row["id"],
    planCode: row["plan_code"],
    planName: row["plan_name"],
    status: row["status"] as PaymentStatus,
    amountMinor: row["amount_minor"],
    currency: "PKR",
    merchantReference: row["merchant_reference"],
    providerReference:
      typeof row["provider_reference"] === "string" ? row["provider_reference"] : null,
    checkoutExpiresAt: row["checkout_expires_at"].toISOString(),
    createdAt: row["created_at"].toISOString(),
  };
}

function formatJazzCashTimestamp(date: Date): string {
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

function merchantReference(now: Date): string {
  // JazzCash pp_TxnRefNo max length is 20. SU + yyyyMMddHHmmss + 4 hex == 20.
  const suffix = randomBytes(2).toString("hex").toUpperCase();
  return `SU${formatJazzCashTimestamp(now)}${suffix}`;
}

export function jazzCashSecureHash(
  fields: Readonly<Record<string, string>>,
  integritySalt: string,
): string {
  const values = Object.entries(fields)
    .filter(
      ([key, value]) => key !== "pp_SecureHash" && key.startsWith("pp") && value.trim().length > 0,
    )
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, value]) => value);
  const message = [integritySalt, ...values].join("&");
  return createHmac("sha256", integritySalt).update(message, "utf8").digest("hex");
}

export function verifyJazzCashSecureHash(
  fields: Readonly<Record<string, string>>,
  integritySalt: string,
): boolean {
  const presented = fields["pp_SecureHash"]?.trim().toLowerCase() ?? "";
  if (!/^[a-f0-9]{64}$/.test(presented)) return false;
  const expected = jazzCashSecureHash(fields, integritySalt);
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(presented, "hex"));
}

/**
 * Accept classic lowercase SecureHash or JazzCash orchestrator (V11) uppercase SecureHash.
 * Used for Return URL, IPN, and internal settlement callbacks.
 */
export function verifyJazzCashIncomingSecureHash(
  fields: Readonly<Record<string, string>>,
  integritySalt: string,
): boolean {
  if (verifyJazzCashSecureHash(fields, integritySalt)) return true;
  return verifyJazzCashV11SecureHash(fields, integritySalt);
}

function payloadDigest(fields: Readonly<Record<string, string>>): string {
  const normalized = Object.fromEntries(
    Object.entries(fields).sort(([left], [right]) => (left < right ? -1 : 1)),
  );
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function providerOutcome(responseCode: string): PaymentStatus {
  if (["000", "121", "200"].includes(responseCode)) return "succeeded";
  if (["119", "124", "157", "210"].includes(responseCode)) return "pending";
  if (responseCode === "112") return "cancelled";
  if (responseCode === "116") return "expired";
  if (responseCode === "131") return "refunded";
  return "failed";
}

function createCheckoutFields(
  config: ApiConfig,
  row: Record<string, unknown>,
): Readonly<Record<string, string>> {
  if (
    typeof row["id"] !== "string" ||
    typeof row["plan_code"] !== "string" ||
    typeof row["merchant_reference"] !== "string" ||
    typeof row["amount_minor"] !== "number" ||
    !(row["created_at"] instanceof Date) ||
    !(row["checkout_expires_at"] instanceof Date) ||
    !config.JAZZCASH_MERCHANT_ID ||
    !config.JAZZCASH_PASSWORD ||
    !config.JAZZCASH_INTEGRITY_SALT ||
    !config.JAZZCASH_RETURN_URL
  ) {
    throw new CommercialRequestError(503, "JazzCash checkout is not fully configured.");
  }

  const fields: Record<string, string> = {
    pp_Version: config.JAZZCASH_VERSION,
    pp_TxnType: config.JAZZCASH_TXN_TYPE,
    pp_Language: "EN",
    pp_MerchantID: config.JAZZCASH_MERCHANT_ID,
    pp_Password: config.JAZZCASH_PASSWORD,
    pp_TxnRefNo: row["merchant_reference"],
    pp_Amount: row["amount_minor"].toString(),
    pp_TxnCurrency: "PKR",
    pp_TxnDateTime: formatJazzCashTimestamp(row["created_at"]),
    pp_BillReference: row["merchant_reference"],
    pp_Description: "SkillUp premium membership",
    pp_TxnExpiryDateTime: formatJazzCashTimestamp(row["checkout_expires_at"]),
    pp_ReturnURL: config.JAZZCASH_RETURN_URL,
    ppmpf_1: row["id"],
    ppmpf_2: row["plan_code"],
    ppmpf_3: "launch-v1",
  };
  if (config.JAZZCASH_BANK_ID) fields["pp_BankID"] = config.JAZZCASH_BANK_ID;
  if (config.JAZZCASH_PRODUCT_ID) fields["pp_ProductID"] = config.JAZZCASH_PRODUCT_ID;
  fields["pp_SecureHash"] = jazzCashSecureHash(fields, config.JAZZCASH_INTEGRITY_SALT);
  return fields;
}

function createDoTransactionFields(
  config: ApiConfig,
  row: Record<string, unknown>,
  msisdn: string,
): Readonly<Record<string, string>> {
  if (
    typeof row["merchant_reference"] !== "string" ||
    typeof row["amount_minor"] !== "number" ||
    !(row["created_at"] instanceof Date) ||
    !(row["checkout_expires_at"] instanceof Date) ||
    !config.JAZZCASH_MERCHANT_ID ||
    !config.JAZZCASH_PASSWORD ||
    !config.JAZZCASH_INTEGRITY_SALT ||
    !config.JAZZCASH_RETURN_URL
  ) {
    throw new CommercialRequestError(503, "JazzCash checkout is not fully configured.");
  }

  const fields: Record<string, string> = {
    pp_Amount: row["amount_minor"].toString(),
    pp_BillReference: `B${formatJazzCashTimestamp(row["created_at"])}`,
    pp_Description: "SkillUp premium membership",
    pp_Language: "EN",
    pp_MerchantID: config.JAZZCASH_MERCHANT_ID,
    pp_Password: config.JAZZCASH_PASSWORD,
    pp_ReturnURL: config.JAZZCASH_RETURN_URL,
    pp_TxnCurrency: "PKR",
    pp_TxnDateTime: formatJazzCashTimestamp(row["created_at"]),
    pp_TxnExpiryDateTime: formatJazzCashTimestamp(row["checkout_expires_at"]),
    pp_TxnRefNo: row["merchant_reference"],
    pp_TxnType: config.JAZZCASH_TXN_TYPE,
    pp_Version: config.JAZZCASH_VERSION,
    ppmpf_1: msisdn,
    ppmpf_2: "",
    ppmpf_3: "",
    ppmpf_4: "",
    ppmpf_5: "",
  };
  fields["pp_SecureHash"] = jazzCashSecureHash(
    fields,
    config.JAZZCASH_INTEGRITY_SALT,
  ).toUpperCase();
  return fields;
}

const orderSelect = `select
  o.id,
  p.code as plan_code,
  p.name as plan_name,
  o.status,
  o.amount_minor,
  o.currency,
  o.merchant_reference,
  o.provider_reference,
  o.checkout_expires_at,
  o.created_at
from payment_orders o
join commercial_plan_versions v on v.id = o.plan_version_id
join commercial_plans p on p.id = v.plan_id`;

async function markOrderFromUnsignedDoTransaction(
  input: Readonly<{
    pool: DatabaseClient["pool"];
    orderId: string;
    responseCode: string;
    outcome: PaymentStatus;
    providerFields: Readonly<Record<string, string>>;
  }>,
): Promise<PaymentOrder> {
  const status: PaymentStatus =
    input.outcome === "pending" ||
    input.outcome === "cancelled" ||
    input.outcome === "expired" ||
    input.outcome === "failed"
      ? input.outcome
      : "failed";
  const digest = payloadDigest(input.providerFields);
  const providerEventId = `unsigned:${input.orderId}:${input.responseCode}:${digest.slice(0, 16)}`;
  const connection = await input.pool.connect();
  try {
    await connection.query("begin");
    await connection.query(
      `insert into payment_events (
         order_id,
         provider,
         provider_event_id,
         event_type,
         provider_status,
         signature_verified,
         payload_digest
       )
       values ($1, 'jazzcash', $2, 'checkout_return', $3, false, $4)
       on conflict (provider, provider_event_id) do nothing`,
      [input.orderId, providerEventId, input.responseCode, digest],
    );
    await connection.query(
      `update payment_orders
          set status = $2,
              updated_at = now()
        where id = $1
          and status in ('created', 'pending')`,
      [input.orderId, status],
    );
    const updated = await connection.query<Record<string, unknown>>(
      `${orderSelect}
       where o.id = $1`,
      [input.orderId],
    );
    await connection.query("commit");
    const row = updated.rows[0];
    if (!row) throw new Error("The updated payment order could not be loaded.");
    return mapOrder(row);
  } catch (error) {
    await connection.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    connection.release();
  }
}

export function createCommercialService(
  options: Readonly<{
    pool: DatabaseClient["pool"];
    config: ApiConfig;
    jazzCashCps?: JazzCashCpsClient;
    paymentClient?: Pick<
      ExternalPaymentClient,
      "getStatus" | "cancelSubscription" | "unlinkWallet"
    >;
    now?: () => Date;
  }>,
): CommercialService {
  const now = options.now ?? (() => new Date());

  const paymentClient = options.config.FEATURE_PAYMENT_SERVICE_ENABLED
    ? (options.paymentClient ?? createExternalPaymentClient(options.config))
    : undefined;

  const service: CommercialService = {
    listPlans: async () => {
      const result = await options.pool.query<{
        code: string;
        name: string;
        plan_version_id: string;
        version: number;
        currency: "PKR";
        amount_minor: number;
        billing_period: "month" | "year";
        capabilities: readonly string[];
        terms_version: string;
      }>(
        `select code, name, plan_version_id, version, currency, amount_minor,
                billing_period, capabilities, terms_version
           from active_commercial_plan_catalog
          order by amount_minor`,
      );

      return result.rows.map((row) => {
        const bypass = isPremiumCheckoutBypassEnabled(options.config);
        const jazzcash = isJazzCashV11CheckoutEnabled(options.config);
        return {
          code: row.code,
          name: row.name,
          planVersionId: row.plan_version_id,
          version: row.version,
          currency: row.currency,
          amountMinor: row.amount_minor,
          billingPeriod: row.billing_period,
          capabilities: row.capabilities,
          termsVersion: row.terms_version,
          checkoutAvailable:
            bypass ||
            (options.config.FEATURE_PREMIUM_ENABLED &&
              options.config.FEATURE_JAZZCASH_ENABLED &&
              options.config.JAZZCASH_MODE !== "disabled") ||
            jazzcash,
          // Bypass wins while JazzCash UAT is blocked so learners can test Premium features.
          checkoutMode: bypass
            ? ("premium_bypass" as const)
            : jazzcash
              ? ("jazzcash_wallet_link" as const)
              : null,
        };
      });
    },

    getAccount: async (userId) => {
      const entitlementResult = await options.pool.query<Record<string, unknown>>(
        `select
           e.id,
           p.code as plan_code,
           e.status,
           e.starts_at,
           e.ends_at,
           e.grace_ends_at,
           v.capabilities
         from active_user_capabilities a
         join entitlements e on e.id = a.entitlement_id
         join commercial_plan_versions v on v.id = e.plan_version_id
         join commercial_plans p on p.id = v.plan_id
         where a.user_id = $1
         order by e.ends_at desc
         limit 1`,
        [userId],
      );
      const row = entitlementResult.rows[0];
      const entitlement: Entitlement | null =
        row &&
        typeof row["id"] === "string" &&
        typeof row["plan_code"] === "string" &&
        typeof row["status"] === "string" &&
        row["starts_at"] instanceof Date &&
        row["ends_at"] instanceof Date &&
        Array.isArray(row["capabilities"])
          ? {
              id: row["id"],
              planCode: row["plan_code"],
              status: row["status"] as Entitlement["status"],
              startsAt: row["starts_at"].toISOString(),
              endsAt: row["ends_at"].toISOString(),
              graceEndsAt:
                row["grace_ends_at"] instanceof Date ? row["grace_ends_at"].toISOString() : null,
              capabilities: row["capabilities"] as readonly string[],
            }
          : null;

      const orders = await options.pool.query<Record<string, unknown>>(
        `${orderSelect}
         where o.user_id = $1
         order by o.created_at desc
         limit 20`,
        [userId],
      );
      return { entitlement, orders: orders.rows.map(mapOrder) };
    },

    createOrder: async ({ userId, planCode, idempotencyKey, msisdn }) => {
      if (
        !options.config.FEATURE_PREMIUM_ENABLED ||
        !options.config.FEATURE_JAZZCASH_ENABLED ||
        options.config.JAZZCASH_MODE === "disabled" ||
        !options.config.JAZZCASH_PAYMENT_URL
      ) {
        throw new CommercialRequestError(503, "Premium checkout is not enabled yet.");
      }
      if (msisdn && !options.jazzCashCps) {
        throw new CommercialRequestError(503, "JazzCash DoTransaction is not configured.");
      }

      const connection = await options.pool.connect();
      let insertedRowCount = 0;
      let orderRow: Record<string, unknown>;
      try {
        await connection.query("begin");
        const plan = await connection.query<{
          plan_version_id: string;
          amount_minor: number;
          currency: "PKR";
        }>(
          `select plan_version_id, amount_minor, currency
             from active_commercial_plan_catalog
            where code = $1
            for share`,
          [planCode],
        );
        const selected = plan.rows[0];
        if (!selected) {
          throw new CommercialRequestError(404, "The selected premium plan is unavailable.");
        }

        const createdAt = now();
        const checkoutExpiresAt = new Date(
          createdAt.getTime() + options.config.JAZZCASH_CHECKOUT_MINUTES * 60_000,
        );
        const inserted = await connection.query<Record<string, unknown>>(
          `insert into payment_orders (
             user_id,
             plan_version_id,
             provider,
             status,
             amount_minor,
             currency,
             idempotency_key,
             merchant_reference,
             checkout_expires_at,
             created_at,
             updated_at
           )
           values ($1, $2, 'jazzcash', 'pending', $3, $4, $5, $6, $7, $8, $8)
           on conflict (user_id, idempotency_key) do nothing
           returning id`,
          [
            userId,
            selected.plan_version_id,
            selected.amount_minor,
            selected.currency,
            idempotencyKey,
            merchantReference(createdAt),
            checkoutExpiresAt,
            createdAt,
          ],
        );
        insertedRowCount = inserted.rowCount ?? 0;

        const selectedOrder = await connection.query<Record<string, unknown>>(
          `${orderSelect}
           where o.user_id = $1 and o.idempotency_key = $2
           for update`,
          [userId, idempotencyKey],
        );
        const row = selectedOrder.rows[0];
        if (!row) throw new Error("The payment order could not be loaded.");
        if (row["status"] !== "pending" && row["status"] !== "created") {
          if (msisdn) {
            await connection.query("commit");
            return { order: mapOrder(row) };
          }
          throw new CommercialRequestError(
            409,
            "This checkout request already reached a final state.",
          );
        }
        if (row["checkout_expires_at"] instanceof Date && row["checkout_expires_at"] <= createdAt) {
          throw new CommercialRequestError(409, "This checkout request has expired.");
        }

        if (insertedRowCount === 1) {
          await connection.query(
            `insert into commercial_events (user_id, event_name, plan_code, order_id, properties)
             values ($1, 'checkout_started', $2, $3, '{"provider":"jazzcash"}'::jsonb)`,
            [userId, planCode, row["id"]],
          );
        }

        await connection.query("commit");
        orderRow = row;
      } catch (error) {
        await connection.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }

      if (!msisdn) {
        return {
          order: mapOrder(orderRow),
          method: "POST",
          action: options.config.JAZZCASH_PAYMENT_URL,
          fields: createCheckoutFields(options.config, orderRow),
        };
      }

      // Idempotent replay: do not charge JazzCash again for an existing pending order.
      if (insertedRowCount !== 1) {
        return { order: mapOrder(orderRow) };
      }

      const requestFields = createDoTransactionFields(options.config, orderRow, msisdn);
      let providerFields: Readonly<Record<string, string>>;
      try {
        providerFields = await options.jazzCashCps!.doTransaction(requestFields);
      } catch {
        throw new CommercialRequestError(
          502,
          "JazzCash did not accept the payment request. No Premium entitlement was granted.",
        );
      }

      const presentedHash = providerFields["pp_SecureHash"]?.trim() ?? "";
      if (!presentedHash) {
        const responseCode = providerFields["pp_ResponseCode"]?.trim() ?? "";
        const outcome = responseCode ? providerOutcome(responseCode) : "failed";
        if (outcome === "succeeded") {
          throw new CommercialRequestError(
            502,
            "JazzCash returned success without a verifiable signature. No Premium entitlement was granted.",
          );
        }
        // Sandbox/error DoTransaction bodies often omit pp_SecureHash. Record the failure
        // against the pending order without treating an unsigned body as payment proof.
        const failed = await markOrderFromUnsignedDoTransaction({
          pool: options.pool,
          orderId: String(orderRow["id"]),
          responseCode: responseCode || "unknown",
          outcome,
          providerFields,
        });
        return {
          order: failed,
          providerResponseCode: providerFields["pp_ResponseCode"] ?? null,
          providerResponseMessage: providerFields["pp_ResponseMessage"] ?? null,
        };
      }

      const settled = await service.handleJazzCashCallback(providerFields);
      return {
        order: settled,
        providerResponseCode: providerFields["pp_ResponseCode"] ?? null,
        providerResponseMessage: providerFields["pp_ResponseMessage"] ?? null,
      };
    },

    getOrder: async (userId, orderId) => {
      const result = await options.pool.query<Record<string, unknown>>(
        `${orderSelect}
         where o.id = $1 and o.user_id = $2`,
        [orderId, userId],
      );
      const row = result.rows[0];
      if (!row) throw new CommercialRequestError(404, "The payment order was not found.");
      return mapOrder(row);
    },

    handleJazzCashCallback: async (fields) => {
      const reference = fields["pp_TxnRefNo"];
      const responseCode = fields["pp_ResponseCode"];
      const amount = Number(fields["pp_Amount"]);
      const currency = fields["pp_TxnCurrency"];
      if (
        !reference ||
        !responseCode ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        currency !== "PKR"
      ) {
        throw new CommercialRequestError(400, "The JazzCash response is incomplete.");
      }

      const classicEnabled =
        options.config.FEATURE_JAZZCASH_ENABLED &&
        options.config.JAZZCASH_MODE !== "disabled" &&
        Boolean(options.config.JAZZCASH_INTEGRITY_SALT);
      const v11Enabled = isJazzCashV11CheckoutEnabled(options.config);
      const isV11MerchantReference = reference.startsWith("Goo");
      const integritySalt = isV11MerchantReference
        ? v11Enabled
          ? options.config.JAZZCASH_V11_INTEGRITY_SALT
          : undefined
        : classicEnabled
          ? options.config.JAZZCASH_INTEGRITY_SALT
          : undefined;
      if (!integritySalt) {
        throw new CommercialRequestError(503, "JazzCash callbacks are disabled.");
      }
      if (!verifyJazzCashIncomingSecureHash(fields, integritySalt)) {
        throw new CommercialRequestError(400, "The JazzCash response signature is invalid.");
      }

      const digest = payloadDigest(fields);
      const providerEventId =
        fields["pp_RetreivalReferenceNo"] ||
        fields["pp_AuthCode"] ||
        `${reference}:${responseCode}:${digest.slice(0, 16)}`;
      const outcome = providerOutcome(responseCode);
      const connection = await options.pool.connect();

      try {
        await connection.query("begin");
        const selected = await connection.query<Record<string, unknown>>(
          `select
             o.id,
             p.code as plan_code,
             p.name as plan_name,
             o.status,
             o.amount_minor,
             o.currency,
             o.merchant_reference,
             o.provider_reference,
             o.checkout_expires_at,
             o.created_at,
             o.user_id,
             o.plan_version_id,
             o.attribution,
             v.billing_period
           from payment_orders o
           join commercial_plan_versions v on v.id = o.plan_version_id
           join commercial_plans p on p.id = v.plan_id
           where o.merchant_reference = $1
           for update`,
          [reference],
        );
        const row = selected.rows[0];
        if (!row) {
          throw new CommercialRequestError(404, "The JazzCash order reference is unknown.");
        }

        const event = await connection.query<{ id: string }>(
          `insert into payment_events (
             order_id,
             provider,
             provider_event_id,
             event_type,
             provider_status,
             signature_verified,
             payload_digest
           )
           values ($1, 'jazzcash', $2, 'checkout_return', $3, true, $4)
           on conflict (provider, provider_event_id) do nothing
           returning id`,
          [row["id"], providerEventId, responseCode, digest],
        );
        if (event.rowCount === 0) {
          await connection.query("commit");
          return mapOrder(row);
        }

        if (row["amount_minor"] !== amount || row["currency"] !== currency) {
          await connection.query(
            `insert into reconciliation_cases (
               order_id,
               mismatch_kind,
               provider_evidence,
               internal_evidence
             )
             values (
               $1,
               case when $2::integer <> $3::integer then 'amount' else 'currency' end,
               jsonb_build_object('amountMinor', $2::integer, 'currency', $4::text, 'responseCode', $5::text),
               jsonb_build_object('amountMinor', $3::integer, 'currency', $6::text)
             )
             on conflict do nothing`,
            [row["id"], amount, row["amount_minor"], currency, responseCode, row["currency"]],
          );
          await connection.query(
            `insert into commercial_events (user_id, event_name, plan_code, order_id, properties)
             values ($1, 'reconciliation_opened', $2, $3, '{"reason":"payment_mismatch"}'::jsonb)`,
            [row["user_id"], row["plan_code"], row["id"]],
          );
          await connection.query("commit");
          throw new CommercialRequestError(
            409,
            "The provider response does not match the payment order.",
          );
        }

        const currentStatus = row["status"] as PaymentStatus;
        const effectiveOutcome =
          currentStatus === "refunded"
            ? "refunded"
            : currentStatus === "succeeded" && outcome !== "refunded"
              ? "succeeded"
              : outcome;

        await connection.query(
          `update payment_orders
              set status = $2,
                  provider_reference = coalesce($3, provider_reference),
                  completed_at = case when $2 in ('succeeded', 'refunded') then coalesce(completed_at, $4) else completed_at end,
                  failure_code = case when $2 = 'failed' then $5 else null end,
                  failure_message = case when $2 = 'failed' then $6 else null end,
                  updated_at = $4
            where id = $1`,
          [
            row["id"],
            effectiveOutcome,
            fields["pp_RetreivalReferenceNo"] || null,
            now(),
            effectiveOutcome === "failed" ? responseCode : null,
            effectiveOutcome === "failed"
              ? fields["pp_ResponseMessage"]?.slice(0, 500) || "JazzCash payment failed."
              : null,
          ],
        );

        if (effectiveOutcome === "succeeded") {
          const insertedEntitlement = await connection.query<{ id: string }>(
            `insert into entitlements (
               user_id,
               plan_version_id,
               source_order_id,
               status,
               starts_at,
               ends_at,
               created_at,
               updated_at
             )
             values (
               $1,
               $2,
               $3,
               'active',
               $4::timestamptz,
               case
                 when $5::text = 'month'
                   then $4::timestamptz + interval '1 month'
                 else $4::timestamptz + interval '1 year'
               end,
               $4::timestamptz,
               $4::timestamptz
             )
             on conflict (source_order_id) where source_order_id is not null do nothing
             returning id`,
            [row["user_id"], row["plan_version_id"], row["id"], now(), row["billing_period"]],
          );
          let entitlementId = insertedEntitlement.rows[0]?.id;
          if (!entitlementId) {
            const existing = await connection.query<{ id: string }>(
              "select id from entitlements where source_order_id = $1",
              [row["id"]],
            );
            entitlementId = existing.rows[0]?.id;
          }
          if (!entitlementId) throw new Error("The premium entitlement could not be resolved.");

          if (insertedEntitlement.rowCount === 1) {
            await connection.query(
              `insert into entitlement_events (
                 entitlement_id,
                 action,
                 actor_type,
                 reason,
                 previous_status,
                 next_status
               )
               values ($1, 'activate', 'system', 'Verified JazzCash payment', null, 'active')`,
              [entitlementId],
            );
            const attribution = sanitizePremiumAttribution(row["attribution"]);
            const commerceJson = JSON.stringify({
              verified: true,
              source: "jazzcash_callback",
              client: "backend",
              attribution,
            });
            await connection.query(
              `insert into commercial_events (
                 user_id,
                 event_name,
                 plan_code,
                 order_id,
                 entitlement_id,
                 properties
               )
               values
                 ($1, 'payment_succeeded', $2, $3, $4, $5::jsonb),
                 ($1, 'entitlement_activated', $2, $3, $4, $5::jsonb),
                 ($1, 'subscribe', $2, $3, $4, $5::jsonb),
                 ($1, 'purchase', $2, $3, $4, $5::jsonb)`,
              [row["user_id"], row["plan_code"], row["id"], entitlementId, commerceJson],
            );
          }
        } else if (effectiveOutcome === "refunded") {
          const entitlement = await connection.query<{
            id: string;
            previous_status: string;
          }>(
            `with previous as (
               select id, status
                 from entitlements
                where source_order_id = $1 and status <> 'refunded'
                for update
             ),
             updated as (
               update entitlements e
                  set status = 'refunded', updated_at = $2
                 from previous p
                where e.id = p.id
                returning e.id, p.status as previous_status
             )
             select id, previous_status from updated`,
            [row["id"], now()],
          );
          const entitlementId = entitlement.rows[0]?.id;
          if (entitlementId) {
            await connection.query(
              `insert into entitlement_events (
                 entitlement_id,
                 action,
                 actor_type,
                 reason,
                 previous_status,
                 next_status
               )
               values ($1, 'refund', 'system', 'Verified JazzCash refund', $2, 'refunded')`,
              [entitlementId, entitlement.rows[0]?.previous_status],
            );
            await connection.query(
              `insert into commercial_events (
                 user_id,
                 event_name,
                 plan_code,
                 order_id,
                 entitlement_id,
                 properties
               )
               values ($1, 'entitlement_refunded', $2, $3, $4, '{"verified":true}'::jsonb)`,
              [row["user_id"], row["plan_code"], row["id"], entitlementId],
            );
          }
        } else {
          const eventName =
            effectiveOutcome === "pending"
              ? "payment_pending"
              : effectiveOutcome === "failed"
                ? "payment_failed"
                : null;
          if (eventName) {
            await connection.query(
              `insert into commercial_events (
                 user_id,
                 event_name,
                 plan_code,
                 order_id,
                 properties
               )
               values ($1, $2, $3, $4, jsonb_build_object('responseCode', $5::text))`,
              [row["user_id"], eventName, row["plan_code"], row["id"], responseCode],
            );
          }
        }

        const updated = await connection.query<Record<string, unknown>>(
          `${orderSelect}
           where o.id = $1`,
          [row["id"]],
        );
        await connection.query("commit");
        const updatedRow = updated.rows[0];
        if (!updatedRow) throw new Error("The updated payment order could not be loaded.");
        return mapOrder(updatedRow);
      } catch (error) {
        await connection.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }
    },

    activatePremiumBypass: async ({ userId, planCode, attribution }) => {
      const attributionJson = premiumAttributionJson(sanitizePremiumAttribution(attribution));
      if (!isPremiumCheckoutBypassEnabled(options.config)) {
        throw new CommercialRequestError(503, "Premium checkout bypass is not enabled.");
      }

      const plan = await options.pool.query<{
        plan_version_id: string;
        billing_period: "month" | "year";
        capabilities: readonly string[];
      }>(
        `select plan_version_id, billing_period, capabilities
           from active_commercial_plan_catalog
          where code = $1`,
        [planCode],
      );
      const selected = plan.rows[0];
      if (!selected) {
        throw new CommercialRequestError(404, "The selected Premium plan was not found.");
      }

      const startsAt = now();
      const connection = await options.pool.connect();
      try {
        await connection.query("begin");
        await connection.query(
          `update entitlements
              set status = 'cancelled',
                  cancelled_at = coalesce(cancelled_at, $2),
                  updated_at = $2
            where user_id = $1
              and status in ('active', 'grace')`,
          [userId, startsAt],
        );

        const inserted = await connection.query<{
          id: string;
          status: string;
          starts_at: Date;
          ends_at: Date;
          grace_ends_at: Date | null;
        }>(
          `insert into entitlements (
             user_id,
             plan_version_id,
             source_order_id,
             status,
             starts_at,
             ends_at,
             created_at,
             updated_at
           )
           values (
             $1,
             $2,
             null,
             'active',
             $3::timestamptz,
             case
               when $4::text = 'month'
                 then $3::timestamptz + interval '1 month'
               else $3::timestamptz + interval '1 year'
             end,
             $3::timestamptz,
             $3::timestamptz
           )
           returning id, status, starts_at, ends_at, grace_ends_at`,
          [userId, selected.plan_version_id, startsAt, selected.billing_period],
        );
        const row = inserted.rows[0];
        if (!row) throw new Error("The premium entitlement could not be created.");

        await connection.query(
          `insert into entitlement_events (
             entitlement_id,
             action,
             actor_type,
             reason,
             previous_status,
             next_status
           )
           values ($1, 'activate', 'system', $2, null, 'active')`,
          [row.id, `Staging premium bypass (${planCode}) — JazzCash payment temporarily skipped`],
        );
        await connection.query(
          `update users
              set premium_attribution = $2::jsonb, updated_at = now()
            where id = $1`,
          [userId, attributionJson],
        );
        await connection.query(
          `insert into commercial_events (
             user_id,
             event_name,
             plan_code,
             entitlement_id,
             properties
           )
           values (
             $1,
             'premium_activated',
             $2,
             $3,
             jsonb_build_object(
               'provider', 'bypass',
               'checkoutMode', 'premium_bypass',
               'attribution', $4::jsonb
             )
           )`,
          [userId, planCode, row.id, attributionJson],
        );
        await connection.query("commit");

        return {
          entitlement: {
            id: row.id,
            planCode,
            status: "active",
            startsAt: row.starts_at.toISOString(),
            endsAt: row.ends_at.toISOString(),
            graceEndsAt: row.grace_ends_at ? row.grace_ends_at.toISOString() : null,
            capabilities: selected.capabilities,
          },
        };
      } catch (error) {
        await connection.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }
    },

    unsubscribePremium: async (userId) => {
      const proof = paymentClient
        ? await cancelAtProvider(options.config, paymentClient, userId)
        : null;
      const cancelledAt = now();
      const connection = await options.pool.connect();
      let result:
        | { entitlement: null; cancelled: boolean }
        | {
            cancelled: true;
            entitlement: {
              id: string;
              planCode: "premium-monthly" | "premium-yearly";
              status: "cancelled";
              startsAt: string;
              endsAt: string;
              graceEndsAt: null;
              capabilities: readonly string[];
            };
          };
      try {
        await connection.query("begin");
        const remoteCancelled = await recordCancellation(connection, userId, proof);
        // Cancel every active/grace entitlement. Leaving any one active keeps Premium
        // visible on User Profile after Unsubscribe.
        const locked = await connection.query<{
          id: string;
          status: "active" | "grace";
          plan_code: "premium-monthly" | "premium-yearly";
          starts_at: Date;
          ends_at: Date;
          capabilities: readonly string[];
        }>(
          `select e.id,
                  e.status,
                  p.code as plan_code,
                  e.starts_at,
                  e.ends_at,
                  coalesce(
                    (
                      select array_agg(value order by ordinality)
                        from jsonb_array_elements_text(v.capabilities) with ordinality
                    ),
                    '{}'::text[]
                  ) as capabilities
             from entitlements e
             join commercial_plan_versions v on v.id = e.plan_version_id
             join commercial_plans p on p.id = v.plan_id
            where e.user_id = $1
              and e.status in ('active', 'grace')
            order by e.updated_at desc
            for update of e`,
          [userId],
        );
        if (locked.rows.length === 0) {
          if (!remoteCancelled) {
            await connection.query("commit");
            result = { entitlement: null, cancelled: false };
          } else {
            await connection.query(
              `update jazzcash_wallet_links
                  set status = 'revoked', revoked_at = coalesce(revoked_at, $2), updated_at = $2
                where user_id = $1 and status = 'active'`,
              [userId, cancelledAt],
            );
            await connection.query("commit");
            result = { entitlement: null, cancelled: remoteCancelled };
          }
        } else {
          for (const row of locked.rows) {
            await connection.query(
              `update entitlements
                  set status = 'cancelled',
                      cancelled_at = coalesce(cancelled_at, $2),
                      grace_ends_at = null,
                      ends_at = case
                        when least(ends_at, $2) > starts_at then least(ends_at, $2)
                        else starts_at + interval '1 second'
                      end,
                      updated_at = $2
                where id = $1`,
              [row.id, cancelledAt],
            );
            await connection.query(
              `insert into entitlement_events (
                 entitlement_id,
                 action,
                 actor_type,
                 reason,
                 previous_status,
                 next_status
               )
               values ($1, 'cancel', 'system', $2, $3, 'cancelled')`,
              [row.id, "Learner unsubscribed from Premium; access locked immediately.", row.status],
            );
            await connection.query(
              `insert into commercial_events (
                 user_id,
                 event_name,
                 plan_code,
                 entitlement_id,
                 properties
               )
               values ($1, 'entitlement_cancelled', $2, $3, '{"immediateLock":true,"source":"learner_unsubscribe"}'::jsonb)`,
              [userId, row.plan_code, row.id],
            );
          }

          await connection.query(
            `update jazzcash_wallet_links
                set status = 'revoked', revoked_at = coalesce(revoked_at, $2), updated_at = $2
              where user_id = $1 and status = 'active'`,
            [userId, cancelledAt],
          );

          await connection.query("commit");

          const primary = locked.rows[0];
          if (!primary) {
            result = { entitlement: null, cancelled: false };
          } else {
            result = {
              cancelled: true,
              entitlement: {
                id: primary.id,
                planCode: primary.plan_code,
                status: "cancelled",
                startsAt: primary.starts_at.toISOString(),
                endsAt: cancelledAt.toISOString(),
                graceEndsAt: null,
                capabilities: primary.capabilities,
              },
            };
          }
        }
      } catch (error) {
        await connection.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }
      if (paymentClient) await unlinkWalletAtProvider(paymentClient, userId);
      return result;
    },

    lookupPremiumByMsisdn: async (msisdn, learnerId) => {
      const userId = await resolveUserIdByJazzCashMsisdn(options.pool, msisdn);
      if (!userId || learnerId !== userId) return { subscribed: false, planCode: null };
      const planCode =
        (await activePremiumPlanCode(options.pool, userId)) ??
        (paymentClient ? await remotePremiumPlan(options.config, paymentClient, userId) : null);
      return { subscribed: planCode !== null, planCode };
    },

    unsubscribePremiumByMsisdn: async (msisdn, learnerId) => {
      const userId = await resolveUserIdByJazzCashMsisdn(options.pool, msisdn);
      if (!userId || learnerId !== userId) return { entitlement: null, cancelled: false };
      return service.unsubscribePremium(userId);
    },

    recordOfferView: async ({ userId, planCode, surface }) => {
      await options.pool.query(
        `insert into commercial_events (user_id, event_name, plan_code, properties)
         values ($1, 'premium_offer_viewed', $2, jsonb_build_object('surface', $3::text))`,
        [userId, planCode ?? null, surface],
      );
    },
  };
  return service;
}

function bodyAsStringRecord(body: unknown): Readonly<Record<string, string>> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new CommercialRequestError(400, "The callback payload is invalid.");
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string" && key.length <= 100 && value.length <= 2_000) {
      result[key] = value;
    }
  }
  return result;
}

export function registerCommercialRoutes(
  app: FastifyInstance,
  options: Readonly<{
    config: ApiConfig;
    authService: AuthService;
    commercialService: CommercialService;
    forwardJazzCashIpn?: (fields: Readonly<Record<string, string>>) => Promise<ForwardedIpn>;
  }>,
): void {
  // The MSISDN identifies a plan. Only an authenticated owner may view or cancel it.
  const unsubscribeByMsisdnLimit = new BoundedRateLimitStore({
    windowMs: 15 * 60_000,
    maxRequests: 20,
    maxEntries: 5_000,
  });

  function enforceUnsubscribeMsisdnRateLimit(request: {
    ip: string;
    headers: Readonly<Record<string, string | string[] | undefined>>;
  }): void {
    const ua = request.headers["user-agent"];
    const agent = typeof ua === "string" ? ua.slice(0, 120) : "";
    const decision = unsubscribeByMsisdnLimit.consume(`${request.ip}|${agent}|unsubscribe-msisdn`);
    if (!decision.allowed) {
      throw new CommercialRequestError(
        429,
        "Too many unsubscribe attempts. Please wait a few minutes and try again.",
      );
    }
  }

  app.get("/v1/commercial/plans", async () => ({
    plans: await options.commercialService.listPlans(),
  }));

  app.get("/v1/commercial/account", async (request) => {
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    return options.commercialService.getAccount(learner.id);
  });

  app.post("/v1/commercial/orders", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const body = CreateOrderSchema.parse(request.body);
    return reply.status(201).send(
      await options.commercialService.createOrder({
        userId: learner.id,
        planCode: body.planCode,
        idempotencyKey: body.idempotencyKey,
        ...(body.msisdn ? { msisdn: body.msisdn } : {}),
      }),
    );
  });

  app.post("/v1/commercial/premium-bypass/activate", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const body = BypassActivateSchema.parse(request.body);
    request.log.warn(
      { userId: learner.id, planCode: body.planCode, checkoutMode: "premium_bypass" },
      "Staging premium checkout bypass activated",
    );
    return reply.status(201).send(
      await options.commercialService.activatePremiumBypass({
        userId: learner.id,
        planCode: body.planCode,
        attribution: sanitizePremiumAttribution(body.attribution),
      }),
    );
  });

  app.post("/v1/commercial/premium/unsubscribe", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const result = await options.commercialService.unsubscribePremium(learner.id);
    if (!result.cancelled) {
      return reply.status(409).send({
        error: "not_subscribed",
        message: "No active Premium subscription was found to unsubscribe.",
      });
    }
    return result;
  });

  app.post("/v1/commercial/premium/unsubscribe/lookup", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    enforceUnsubscribeMsisdnRateLimit(request);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const body = MsisdnLookupSchema.parse(request.body);
    const result = await options.commercialService.lookupPremiumByMsisdn(body.msisdn, learner.id);
    if (!result.subscribed) {
      return reply.status(404).send({
        error: "not_subscribed",
        subscribed: false,
        planCode: null,
        message: "You don't have any active subscription.",
      });
    }
    return {
      subscribed: true,
      planCode: result.planCode,
      message: "An active Premium subscription was found for this JazzCash number.",
    };
  });

  app.post("/v1/commercial/premium/unsubscribe/confirm", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    enforceUnsubscribeMsisdnRateLimit(request);
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const body = MsisdnUnsubscribeConfirmSchema.parse(request.body);
    const result = await options.commercialService.unsubscribePremiumByMsisdn(
      body.msisdn,
      learner.id,
    );
    if (!result.cancelled) {
      return reply.status(409).send({
        error: "not_subscribed",
        cancelled: false,
        message: "You don't have any active subscription.",
      });
    }
    return result;
  });

  app.get("/v1/commercial/orders/:orderId", async (request) => {
    const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
    const { orderId } = OrderParamsSchema.parse(request.params);
    return {
      order: await options.commercialService.getOrder(learner.id, orderId),
    };
  });

  app.post("/v1/commercial/events/offer", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    const body = OfferEventSchema.parse(request.body);
    let userId: string | null = null;
    try {
      const learner = await requireAuthenticatedLearner(
        request,
        options.config,
        options.authService,
      );
      userId = learner.id;
    } catch {
      userId = null;
    }
    await options.commercialService.recordOfferView({
      userId,
      planCode: body.planCode,
      surface: body.surface,
    });
    return reply.status(204).send();
  });

  app.post("/v1/commercial/jazzcash/callback", async (request) => ({
    order: await options.commercialService.handleJazzCashCallback(bodyAsStringRecord(request.body)),
  }));

  /**
   * JazzCash Instant Payment Notification (IPN).
   * Server-to-server from JazzCash — no browser Origin requirement.
   * Verifies SecureHash, updates order/entitlement idempotently, ACKs with HTTP 200.
   */
  app.post("/v1/commercial/jazzcash/ipn", async (request, reply) => {
    const fields = bodyAsStringRecord(request.body);
    const decision = await acknowledgeJazzCashIpn({
      fields,
      ...(options.forwardJazzCashIpn ? { forward: options.forwardJazzCashIpn } : {}),
      settleLocal: (payload) => options.commercialService.handleJazzCashCallback(payload),
    });
    return reply.status(decision.statusCode).send(decision.body);
  });
}
