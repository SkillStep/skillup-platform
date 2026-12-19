import { logGa4Event } from "./ga4";
import type { LandingCampaign } from "./landing-campaign";
import { planCodeForLanding, planCodeForPackage } from "./landing-campaign";
import { captureTtclidFromLocation, queueTikTokServerEvent } from "./tiktok-events-client";
import { ensureTikTokPixel, logTikTokEvent } from "./tiktok-pixel";
import { readStoredAttribution } from "./utm-attribution";

export const LP_CONTEXT_STORAGE_KEY = "lp_context";
export const LP_SENT_TOKENS_STORAGE_KEY = "lp_sent_tokens";
/** Once-per-tab guard so global + page LandingAnalyticsBoot do not double-fire TikTok/GA4. */
export const LP_VIEW_SENT_STORAGE_KEY = "lp_view_sent";
/** Dedupe wallet-link / unsubscribe beacons separately from payment conversion tokens. */
export const LP_ANALYTICS_SENT_STORAGE_KEY = "lp_analytics_sent";

export type TrafficSource = "meta" | "tiktok" | "direct";

export type LandingAnalyticsContext = Readonly<{
  traffic_source: TrafficSource;
  utm_code: string;
  package_id: string;
  banner_parameter: string;
  payment: string;
  landing: string;
  plan_code: "premium-monthly" | "premium-yearly";
  item_id: string;
  item_name: string;
  value: number;
  currency: "PKR";
  conversion_event: "subscribe" | "purchase";
}>;

/** GA4 Traffic Acquisition source (classic names; internal utm_code stays T/D/M). */
export function ga4SourceFromTraffic(traffic: TrafficSource): string {
  if (traffic === "tiktok") return "tiktok";
  if (traffic === "meta") return "meta";
  return "direct";
}

export function ga4MediumFromTraffic(traffic: TrafficSource): string {
  return traffic === "direct" ? "none" : "paid_social";
}

function trafficSourceFromUtm(utm: string): TrafficSource {
  const normalized = utm.trim().toUpperCase();
  if (normalized === "M" || normalized === "META" || normalized === "FACEBOOK") return "meta";
  if (normalized === "T" || normalized === "TIKTOK") return "tiktok";
  return "direct";
}

/** Package → token-time GA4 event + list price (PKR major units). */
export function packageCommerceMapping(
  packageId: string,
  parameter: string,
): Readonly<{ conversion_event: "subscribe" | "purchase"; value: number; item_name: string }> {
  const plan = planCodeForPackage(packageId);
  if (plan === "premium-yearly") {
    const normalizedParameter = parameter.trim().toLowerCase();
    // Only the explicit offer parameter is discounted. `scotty` is the TikTok banner, not 20% off.
    const discounted = normalizedParameter === "20percentoff";
    return {
      conversion_event: "purchase",
      value: discounted ? 3999 : 4999,
      item_name: discounted ? "SkillUp Premium Yearly (20% off)" : "SkillUp Premium Yearly",
    };
  }
  return {
    conversion_event: "subscribe",
    value: 990,
    item_name: "SkillUp Premium Monthly",
  };
}

export function buildLandingAnalyticsContext(
  campaign: LandingCampaign,
  options: Readonly<{ landing: string }>,
): LandingAnalyticsContext {
  const planCode = planCodeForLanding(campaign.package, options.landing);
  const commerce = packageCommerceMapping(
    planCode === "premium-monthly" ? "monthly" : campaign.package,
    campaign.parameter,
  );
  return {
    traffic_source: trafficSourceFromUtm(campaign.utm),
    utm_code: campaign.utm.trim() || "D",
    package_id: campaign.package,
    banner_parameter: campaign.parameter,
    payment: campaign.payment,
    landing: options.landing,
    plan_code: planCode,
    item_id: planCode,
    item_name: commerce.item_name,
    value: commerce.value,
    currency: "PKR",
    conversion_event: commerce.conversion_event,
  };
}

