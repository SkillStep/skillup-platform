/**
 * GA4 via gtag (Measurement ID from the Firebase/GA4 property).
 * Marketing only — never the source of truth for Premium Subs reports.
 */

type GtagFunction = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFunction;
  }
}

const SCRIPT_ID = "skillup-ga4-gtag";
const META_NAME = "skillup-ga-measurement-id";

function runtimeMeasurementId(): string {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") {
    return "";
  }
  return document.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute("content")?.trim() ?? "";
}

function measurementId(): string | null {
  const runtime = runtimeMeasurementId();
  const buildTime = process.env["NEXT_PUBLIC_GA_MEASUREMENT_ID"]?.trim() ?? "";
  const value = runtime || buildTime;
  return /^G-[A-Z0-9]+$/i.test(value) ? value : null;
}

export function isGa4Configured(): boolean {
  return measurementId() !== null;
}

/** GA4 client/session ids from the gtag cookies, for server Measurement Protocol matching. */
export function readGa4BrowserIds(): Readonly<{
  ga_client_id?: string;
  ga_session_id?: string;
}> {
  if (typeof document === "undefined" || typeof document.cookie !== "string") return {};
  const cookie = document.cookie;
  const client = /(?:^|;\s*)_ga=GA\d+\.\d+\.(\d{1,20}\.\d{1,20})(?:;|$)/.exec(cookie);
  const measurement = (measurementId() ?? "G-GF9V7B4HSL").replace(/^G-/i, "");
  const session = new RegExp(
    `(?:^|;\\s*)_ga_${measurement}=GS\\d+\\.\\d+\\.(\\d{1,20})(?:\\.|;)`,
  ).exec(cookie);
  return {
    ...(client?.[1] ? { ga_client_id: client[1] } : {}),
    ...(session?.[1] ? { ga_session_id: session[1] } : {}),
  };
}

function gtagScriptAlreadyPresent(id: string): boolean {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") {
    return false;
  }
  if (document.getElementById(SCRIPT_ID)) return true;
  // GTM Google tag also injects gtag/js for the same Measurement ID — reuse it.
  const encoded = encodeURIComponent(id);
  return Boolean(
    document.querySelector(
      `script[src*="googletagmanager.com/gtag/js"][src*="${encoded}"], script[src*="googletagmanager.com/gtag/js"][src*="${id}"]`,
    ),
  );
}

function ensureGtag(): GtagFunction | null {
  if (typeof window === "undefined") return null;
  const id = measurementId();
  if (!id) return null;

  window.dataLayer = window.dataLayer ?? [];
  if (typeof window.gtag !== "function") {
    // Must match Google's stub: push the Arguments object, not a rest Array.
    // Array pushes are ignored by gtag.js and never send /g/collect hits.
    window.gtag = function gtag(this: void) {
      // eslint-disable-next-line prefer-rest-params -- GA requires Arguments, not [...args]
      window.dataLayer?.push(arguments);
    };
  }

  if (!gtagScriptAlreadyPresent(id)) {
    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(script);
    window.gtag("js", new Date());
  }

  // Always disable automatic page_view (including when reusing GTM's gtag/js).
  // Ga4Boot sends explicit page_view with the correct page_path for /en, /mainLanding,
  // /landing2–/landing7, etc. Relying on GTM alone omitted campaign landings from the
  // GA4 Landing Page report when the container path/config did not match.
  window.gtag("config", id, { send_page_view: false });

  return window.gtag;
}

/** Load gtag/js + config as soon as the client boots (all pages). Never throws. */
export function bootGa4(): boolean {
  try {
    return ensureGtag() !== null;
  } catch {
    return false;
  }
}

/** Explicit page_view for Realtime / Tag Assistant. Never throws. */
export function trackGa4PageView(
  options: Readonly<{
    pagePath?: string;
    pageTitle?: string;
    pageLocation?: string;
    /** Campaign / acquisition params (landing, utm_source=tiktok, package, …). */
    params?: Readonly<Record<string, string | number | boolean | undefined>>;
  }> = {},
): void {
  try {
    const gtag = ensureGtag();
    if (!gtag) return;
    // Prefer pathname (stable Landing Page rows). Callers may pass query if needed.
    const pagePath = options.pagePath ?? window.location.pathname;
    const pageLocation = options.pageLocation ?? window.location.href;
    const pageTitle = options.pageTitle ?? document.title;
    const cleaned: Record<string, string | number | boolean> = {
      page_path: pagePath,
      page_location: pageLocation,
      page_title: pageTitle,
    };
    for (const [key, value] of Object.entries(options.params ?? {})) {
      if (value === undefined) continue;
      cleaned[key] = value;
    }
    gtag("event", "page_view", cleaned);
  } catch {
    // Ignore analytics failures.
  }
}

/** Fire a GA4 event. Never throws — analytics must not break checkout. */
export function logGa4Event(
  eventName: string,
  params: Readonly<Record<string, string | number | boolean | undefined>> = {},
): void {
  try {
    const gtag = ensureGtag();
    if (!gtag) return;
    const cleaned: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue;
      cleaned[key] = value;
    }
    gtag("event", eventName, cleaned);
  } catch {
    // Ignore analytics failures.
  }
}
