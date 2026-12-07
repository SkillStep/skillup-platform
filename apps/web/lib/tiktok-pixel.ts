/**
 * TikTok Pixel (browser). Marketing only — never the source of truth for Premium Subs.
 * Pixel ID is public client-side config, same pattern as GA4 Measurement ID.
 *
 * Stub matches TikTok’s official base code: `ttq` is an Array whose entries the remote
 * SDK drains on load. A function/`q`-property stub leaves Subscribe stuck and never
 * sends `pixel/act` after JazzCash return.
 */

type TtqApi = {
  page: () => void;
  track: (
    event: string,
    params?: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => void;
  load: (pixelId: string, options?: Record<string, unknown>) => void;
  ready?: (callback: () => void) => void;
};

type TtqQueue = TtqApi &
  Array<unknown[]> & {
    methods: string[];
    setAndDefer: (target: object, method: string) => void;
    instance?: (pixelId: string) => unknown;
    _i: Record<string, unknown[] & { _u?: string }>;
    _t: Record<string, number>;
    _o: Record<string, unknown>;
    _loaded?: boolean;
  };

declare global {
  interface Window {
    TiktokAnalyticsObject?: string;
    ttq?: TtqQueue;
  }
}

const SCRIPT_ID = "skillup-tiktok-pixel";
const META_NAME = "skillup-tiktok-pixel-id";
const META_DEBUG = "skillup-tiktok-pixel-debug";
const META_TEST_EVENT = "skillup-tiktok-test-event-code";
/** Client-provided SkillUp TikTok Pixel for /landing2 (utm=T) campaigns. */
export const SKILLUP_TIKTOK_PIXEL_ID = "DBU5QHBC77UCDH70PUAG";

function metaContent(name: string): string {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") {
    return "";
  }
  return document.querySelector(`meta[name="${name}"]`)?.getAttribute("content")?.trim() ?? "";
}

function queryParam(name: string): string {
  if (typeof window === "undefined") return "";
  try {
    return new URL(window.location.href).searchParams.get(name)?.trim() ?? "";
  } catch {
    return "";
  }
}

function runtimePixelId(): string {
  return metaContent(META_NAME);
}

/** Events Manager Test Events code (TEST…) — browser Pixel + Test Events panel. */
export function tiktokTestEventCode(): string | null {
  const fromQuery = queryParam("tt_test_event_code") || queryParam("test_event_code");
  const fromMeta = metaContent(META_TEST_EVENT);
  const fromEnv = process.env["NEXT_PUBLIC_TIKTOK_TEST_EVENT_CODE"]?.trim() ?? "";
  const value = fromQuery || fromMeta || fromEnv;
  return /^TEST[A-Z0-9]{2,64}$/i.test(value) ? value.toUpperCase() : null;
}

/** Pixel Helper / Events Manager debug — URL `tt_debug=1` or runtime meta/env. */
export function isTikTokPixelDebugEnabled(): boolean {
  const fromQuery = queryParam("tt_debug").toLowerCase();
  if (fromQuery === "1" || fromQuery === "true" || fromQuery === "yes") return true;
  const fromMeta = metaContent(META_DEBUG).toLowerCase();
  if (fromMeta === "1" || fromMeta === "true") return true;
  const fromEnv = process.env["NEXT_PUBLIC_TIKTOK_PIXEL_DEBUG"]?.trim().toLowerCase() ?? "";
  return fromEnv === "1" || fromEnv === "true";
}

function pixelId(): string | null {
  const runtime = runtimePixelId();
  const buildTime = process.env["NEXT_PUBLIC_TIKTOK_PIXEL_ID"]?.trim() ?? "";
  const value = runtime || buildTime || SKILLUP_TIKTOK_PIXEL_ID;
  return /^[A-Z0-9]{10,64}$/i.test(value) ? value : null;
}

export function isTikTokPixelConfigured(): boolean {
  return pixelId() !== null;
}

/**
 * Official-style stub: Array + setAndDefer. Remote events.js drains array entries.
 * @see https://ads.tiktok.com/help/ (Events / Pixel base code)
 */
function createTtq(): TtqQueue {
  const ttq = [] as unknown as TtqQueue;

  ttq.methods = [
    "page",
    "track",
    "identify",
    "instances",
    "debug",
    "on",
    "off",
    "once",
    "ready",
    "alias",
    "group",
    "enableCookie",
    "disableCookie",
    "holdConsent",
    "revokeConsent",
    "grantConsent",
  ];
  ttq.setAndDefer = (target, method) => {
    Object.assign(target, {
      [method]: (...args: unknown[]) => {
        (target as TtqQueue).push([method, ...args]);
      },
    });
  };
  for (const method of ttq.methods) {
    ttq.setAndDefer(ttq, method);
  }

  ttq.instance = (pixelIdValue: string) => {
    let bucket = ttq._i[pixelIdValue];
    if (!bucket) {
      bucket = [] as unknown as unknown[] & { _u?: string };
      ttq._i[pixelIdValue] = bucket;
    }
    for (const method of ttq.methods) {
      ttq.setAndDefer(bucket, method);
    }
    return bucket;
  };

  ttq._i = {};
  ttq._t = {};
  ttq._o = {};
  ttq.load = (id, options = {}) => {
    const src = "https://analytics.tiktok.com/i18n/pixel/events.js";
    ttq._i[id] = ttq._i[id] || ([] as unknown as unknown[] & { _u?: string });
    ttq._i[id]._u = src;
    ttq._t[id] = Date.now();
    ttq._o[id] = options;
    if (document.getElementById(SCRIPT_ID)) return;
    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.type = "text/javascript";
    script.async = true;
    script.src = `${src}?sdkid=${encodeURIComponent(id)}&lib=ttq`;
    const first = document.getElementsByTagName("script")[0];
    if (first?.parentNode) {
      first.parentNode.insertBefore(script, first);
    } else {
      document.head.appendChild(script);
    }
  };

  return ttq;
}