function landingSlugFromPath(pathname: string): string | undefined {
  const path = pathname.split("?")[0] ?? "";
  if (path === "/mainLanding" || path === "/mainLanding2") return path.slice(1);
  const match = /^\/(landing\d+)$/.exec(path);
  return match?.[1];
}

/**
 * Rebuild analytics context after JazzCash return when sessionStorage `lp_context` was
 * dropped (cross-origin host change, new tab, or private-mode quirks). Prefer durable
 * UTM attribution from localStorage. Defaults are neutral (direct/mainLanding) — never
 * invent TikTok landing2 when attribution is missing.
 */
export function rebuildLandingAnalyticsContext(): LandingAnalyticsContext {
  const stored = readStoredAttribution();
  const landing =
    stored.landing?.trim() ||
    landingSlugFromPath(stored.landingPath?.split("?")[0] ?? "") ||
    "mainLanding";
  const campaign: LandingCampaign = {
    utm: stored.utm?.trim() || "D",
    package: stored.package?.trim() || "default",
    parameter: stored.parameter?.trim() || "default",
    payment: stored.payment?.trim() || "jazzcash",
  };
  return buildLandingAnalyticsContext(campaign, { landing });
}

/**
 * Best-effort campaign context for page_view: URL query → lp_context → stored attribution.
 */
export function resolveGa4PageCampaignContext(
  options: Readonly<{ pathname?: string; search?: string }> = {},
): LandingAnalyticsContext | null {
  if (typeof window === "undefined") return null;

  const pathname = options.pathname ?? window.location.pathname;
  const search = options.search ?? window.location.search;
  const params = new URLSearchParams(search.startsWith("?") ? search : search ? `?${search}` : "");
  const landingFromPath = landingSlugFromPath(pathname);

  const utm = params.get("utm")?.trim() || params.get("utm_source")?.trim();
  const packageId = params.get("package")?.trim();
  const parameter = params.get("parameter")?.trim();
  const payment = params.get("payment")?.trim();

  if (landingFromPath && (utm || packageId || parameter)) {
    return buildLandingAnalyticsContext(
      {
        utm: utm || "D",
        package: packageId || "default",
        parameter: parameter || "default",
        payment: payment || "jazzcash",
      },
      { landing: landingFromPath },
    );
  }

  const fromLp = readLandingAnalyticsContext();
  if (fromLp) return fromLp;

  const stored = readStoredAttribution();
  if (!stored.utm && !stored.package && !stored.landing && !stored.landingPath) return null;

  const landing =
    stored.landing?.trim() ||
    landingSlugFromPath(stored.landingPath?.split("?")[0] ?? "") ||
    landingFromPath ||
    "mainLanding";

  return buildLandingAnalyticsContext(
    {
      utm: stored.utm?.trim() || "D",
      package: stored.package?.trim() || "default",
      parameter: stored.parameter?.trim() || "default",
      payment: stored.payment?.trim() || "jazzcash",
    },
    { landing },
  );
}

function readStorageJson<T>(storage: Storage | undefined, key: string): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeStorageJson(storage: Storage | undefined, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / private mode.
  }
}

function browserSessionStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function browserLocalStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function isValidContext(stored: LandingAnalyticsContext | null): stored is LandingAnalyticsContext {
  return Boolean(
    stored && typeof stored === "object" && stored.package_id && stored.conversion_event,
  );
}

export function persistLandingAnalyticsContext(context: LandingAnalyticsContext): void {
  // Dual-write: session for same-tab; localStorage survives JazzCash cross-site return (§3A).
  writeStorageJson(browserSessionStorage(), LP_CONTEXT_STORAGE_KEY, context);
  writeStorageJson(browserLocalStorage(), LP_CONTEXT_STORAGE_KEY, context);
}

