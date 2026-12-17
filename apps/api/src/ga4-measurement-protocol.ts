import type { Pool } from "pg";

import {
  extractPaymentServiceAmountMinor,
  extractPaymentServicePaymentId,
  extractPaymentServicePlanCode,
  loadStoredPremiumAttribution,
} from "./payment-service-campaign-orders.js";
import type { PremiumAttribution } from "./premium-attribution.js";

const MP_COLLECT_URL = "https://www.google-analytics.com/mp/collect";
const DEFAULT_MEASUREMENT_ID = "G-GF9V7B4HSL";

type Ga4ParamValue = string | number | readonly Readonly<Record<string, string | number>>[];

export type Ga4MpEvent = Readonly<{
  name: string;
  params: Readonly<Record<string, Ga4ParamValue>>;
}>;

export type PaymentWebhookAnalyticsEvent = Readonly<{
  eventId: string;
  type: string;
  userId: string;
  data: Readonly<Record<string, unknown>>;
}>;

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Readonly<Record<string, unknown>>;
}

function textField(source: Readonly<Record<string, unknown>>, key: string): string {
  const value = source[key];
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 240) : "";
}

function failureReason(data: Readonly<Record<string, unknown>>): string {
  const specific = [
    "failureReason",
    "failure_reason",
    "failureMessage",
    "failure_message",
    "pp_ResponseMessage",
    "responseMessage",
  ];
  const generic = ["reason", "message"];
  const sources = [data, asRecord(data["payment"])].filter(
    (source): source is Readonly<Record<string, unknown>> => source !== null,
  );
  for (const key of [...specific, ...generic]) {
    for (const source of sources) {
      const value = textField(source, key);
      if (value) return value;
    }
  }
  return "";
}

function pkrValue(amountMinor: number | null): number | undefined {
  if (!amountMinor || amountMinor <= 0) return undefined;
  return Math.round(amountMinor) / 100;
}

/**
 * Map an already-accepted payment-service webhook onto GA4 events.
 * Does not decide success or failure — the webhook type is the source of truth.
 * `purchase` is only an actual deduction (`payment.completed` with a positive amount).
 */
export function ga4EventsForPaymentWebhook(
  event: PaymentWebhookAnalyticsEvent,
): readonly Ga4MpEvent[] {
  const transactionId = extractPaymentServicePaymentId(event.data) ?? event.eventId;
  const value = pkrValue(extractPaymentServiceAmountMinor(event.data));
  const planCode = extractPaymentServicePlanCode(event.data);
  const reason = failureReason(event.data);
  const shared: Record<string, Ga4ParamValue> = {
    transaction_id: transactionId,
    engagement_time_msec: 1,
    ...(planCode ? { plan_code: planCode } : {}),
  };

  switch (event.type) {
    case "payment.completed": {
      if (value === undefined) return [];
      return [
        {
          name: "purchase",
          params: {
            ...shared,
            currency: "PKR",
            value,
            items: [
              {
                item_id: planCode ?? "premium",
                item_name: planCode ?? "SkillUp Premium",
                price: value,
                quantity: 1,
              },
            ],
          },
        },
      ];
    }
    case "payment.failed":
      return [
        {
          name: "payment_failed",
          params: {
            ...shared,
            failure_reason: reason || "payment_failed",
            ...(value !== undefined ? { currency: "PKR", value } : {}),
          },
        },
      ];
    case "subscription.renewed":
      return [
        {
          name: "renewal_success",
          params: {
            ...shared,
            currency: "PKR",
            ...(value !== undefined ? { value } : {}),
          },
        },
      ];
    case "subscription.payment_failed":
      return [
        {
          name: "renewal_failed",
          params: {
            ...shared,
            failure_reason: reason || "renewal_failed",
            ...(value !== undefined ? { currency: "PKR", value } : {}),
          },
        },
      ];
    default:
      return [];
  }
}

function classicSource(utm: string | undefined): string | undefined {
  if (!utm) return undefined;
  const normalized = utm.trim().toUpperCase();
  if (normalized === "T" || normalized === "TIKTOK") return "tiktok";
  if (normalized === "M" || normalized === "META" || normalized === "FACEBOOK") return "meta";
  if (normalized === "D" || normalized === "DIRECT") return "direct";
  return utm.trim();
}

function attributionParams(attribution: PremiumAttribution): Readonly<Record<string, string>> {
  const source = classicSource(attribution.utm) ?? classicSource(attribution.utm_source);
  const params: Record<string, string> = {};
  if (attribution.utm) params["utm_code"] = attribution.utm;
  if (source) params["utm_source"] = source;
  if (attribution.utm_medium) params["utm_medium"] = attribution.utm_medium;
  if (attribution.utm_campaign) params["utm_campaign"] = attribution.utm_campaign;
  if (attribution.package) params["package_id"] = attribution.package;
  if (attribution.parameter) params["banner_parameter"] = attribution.parameter;
  if (attribution.landing) params["landing"] = attribution.landing;
  return params;
}

function measurementConfig(): Readonly<{ measurementId: string; apiSecret: string }> | null {
  const measurementId = process.env["GA4_MEASUREMENT_ID"]?.trim() || DEFAULT_MEASUREMENT_ID;
  const apiSecret = process.env["GA4_API_SECRET"]?.trim() ?? "";
  if (!apiSecret || !/^G-[A-Z0-9]+$/i.test(measurementId)) return null;
  return { measurementId, apiSecret };
}

function clientIdFor(event: PaymentWebhookAnalyticsEvent, attribution: PremiumAttribution): string {
  if (attribution.ga_client_id && /^\d{1,20}\.\d{1,20}$/.test(attribution.ga_client_id)) {
    return attribution.ga_client_id;
  }
  return `skillup.${event.userId}`;
}

/**
 * Send GA4 Measurement Protocol hits for off-session billing webhooks.
 * No-ops unless `GA4_API_SECRET` is set. Never throws — analytics must not fail the webhook.
 */
export async function emitGa4PaymentWebhook(
  pool: Pool,
  event: PaymentWebhookAnalyticsEvent,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const config = measurementConfig();
  if (!config) return;
  const events = ga4EventsForPaymentWebhook(event);
  if (events.length === 0) return;

  let attribution: PremiumAttribution = {};
  try {
    attribution = (await loadStoredPremiumAttribution(pool, event.userId)).attribution;
  } catch (error) {
    console.error("[ga4] attribution lookup failed", error);
  }

  const campaign = attributionParams(attribution);
  const sessionId =
    attribution.ga_session_id && /^\d{1,20}$/.test(attribution.ga_session_id)
      ? attribution.ga_session_id
      : undefined;
  const body = {
    client_id: clientIdFor(event, attribution),
    events: events.map((item) => ({
      name: item.name,
      params: {
        ...item.params,
        ...campaign,
        ...(sessionId ? { session_id: sessionId } : {}),
      },
    })),
  };

  const url = new URL(MP_COLLECT_URL);
  url.searchParams.set("measurement_id", config.measurementId);
  url.searchParams.set("api_secret", config.apiSecret);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) {
      console.error(`[ga4] measurement protocol HTTP ${String(response.status)} for ${event.type}`);
    }
  } catch (error) {
    console.error("[ga4] measurement protocol failed", error);
  }
}
