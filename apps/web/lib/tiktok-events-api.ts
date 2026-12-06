/**
 * TikTok Events API 2.0 (server-side). Marketing only — never Subs source of truth.
 * Requires TIKTOK_EVENTS_API_ACCESS_TOKEN (server-only). Pixel ID is public.
 *
 * @see https://business-api.tiktok.com/portal/docs/setup-guide-for-web/v1.3
 */

import { createHash } from "node:crypto";

import { SKILLUP_TIKTOK_PIXEL_ID } from "./tiktok-pixel";

const EVENTS_API_URL = "https://business-api.tiktok.com/open_api/v1.3/event/track/";

/** Client-approved web events only (same set as browser Pixel). */
export const TIKTOK_EVENTS_API_ALLOWED = [
  "Pageview",
  "ViewContent",
  "InitiateCheckout",
  "AddPaymentInfo",
  "Subscribe",
] as const;

export type TikTokEventsApiEventName = (typeof TIKTOK_EVENTS_API_ALLOWED)[number];

export type TikTokEventsApiUser = Readonly<{
  ttclid?: string;
  ttp?: string;
  ip?: string;
  userAgent?: string;
  email?: string;
  phoneE164?: string;
  externalId?: string;
  locale?: string;
}>;

export type TikTokEventsApiProperties = Readonly<{
  value?: number;
  currency?: string;
  contentId?: string;
  contentName?: string;
  contentType?: string;
  orderId?: string;
  description?: string;
}>;

export type TikTokEventsApiInput = Readonly<{
  event: TikTokEventsApiEventName | string;
  eventId: string;
  eventTime?: number;
  pageUrl: string;
  pageReferrer?: string;
  user?: TikTokEventsApiUser;
  properties?: TikTokEventsApiProperties;
  /** Events Manager → Test events code (optional). */
  testEventCode?: string;
}>;

export type TikTokEventsApiResult = Readonly<{
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  code?: number;
  message?: string;
}>;

function pixelId(): string {
  const runtime =
    process.env["TIKTOK_PIXEL_ID"]?.trim() ||
    process.env["NEXT_PUBLIC_TIKTOK_PIXEL_ID"]?.trim() ||
    "";
  const value = runtime || SKILLUP_TIKTOK_PIXEL_ID;
  return /^[A-Z0-9]{10,64}$/i.test(value) ? value : SKILLUP_TIKTOK_PIXEL_ID;
}

function accessToken(): string | null {
  const token = process.env["TIKTOK_EVENTS_API_ACCESS_TOKEN"]?.trim() ?? "";
  return token.length >= 16 ? token : null;
}

/** Map browser Pixel names → Events API standard names (dedupe requires match). */
export function normalizeTikTokEventsApiEventName(event: string): TikTokEventsApiEventName | null {
  const trimmed = event.trim();
  if (trimmed === "PageView" || trimmed === "Pageview" || trimmed === "page") {
    return "Pageview";
  }
  if ((TIKTOK_EVENTS_API_ALLOWED as readonly string[]).includes(trimmed)) {
    return trimmed as TikTokEventsApiEventName;
  }
  return null;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** E.164-ish: keep leading +, digits only after. */
export function normalizePhoneE164(phone: string): string | null {
  const trimmed = phone.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/[^\d+]/g, "");
  if (digits.startsWith("+") && digits.length >= 10) return digits;
  // Pakistan local 03xxxxxxxxx → +92…
  if (/^03\d{9}$/.test(digits)) return `+92${digits.slice(1)}`;
  if (/^92\d{10}$/.test(digits)) return `+${digits}`;
  return digits.startsWith("+") ? digits : null;
}