export function readLandingAnalyticsContext(): LandingAnalyticsContext | null {
  const fromSession = readStorageJson<LandingAnalyticsContext>(
    browserSessionStorage(),
    LP_CONTEXT_STORAGE_KEY,
  );
  if (isValidContext(fromSession)) return fromSession;

  const fromLocal = readStorageJson<LandingAnalyticsContext>(
    browserLocalStorage(),
    LP_CONTEXT_STORAGE_KEY,
  );
  if (isValidContext(fromLocal)) {
    // Rehydrate session so subsequent reads in this tab stay fast.
    writeStorageJson(browserSessionStorage(), LP_CONTEXT_STORAGE_KEY, fromLocal);
    return fromLocal;
  }
  return null;
}

function eventParams(
  context: LandingAnalyticsContext,
  extra: Readonly<Record<string, string | number | boolean | undefined>> = {},
): Record<string, string | number | boolean | undefined> {
  const source = ga4SourceFromTraffic(context.traffic_source);
  const medium = ga4MediumFromTraffic(context.traffic_source);
  return {
    // SkillUp custom dimensions (register in GA4 Admin → Custom definitions)
    traffic_source: context.traffic_source,
    utm_code: context.utm_code,
    package_id: context.package_id,
    banner_parameter: context.banner_parameter,
    landing: context.landing,
    campaign_landing: context.landing,
    campaign_package: context.package_id,
    campaign_parameter: context.banner_parameter,
    plan_code: context.plan_code,
    // Classic acquisition (Traffic Acquisition: TikTok vs direct/default)
    utm_source: source,
    utm_medium: medium,
    utm_campaign: context.banner_parameter,
    utm_content: context.landing,
    campaign_source: source,
    campaign_medium: medium,
    campaign_name: context.banner_parameter,
    campaign_content: context.landing,
    currency: context.currency,
    value: context.value,
    item_id: context.item_id,
    item_name: context.item_name,
    ...extra,
  };
}

function pushGtmDataLayer(
  eventName: string,
  params: Readonly<Record<string, string | number | boolean | undefined>>,
): void {
  if (typeof window === "undefined") return;
  try {
    window.dataLayer = window.dataLayer ?? [];
    const row: Record<string, string | number | boolean> = { event: eventName };
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      row[key] = value;
    }
    window.dataLayer.push(row);
  } catch {
    // Ignore analytics failures.
  }
}

function dualSendTikTok(
  eventName: string,
  params: Readonly<Record<string, string | number | boolean | undefined>>,
  options: Readonly<{ eventId?: string; orderId?: string }> = {},
): void {
  // Capture ttclid early so Events API matching works after JazzCash return.
  captureTtclidFromLocation();
  const value = typeof params["value"] === "number" ? params["value"] : undefined;
  const currency = typeof params["currency"] === "string" ? params["currency"] : "";
  const contentId =
    typeof params["item_id"] === "string"
      ? params["item_id"]
      : typeof params["package_id"] === "string"
        ? params["package_id"]
        : "";
  const contentName = typeof params["item_name"] === "string" ? params["item_name"] : "";
  const eventId = queueTikTokServerEvent({
    event: eventName === "PageView" ? "Pageview" : eventName,
    ...(options.eventId ? { eventId: options.eventId } : {}),
    ...(typeof value === "number" ? { value } : {}),
    ...(currency ? { currency } : {}),
    ...(contentId ? { contentId } : {}),
    ...(contentName ? { contentName } : {}),
    ...(options.orderId ? { orderId: options.orderId } : {}),
  });
  logTikTokEvent(eventName, params, { eventId });
}

function landingViewSentKey(context: LandingAnalyticsContext): string {
  const path =
    typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : `/${context.landing}`;
  return `${context.landing}|${path}`;
}

function hasSentLandingView(key: string): boolean {
  const session = browserSessionStorage();
  const sent = readStorageJson<string[]>(session, LP_VIEW_SENT_STORAGE_KEY) ?? [];
  return sent.includes(key);
}

function markSentLandingView(key: string): void {
  const session = browserSessionStorage();
  const sent = readStorageJson<string[]>(session, LP_VIEW_SENT_STORAGE_KEY) ?? [];
  if (sent.includes(key)) return;
  writeStorageJson(session, LP_VIEW_SENT_STORAGE_KEY, [...sent, key].slice(-40));
}