function ensureTtq(): TtqApi | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const id = pixelId();
  if (!id) return null;

  window.TiktokAnalyticsObject = "ttq";
  if (!window.ttq) {
    window.ttq = createTtq();
  }
  if (!window.ttq._loaded) {
    const testEventCode = tiktokTestEventCode();
    const loadOptions = testEventCode ? { test_event_code: testEventCode } : {};
    window.ttq.load(id, loadOptions);
    window.ttq._loaded = true;
    if (isTikTokPixelDebugEnabled()) {
      try {
        // Official Pixel stub queues `debug`; Events Manager / Pixel Helper use this.
        (window.ttq as TtqApi & { debug?: (enabled: boolean) => void }).debug?.(true);
      } catch {
        // Ignore analytics failures.
      }
    }
  }
  return window.ttq;
}

function commercePayload(
  params: Readonly<Record<string, string | number | boolean | undefined>>,
): Record<string, unknown> {
  const contents = [
    {
      content_id: String(params["item_id"] ?? params["package_id"] ?? "premium"),
      content_type: "product",
      content_name: String(params["item_name"] ?? "SkillUp Premium"),
    },
  ];
  const payload: Record<string, unknown> = {
    contents,
    content_type: "product",
    currency: params["currency"] ?? "PKR",
  };
  if (typeof params["value"] === "number") payload["value"] = params["value"];
  if (typeof params["traffic_source"] === "string")
    payload["traffic_source"] = params["traffic_source"];
  if (typeof params["utm_code"] === "string") payload["utm_code"] = params["utm_code"];
  if (typeof params["banner_parameter"] === "string") {
    payload["banner_parameter"] = params["banner_parameter"];
  }
  if (typeof params["landing"] === "string") payload["landing"] = params["landing"];
  if (params["activation"] === true) payload["activation"] = true;
  return payload;
}

function dispatchTtqEvent(
  ttq: TtqApi,
  eventName: string,
  params: Readonly<Record<string, string | number | boolean | undefined>>,
  options: Readonly<{ eventId?: string }>,
): void {
  if (eventName === "PageView") {
    ttq.page();
    return;
  }
  const trackOptions = options.eventId ? { event_id: options.eventId } : undefined;
  ttq.track(eventName, commercePayload(params), trackOptions);
}

/** Ensure the TikTok base code is injected (safe no-op when Pixel ID missing). */
export function ensureTikTokPixel(): boolean {
  try {
    return ensureTtq() !== null;
  } catch {
    return false;
  }
}

/**
 * Fire a TikTok Pixel event. Never throws — analytics must not break checkout.
 * Uses the official Array stub so pre-SDK `track('Subscribe')` is drained by
 * events.js into pixel/act (JazzCash return must not use a function/`q` stub).
 */
export function logTikTokEvent(
  eventName: string,
  params: Readonly<Record<string, string | number | boolean | undefined>> = {},
  options: Readonly<{ eventId?: string }> = {},
): void {
  try {
    const ttq = ensureTtq();
    if (!ttq) return;
    dispatchTtqEvent(ttq, eventName, params, options);
  } catch {
    // Ignore analytics failures.
  }
}

/**
 * Opt-in Events Manager activation for `Subscribe` (debug / Test Events only).
 * Requires `tt_activate_subscribe=1` plus `tt_debug=1` and/or a `TEST…` test event code.
 * Does not replace a real JazzCash success Subscribe for production reporting.
 */
export function activateTikTokSubscribeForEventsManager(
  params: Readonly<Record<string, string | number | boolean | undefined>> = {},
): boolean {
  try {
    const activate = queryParam("tt_activate_subscribe").toLowerCase();
    if (activate !== "1" && activate !== "true" && activate !== "yes") return false;
    if (!isTikTokPixelDebugEnabled() && !tiktokTestEventCode()) return false;
    const eventId = `activate-subscribe-${Date.now()}`;
    logTikTokEvent(
      "Subscribe",
      {
        item_id: params["item_id"] ?? "premium-yearly",
        item_name: params["item_name"] ?? "SkillUp Premium Yearly",
        value: typeof params["value"] === "number" ? params["value"] : 3999,
        currency: params["currency"] ?? "PKR",
        traffic_source: params["traffic_source"] ?? "tiktok",
        landing: params["landing"] ?? "landing2",
        activation: true,
      },
      { eventId },
    );
    return true;
  } catch {
    return false;
  }
}
