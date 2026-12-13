export type LandingCampaign = Readonly<{
  utm: string;
  package: string;
  parameter: string;
  payment: string;
}>;

/** Client-approved default Premium landing URL query. */
export const DEFAULT_LANDING_CAMPAIGN: LandingCampaign = {
  utm: "D",
  package: "default",
  parameter: "default",
  payment: "jazzcash",
};

/** Client TikTok landing (`/landing2`). `package=2` stays in the URL for attribution. */
export const LANDING2_CAMPAIGN: LandingCampaign = {
  utm: "T",
  package: "2",
  parameter: "scotty",
  payment: "jazzcash",
};

/** TikTok AI tools landing (`/landing3`). */
export const LANDING3_CAMPAIGN: LandingCampaign = {
  utm: "T",
  package: "3",
  parameter: "3AItools",
  payment: "jazzcash",
};

/** TikTok Ranchers vouchers landing (`/landing4`). */
export const LANDING4_CAMPAIGN: LandingCampaign = {
  utm: "T",
  package: "4",
  parameter: "RanchersVouchers",
  payment: "jazzcash",
};

/** TikTok Interview landing (`/landing5`). */
export const LANDING5_CAMPAIGN: LandingCampaign = {
  utm: "T",
  package: "5",
  parameter: "Interview",
  payment: "jazzcash",
};

/** TikTok Fiverr order landing (`/landing6`). */
export const LANDING6_CAMPAIGN: LandingCampaign = {
  utm: "T",
  package: "6",
  parameter: "Fiverorder",
  payment: "jazzcash",
};

/** TikTok English Seekho landing (`/landing7`). */
export const LANDING7_CAMPAIGN: LandingCampaign = {
  utm: "T",
  package: "7",
  parameter: "englishseekho",
  payment: "jazzcash",
};

const PACKAGE_TO_PLAN: Readonly<Record<string, "premium-monthly" | "premium-yearly">> = {
  default: "premium-monthly",
  "1": "premium-monthly",
  monthly: "premium-monthly",
  "2": "premium-yearly",
  yearly: "premium-yearly",
};

const MONTHLY_CHECKOUT_LANDINGS = new Set([
  "landing2",
  "landing3",
  "landing4",
  "landing5",
  "landing6",
  "landing7",
]);

function readCampaignParam(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
  key: keyof LandingCampaign,
  defaults: LandingCampaign,
): string {
  const value = input[key];
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed || defaults[key];
}

function normalizeWithDefaults(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
  defaults: LandingCampaign,
): LandingCampaign {
  return {
    utm: readCampaignParam(input, "utm", defaults),
    package: readCampaignParam(input, "package", defaults),
    parameter: readCampaignParam(input, "parameter", defaults),
    payment: readCampaignParam(input, "payment", defaults),
  };
}

export function normalizeLandingCampaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, DEFAULT_LANDING_CAMPAIGN);
}

export function planCodeForPackage(packageId: string): "premium-monthly" | "premium-yearly" {
  return PACKAGE_TO_PLAN[packageId.toLowerCase()] ?? "premium-monthly";
}

/**
 * Plan actually sent to JazzCash.
 * Campaign landings (`/landing2`–`/landing7`) always check out as monthly (PKR 990).
 * `package` in the URL remains for attribution only on those routes.
 */
export function planCodeForLanding(
  packageId: string,
  landing?: string,
): "premium-monthly" | "premium-yearly" {
  if (landing && MONTHLY_CHECKOUT_LANDINGS.has(landing)) return "premium-monthly";
  return planCodeForPackage(packageId);
}

export function buildLandingQuery(campaign: LandingCampaign): string {
  const params = new URLSearchParams({
    utm: campaign.utm,
    package: campaign.package,
    parameter: campaign.parameter,
    payment: campaign.payment,
  });
  return params.toString();
}

export function buildLandingPath(campaign: LandingCampaign = DEFAULT_LANDING_CAMPAIGN): string {
  return `/mainLanding?${buildLandingQuery(campaign)}`;
}

export function buildLanding2Path(campaign: LandingCampaign = LANDING2_CAMPAIGN): string {
  return `/landing2?${buildLandingQuery(campaign)}`;
}

export function buildLanding3Path(campaign: LandingCampaign = LANDING3_CAMPAIGN): string {
  return `/landing3?${buildLandingQuery(campaign)}`;
}

export function buildLanding4Path(campaign: LandingCampaign = LANDING4_CAMPAIGN): string {
  return `/landing4?${buildLandingQuery(campaign)}`;
}

export function buildLanding5Path(campaign: LandingCampaign = LANDING5_CAMPAIGN): string {
  return `/landing5?${buildLandingQuery(campaign)}`;
}

export function buildLanding6Path(campaign: LandingCampaign = LANDING6_CAMPAIGN): string {
  return `/landing6?${buildLandingQuery(campaign)}`;
}

export function buildLanding7Path(campaign: LandingCampaign = LANDING7_CAMPAIGN): string {
  return `/landing7?${buildLandingQuery(campaign)}`;
}

export function normalizeLanding2Campaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, LANDING2_CAMPAIGN);
}

export function normalizeLanding3Campaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, LANDING3_CAMPAIGN);
}

export function normalizeLanding4Campaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, LANDING4_CAMPAIGN);
}

export function normalizeLanding5Campaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, LANDING5_CAMPAIGN);
}

export function normalizeLanding6Campaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, LANDING6_CAMPAIGN);
}

export function normalizeLanding7Campaign(
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, LANDING7_CAMPAIGN);
}