export function buildTikTokEventsApiPayload(
  input: TikTokEventsApiInput,
  options: Readonly<{ pixelId?: string; testEventCode?: string }> = {},
): Readonly<{
  event_source: "web";
  event_source_id: string;
  data: unknown[];
  test_event_code?: string;
}> {
  const eventName = normalizeTikTokEventsApiEventName(input.event);
  if (!eventName) {
    throw new Error(`unsupported_tiktok_event:${input.event}`);
  }

  const userIn = input.user ?? {};
  const user: Record<string, unknown> = {};
  if (userIn.ttclid?.trim()) user["ttclid"] = userIn.ttclid.trim();
  if (userIn.ttp?.trim()) user["ttp"] = userIn.ttp.trim();
  if (userIn.ip?.trim()) user["ip"] = userIn.ip.trim();
  if (userIn.userAgent?.trim()) user["user_agent"] = userIn.userAgent.trim();
  if (userIn.locale?.trim()) user["locale"] = userIn.locale.trim();
  if (userIn.email?.trim()) user["email"] = sha256Hex(normalizeEmail(userIn.email));
  if (userIn.externalId?.trim()) user["external_id"] = sha256Hex(userIn.externalId.trim());
  if (userIn.phoneE164?.trim()) {
    const phone = normalizePhoneE164(userIn.phoneE164);
    if (phone) user["phone"] = sha256Hex(phone);
  }

  const propsIn = input.properties ?? {};
  const properties: Record<string, unknown> = {};
  const contentId = propsIn.contentId?.trim() || "premium";
  const contentName = propsIn.contentName?.trim() || "SkillUp Premium";
  const contentType = propsIn.contentType?.trim() || "product";
  properties["content_type"] = contentType;
  properties["contents"] = [
    {
      content_id: contentId,
      content_type: contentType,
      content_name: contentName,
      ...(typeof propsIn.value === "number" ? { price: propsIn.value } : {}),
    },
  ];
  if (typeof propsIn.value === "number") properties["value"] = propsIn.value;
  if (propsIn.currency?.trim()) properties["currency"] = propsIn.currency.trim().toUpperCase();
  if (propsIn.orderId?.trim()) properties["order_id"] = propsIn.orderId.trim();
  if (propsIn.description?.trim()) properties["description"] = propsIn.description.trim();

  const page: Record<string, unknown> = {
    url: input.pageUrl.trim() || "https://skillupshop.codistan.org/",
  };
  if (input.pageReferrer?.trim()) page["referrer"] = input.pageReferrer.trim();

  const eventTime =
    typeof input.eventTime === "number" && Number.isFinite(input.eventTime)
      ? Math.floor(input.eventTime)
      : Math.floor(Date.now() / 1000);

  const payload: {
    event_source: "web";
    event_source_id: string;
    data: unknown[];
    test_event_code?: string;
  } = {
    event_source: "web",
    event_source_id: options.pixelId ?? pixelId(),
    data: [
      {
        event: eventName,
        event_time: eventTime,
        event_id: input.eventId.trim(),
        user,
        page,
        properties,
      },
    ],
  };

  const testCode =
    options.testEventCode?.trim() ||
    input.testEventCode?.trim() ||
    process.env["TIKTOK_EVENTS_API_TEST_CODE"]?.trim() ||
    "";
  if (testCode) payload.test_event_code = testCode;

  return payload;
}

/**
 * Send one web event to TikTok Events API. Never throws — analytics must not break checkout.
 */
export async function sendTikTokEventsApiEvent(
  input: TikTokEventsApiInput,
): Promise<TikTokEventsApiResult> {
  try {
    const token = accessToken();
    if (!token) {
      return { ok: false, skipped: true, reason: "token_missing" };
    }
    if (!input.eventId?.trim()) {
      return { ok: false, skipped: true, reason: "event_id_missing" };
    }
    if (!normalizeTikTokEventsApiEventName(input.event)) {
      return { ok: false, skipped: true, reason: "event_not_allowed" };
    }

    const body = buildTikTokEventsApiPayload(input);
    const response = await fetch(EVENTS_API_URL, {
      method: "POST",
      headers: {
        "Access-Token": token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const json = (await response.json().catch(() => ({}))) as Readonly<{
      code?: number;
      message?: string;
    }>;
    const code = typeof json.code === "number" ? json.code : response.status;
    // TikTok success code is 0.
    if (response.ok && code === 0) {
      return {
        ok: true,
        code,
        ...(typeof json.message === "string" ? { message: json.message } : {}),
      };
    }
    return {
      ok: false,
      code,
      message: typeof json.message === "string" ? json.message : `http_${response.status}`,
      reason: "tiktok_rejected",
    };
  } catch (error) {
    return {
      ok: false,
      reason: "network_error",
      ...(error instanceof Error ? { message: error.message } : { message: "unknown" }),
    };
  }
}

export function isTikTokEventsApiConfigured(): boolean {
  return accessToken() !== null;
}
