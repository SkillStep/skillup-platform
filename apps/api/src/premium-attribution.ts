import { z } from "zod";

const ATTRIBUTION_STRING_KEYS = [
  "utm",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "package",
  "parameter",
  "payment",
  "ref",
  "landing",
  "landingPath",
  /** Jazz HE vs NON-HE tag from landing URL (`he=1` / `he=0`). */
  "he",
  /** TikTok Click ID from ad landing URL (Events API matching). */
  "ttclid",
  /** GA4 browser client id, used only to join Measurement Protocol hits. */
  "ga_client_id",
  /** GA4 session id, used only to join Measurement Protocol hits. */
  "ga_session_id",
] as const;

export type PremiumAttribution = Readonly<
  Partial<Record<(typeof ATTRIBUTION_STRING_KEYS)[number], string>> & {
    omitFromCampaignReport?: boolean;
  }
>;

const OptionalAttributionString = z
  .string()
  .trim()
  .max(120)
  .optional()
  .transform((value) => (value && value.length > 0 ? value : undefined));

/** Client-supplied attribution body (strict allowlist; omit flag is server-only). */
export const PremiumAttributionInputSchema = z
  .object({
    utm: OptionalAttributionString,
    utm_source: OptionalAttributionString,
    utm_medium: OptionalAttributionString,
    utm_campaign: OptionalAttributionString,
    utm_content: OptionalAttributionString,
    package: OptionalAttributionString,
    parameter: OptionalAttributionString,
    payment: OptionalAttributionString,
    ref: OptionalAttributionString,
    landing: OptionalAttributionString,
    landingPath: z
      .string()
      .trim()
      .max(512)
      .optional()
      .transform((value) => (value && value.length > 0 ? value : undefined)),
    he: OptionalAttributionString,
    ttclid: z
      .string()
      .trim()
      .max(256)
      .optional()
      .transform((value) => (value && value.length > 0 ? value : undefined)),
    ga_client_id: z
      .string()
      .trim()
      .regex(/^\d{1,20}\.\d{1,20}$/)
      .optional(),
    ga_session_id: z
      .string()
      .trim()
      .regex(/^\d{1,20}$/)
      .optional(),
  })
  .strict();

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

/** TikTok Events Manager / ads preview click ids — not paid campaign traffic. */
export function isTikTokPreviewClickId(ttclid: string): boolean {
  const value = ttclid.trim();
  if (!value) return false;
  return (
    /preview/i.test(value) || /^E\.C\.P\.Preview/i.test(value) || /^E_C_P_Preview/i.test(value)
  );
}

/**
 * Recover `ttclid` from a landing URL / landingPath query string.
 * Used for historical rows where ttclid was present on the URL but not copied into attribution.ttclid.
 */
export function extractTtclidFromLandingPath(
  landingPath: string | undefined | null,
): string | undefined {
  if (!landingPath || typeof landingPath !== "string") return undefined;
  const match = /(?:^|[?&#])ttclid=([^&#]*)/i.exec(landingPath);
  if (!match?.[1]) return undefined;
  let raw = match[1].trim();
  try {
    raw = decodeURIComponent(raw.replaceAll("+", " "));
  } catch {
    // keep raw
  }
  if (!raw) return undefined;
  if (isTikTokPreviewClickId(raw)) return undefined;
  return clip(raw, 256);
}

/**
 * Sanitize campaign attribution before any write path (user, intent, payment, events).
 * Rejects non-objects; allowlists keys; clips lengths; copies utm → utm_source when missing.
 * Recovers ttclid from landingPath when the dedicated field was omitted (pre-Dec-7 gap).
 */
export function sanitizePremiumAttribution(input: unknown): PremiumAttribution {
  if (input === null || input === undefined) return {};
  if (typeof input !== "object" || Array.isArray(input)) return {};

  const source = input as Record<string, unknown>;
  const out: Record<string, string | boolean> = {};

  // Extract ttclid from the unclipped landingPath first (path clip can truncate the query).
  const rawLandingPath =
    typeof source["landingPath"] === "string" ? source["landingPath"].trim() : "";
  const recoveredTtclid = extractTtclidFromLandingPath(rawLandingPath);

  for (const key of ATTRIBUTION_STRING_KEYS) {
    const raw = source[key];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // Keep enough of landingPath for query recovery / debugging (ttclid values are long).
    const max = key === "landingPath" ? 512 : key === "ttclid" ? 256 : 80;
    out[key] = clip(trimmed, max);
  }

  if (
    typeof out["ga_client_id"] === "string" &&
    !/^\d{1,20}\.\d{1,20}$/.test(out["ga_client_id"])
  ) {
    delete out["ga_client_id"];
  }
  if (typeof out["ga_session_id"] === "string" && !/^\d{1,20}$/.test(out["ga_session_id"])) {
    delete out["ga_session_id"];
  }

  if (typeof source["omitFromCampaignReport"] === "boolean") {
    out["omitFromCampaignReport"] = source["omitFromCampaignReport"];
  }

  if (typeof out["utm"] === "string" && !out["utm_source"]) {
    out["utm_source"] = out["utm"];
  }

  if (!out["ttclid"] && recoveredTtclid) {
    out["ttclid"] = recoveredTtclid;
  } else if (typeof out["ttclid"] === "string" && isTikTokPreviewClickId(out["ttclid"])) {
    delete out["ttclid"];
  }

  return out as PremiumAttribution;
}

export function premiumAttributionJson(attribution: PremiumAttribution): string {
  return JSON.stringify(sanitizePremiumAttribution(attribution));
}

/**
 * Paid TikTok ad click (not a direct landing open / Events Manager preview).
 * Signals: attribution.ttclid, or ttclid recovered from landingPath query.
 */
export function hasPaidTikTokClickId(attribution: unknown): boolean {
  const sanitized = sanitizePremiumAttribution(attribution);
  if (sanitized.ttclid?.trim()) return true;
  if (typeof attribution === "object" && attribution && !Array.isArray(attribution)) {
    const source = attribution as Record<string, unknown>;
    const path = typeof source["landingPath"] === "string" ? source["landingPath"] : "";
    return Boolean(extractTtclidFromLandingPath(path));
  }
  return false;
}

/**
 * SQL predicate for commercial_events.properties JSON.
 * Includes historical recovery: ttclid embedded in attribution.landingPath query string
 * (production captured path before dedicated attribution.ttclid field, through 2026-12-06).
 * Excludes TikTok Events Manager Preview click ids.
 */
export const COMMERCIAL_EVENT_PAID_TIKTOK_SQL = `(
  nullif(trim(coalesce(
    properties #>> '{attribution,ttclid}',
    properties #>> '{ttclid}',
    substring(coalesce(properties #>> '{attribution,landingPath}', properties #>> '{landingPath}', '') from '(?i)(?:^|[?&#])ttclid=([^&#]*)'),
    ''
  )), '') is not null
  and coalesce(properties #>> '{attribution,landingPath}', properties #>> '{landingPath}', properties #>> '{attribution,ttclid}', properties #>> '{ttclid}', '') !~* 'preview'
)`;

/**
 * SQL predicate for jsonb attribution columns (intents / payment_orders).
 * Also recovers ttclid from attribution.landingPath for historical rows.
 */
export const ATTRIBUTION_PAID_TIKTOK_SQL = `(
  nullif(trim(coalesce(
    attribution->>'ttclid',
    substring(coalesce(attribution->>'landingPath', '') from '(?i)(?:^|[?&#])ttclid=([^&#]*)'),
    ''
  )), '') is not null
  and coalesce(attribution->>'landingPath', attribution->>'ttclid', '') !~* 'preview'
)`;