/**
 * Landing open beacons (GA4 + GTM + TikTok). Idempotent per landing+URL in this tab
 * so root layout auto-boot and page-level LandingAnalyticsBoot cannot duplicate Pixel.
 * @returns false when skipped as a duplicate
 */
export function trackLandingView(context: LandingAnalyticsContext): boolean {
  persistLandingAnalyticsContext(context);
  const dedupeKey = landingViewSentKey(context);
  if (hasSentLandingView(dedupeKey)) return false;

  const params = eventParams(context);
  // Keep landing_view for existing GA4 explorations. landing_page_view is the required name.
  logGa4Event("landing_view", params);
  logGa4Event("landing_page_view", params);
  logGa4Event("view_item", params);
  pushGtmDataLayer("skillup_landing_view", params);
  pushGtmDataLayer("landing_page_view", params);
  // TikTok (client-approved): PageView + ViewContent on landing open (Pixel + Events API).
  dualSendTikTok("PageView", params);
  dualSendTikTok("ViewContent", params);
  markSentLandingView(dedupeKey);
  return true;
}

/** User is being handed to the JazzCash hosted paywall. Not a conversion. */
export function trackJazzCashRedirect(context: LandingAnalyticsContext): void {
  persistLandingAnalyticsContext(context);
  // Redirect is not a deduction. Omit value so it cannot be summed as revenue.
  const params = eventParams(context, { value: undefined });
  logGa4Event("jazzcash_redirect", params);
  pushGtmDataLayer("jazzcash_redirect", params);
}

export function trackAddToCart(context: LandingAnalyticsContext): void {
  persistLandingAnalyticsContext(context);
  const params = eventParams(context, { user_state: "new" });
  logGa4Event("add_to_cart", params);
  logGa4Event("begin_checkout", eventParams(context));
  pushGtmDataLayer("skillup_begin_checkout", params);
  // TikTok (client-approved): Subscribe button → InitiateCheckout; JazzCash MSISDN → AddPaymentInfo.
  // Do not fire AddToCart on TikTok. Dual-send Pixel + Events API with shared event_id.
  dualSendTikTok("InitiateCheckout", params);
  dualSendTikTok("AddPaymentInfo", eventParams(context));
}

function hasSentAnalyticsId(id: string): boolean {
  const session = browserSessionStorage();
  const local = browserLocalStorage();
  const fromSession = readStorageJson<string[]>(session, LP_ANALYTICS_SENT_STORAGE_KEY) ?? [];
  const fromLocal = readStorageJson<string[]>(local, LP_ANALYTICS_SENT_STORAGE_KEY) ?? [];
  return fromSession.includes(id) || fromLocal.includes(id);
}

function markSentAnalyticsId(id: string): void {
  const merge = (storage: Storage | undefined): void => {
    const sent = readStorageJson<string[]>(storage, LP_ANALYTICS_SENT_STORAGE_KEY) ?? [];
    if (sent.includes(id)) return;
    writeStorageJson(storage, LP_ANALYTICS_SENT_STORAGE_KEY, [...sent, id].slice(-50));
  };
  merge(browserSessionStorage());
  merge(browserLocalStorage());
}

/**
 * Wallet linking is Rs. 0 and is not a payment deduction.
 * Success and failure are deduped separately from purchase/subscribe tokens.
 */
export function trackWalletLinkResult(
  options: Readonly<{
    outcome: "success" | "failed";
    transactionId?: string;
    failureReason?: string;
    context?: LandingAnalyticsContext | null;
  }>,
): void {
  const transactionId = options.transactionId?.trim() || "";
  const dedupeId = `wallet_link_${options.outcome}:${transactionId || options.failureReason || "return"}`;
  if (hasSentAnalyticsId(dedupeId)) return;

  const context =
    options.context ?? readLandingAnalyticsContext() ?? rebuildLandingAnalyticsContext();
  persistLandingAnalyticsContext(context);
  const eventName = options.outcome === "success" ? "wallet_link_success" : "wallet_link_failed";
  const params = eventParams(context, {
    value: 0,
    payment_status: options.outcome === "success" ? "linked" : "failed",
    ...(transactionId ? { transaction_id: transactionId } : {}),
    ...(options.outcome === "failed"
      ? { failure_reason: options.failureReason?.trim() || "wallet_link_failed" }
      : {}),
  });
  logGa4Event(eventName, params);
  pushGtmDataLayer(eventName, params);
  markSentAnalyticsId(dedupeId);
}

