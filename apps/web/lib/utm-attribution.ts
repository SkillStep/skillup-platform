import { readGa4BrowserIds } from "./ga4";
import type { LandingCampaign } from "./landing-campaign";

/** localStorage key for last-touch Premium campaign attribution (30-day TTL). */
export const UTM_ATTRIBUTION_STORAGE_KEY = "skillup_utm_attribution";

const ATTRIBUTION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const STRING_KEYS = [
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
  "he",
  "ttclid",
] as const;

export type PremiumAttribution = Readonly<{
  utm?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  package?: string;
  parameter?: string;
  payment?: string;
  ref?: string;
  landing?: string;
  landingPath?: string;
  he?: string;
  /** TikTok Click ID from ad landing URL (Events API matching). */
  ttclid?: string;
  /** GA4 browser client id (`_ga`), forwarded so server events stay on the same user. */
  ga_client_id?: string;
  /** GA4 session id (`_ga_<measurement>`), forwarded with Measurement Protocol events. */
  ga_session_id?: string;
}>;

type StoredAttribution = Readonly<{
  attribution: PremiumAttribution;
  capturedAt: number;
}>;

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

/** Normalize raw query / campaign fields into a sanitized attribution object. */
export function buildPremiumAttribution(
  input: Readonly<
    Partial<Record<(typeof STRING_KEYS)[number], string | null | undefined>> & {
      landing?: string | null;
      landingPath?: string | null;
    }
  >,
): PremiumAttribution {
  const out: Record<string, string> = {};
  for (const key of STRING_KEYS) {
    const raw = input[key];
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out[key] = clip(trimmed, key === "landingPath" ? 120 : key === "ttclid" ? 256 : 80);
  }
  if (out["utm"] && !out["utm_source"]) {
    // Keep short codes (T/D/M) for billing/admin reports; GA4 maps these to tiktok/meta/direct.
    out["utm_source"] = out["utm"];
  }
  if (!out["utm_medium"] && out["utm"]) {
    const code = out["utm"].trim().toUpperCase();
    out["utm_medium"] =
      code === "T" || code === "TIKTOK" || code === "M" || code === "META" || code === "FACEBOOK"
        ? "paid_social"
        : "none";
  }
  if (!out["utm_campaign"] && out["parameter"]) {
    out["utm_campaign"] = out["parameter"];
  }
  if (!out["utm_content"] && out["landing"]) {
    out["utm_content"] = out["landing"];
  }
  return out;
}

/** Normalize Jazz HE query values (`he=1` / `he=0` / `he=nonhe`). */
export function normalizeHeQueryValue(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLocaleLowerCase("en-US");
  if (!value) return undefined;
  if (value === "1" || value === "true" || value === "he" || value === "yes") return "1";
  if (
    value === "0" ||
    value === "false" ||
    value === "nonhe" ||
    value === "non-he" ||
    value === "no"
  ) {
    return "0";
  }
  return undefined;
}

export function attributionFromLandingCampaign(
  campaign: LandingCampaign,
  options: Readonly<{ landing: string; landingPath?: string; he?: string | null }>,
): PremiumAttribution {
  const path =
    options.landingPath ??
    (typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : `/${options.landing}`);
  const search =
    typeof window !== "undefined" && window.location
      ? new URLSearchParams(window.location.search ?? "")
      : null;
  const heFromUrl = options.he ?? search?.get("he") ?? null;
  const ttclidFromUrl = search?.get("ttclid")?.trim() || undefined;
  // Prefer live URL click id; fall back to last-touch stored attribution / ttclid jar.
  const stored = readStored()?.attribution;
  let storedTtclid: string | undefined;
  try {
    if (typeof window !== "undefined") {
      const raw = window.localStorage.getItem("skillup_ttclid");
      if (raw) {
        const parsed = JSON.parse(raw) as { value?: string; expiresAt?: number };
        if (
          typeof parsed?.value === "string" &&
          parsed.value.trim() &&
          typeof parsed.expiresAt === "number" &&
          parsed.expiresAt > Date.now()
        ) {
          storedTtclid = parsed.value.trim();
        }
      }
    }
  } catch {
    storedTtclid = undefined;
  }
  return buildPremiumAttribution({
    utm: campaign.utm,
    package: campaign.package,
    parameter: campaign.parameter,
    payment: campaign.payment,
    landing: options.landing,
    landingPath: path,
    he: normalizeHeQueryValue(heFromUrl),
    ttclid: ttclidFromUrl || stored?.ttclid || storedTtclid,
  });
}

function readStored(): StoredAttribution | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(UTM_ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAttribution;
    if (!parsed || typeof parsed !== "object" || typeof parsed.capturedAt !== "number") {
      return null;
    }
    if (Date.now() - parsed.capturedAt > ATTRIBUTION_TTL_MS) {
      window.localStorage.removeItem(UTM_ATTRIBUTION_STORAGE_KEY);
      return null;
    }
    return {
      attribution: buildPremiumAttribution(parsed.attribution ?? {}),
      capturedAt: parsed.capturedAt,
    };
  } catch {
    return null;
  }
}

/** Persist last-touch attribution from a campaign landing (30-day TTL). */
export function captureLandingAttribution(
  campaign: LandingCampaign,
  options: Readonly<{ landing: string; landingPath?: string }>,
): PremiumAttribution {
  const attribution = attributionFromLandingCampaign(campaign, options);
  if (typeof window === "undefined") return attribution;
  try {
    const payload: StoredAttribution = {
      attribution,
      capturedAt: Date.now(),
    };
    window.localStorage.setItem(UTM_ATTRIBUTION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota / private-mode failures; in-memory return still works for this page.
  }
  return attribution;
}

/** Read stored attribution if still within TTL; otherwise empty object. */
export function readStoredAttribution(): PremiumAttribution {
  return readStored()?.attribution ?? {};
}

/**
 * Attribution to send on billing APIs: prefer fresh campaign stamp when provided,
 * else fall back to stored last-touch.
 */
export function attributionForBilling(
  campaign?: LandingCampaign,
  options?: Readonly<{ landing: string; landingPath?: string }>,
): PremiumAttribution {
  const base =
    campaign && options ? captureLandingAttribution(campaign, options) : readStoredAttribution();
  // Overlay live cookies at send time. Do not persist them in the 30-day UTM blob.
  return { ...base, ...readGa4BrowserIds() };
}