/** Successful Premium unsubscription. Once per browser profile. */
export function trackUnsubscribe(context?: LandingAnalyticsContext | null): void {
  if (hasSentAnalyticsId("unsubscribe")) return;
  const resolved = context ?? readLandingAnalyticsContext() ?? rebuildLandingAnalyticsContext();
  persistLandingAnalyticsContext(resolved);
  const params = eventParams(resolved, { value: undefined });
  logGa4Event("unsubscribe", params);
  pushGtmDataLayer("unsubscribe", params);
  markSentAnalyticsId("unsubscribe");
}

function hasSentToken(transactionId: string): boolean {
  const session = browserSessionStorage();
  const local = browserLocalStorage();
  const fromSession = readStorageJson<string[]>(session, LP_SENT_TOKENS_STORAGE_KEY) ?? [];
  const fromLocal = readStorageJson<string[]>(local, LP_SENT_TOKENS_STORAGE_KEY) ?? [];
  return fromSession.includes(transactionId) || fromLocal.includes(transactionId);
}

function markSentToken(transactionId: string): void {
  const merge = (storage: Storage | undefined): void => {
    const sent = readStorageJson<string[]>(storage, LP_SENT_TOKENS_STORAGE_KEY) ?? [];
    if (sent.includes(transactionId)) return;
    writeStorageJson(storage, LP_SENT_TOKENS_STORAGE_KEY, [...sent, transactionId].slice(-50));
  };
  merge(browserSessionStorage());
  merge(browserLocalStorage());
}

/**
 * Token-time conversion after JazzCash success.
 * Fires subscribe (monthly) or purchase (yearly) once per transaction_id.
 * Rebuilds context when sessionStorage was cleared by the JazzCash cross-site return (§3A).
 */
export function trackPaymentConversion(
  options: Readonly<{
    paymentStatus: string;
    transactionId: string;
    context?: LandingAnalyticsContext | null;
    /** When true, caller already verified the signed `cv` receipt (or cookie). */
    receiptVerified?: boolean;
  }>,
): void {
  const context =
    options.context ?? readLandingAnalyticsContext() ?? rebuildLandingAnalyticsContext();
  persistLandingAnalyticsContext(context);

  logGa4Event(
    "payment_result",
    eventParams(context, {
      payment_status: options.paymentStatus,
      transaction_id: options.transactionId,
    }),
  );

  if (options.paymentStatus !== "succeeded") return;
  if (!options.transactionId || hasSentToken(options.transactionId)) return;

  const conversionParams = eventParams(context, {
    transaction_id: options.transactionId,
    user_state: "new",
    receipt_verified: options.receiptVerified === true,
  });
  // Warm Pixel on payment-return pages (homepage) before Subscribe — landing may not
  // have loaded ttq in this document after JazzCash cross-site redirect (§3A).
  ensureTikTokPixel();
  // Mark after attempting beacons so a no-op Pixel load can still retry on refresh.
  logGa4Event(context.conversion_event, conversionParams);
  // Mirror as purchase when yearly; monthly stays subscribe. Always notify GTM once.
  if (context.conversion_event === "purchase") {
    pushGtmDataLayer("skillup_purchase", conversionParams);
  } else {
    pushGtmDataLayer("skillup_subscribe", conversionParams);
  }
  // TikTok (client-approved): Subscribe only on successful subscription.
  // Shared event_id = order id for Pixel + Events API dedupe. No CompletePayment.
  dualSendTikTok("Subscribe", conversionParams, {
    eventId: options.transactionId,
    orderId: options.transactionId,
  });
  markSentToken(options.transactionId);
}
