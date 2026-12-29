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

/** Known TikTok / campaign route slugs (sitemap + docs). New `/landingN` still works via regex. */
export const CAMPAIGN_LANDING_SLUGS = [
  "mainLanding",
  "landing2",
  "landing3",
  "landing4",
  "landing5",
  "landing6",
  "landing7",
] as const;

export type CampaignLandingSlug = (typeof CAMPAIGN_LANDING_SLUGS)[number] | `landing${number}`;

/** True for mainLanding / landing / landing2 / landing99 — future landings need no code change. */
export function isCampaignLandingSlug(slug: string): boolean {
  return (
    slug === "mainLanding" ||
    slug === "mainLanding2" ||
    slug === "landing" ||
    /^landing\d+$/.test(slug)
  );
}

export function isCampaignLandingPath(pathname: string): boolean {
  const path = pathname.split("?")[0] ?? "";
  if (path === "/landing") return true;
  const slug = path.startsWith("/") ? path.slice(1) : path;
  return isCampaignLandingSlug(slug);
}

export function campaignLandingSlugFromPath(pathname: string): string | null {
  const path = pathname.split("?")[0] ?? "";
  if (path === "/landing") return "landing";
  const slug = path.startsWith("/") ? path.slice(1) : path;
  return isCampaignLandingSlug(slug) ? slug : null;
}

export function campaignDefaultsForLandingSlug(slug: string): LandingCampaign {
  switch (slug) {
    case "mainLanding":
    case "mainLanding2":
    case "landing":
      return DEFAULT_LANDING_CAMPAIGN;
    case "landing2":
      return LANDING2_CAMPAIGN;
    case "landing3":
      return LANDING3_CAMPAIGN;
    case "landing4":
      return LANDING4_CAMPAIGN;
    case "landing5":
      return LANDING5_CAMPAIGN;
    case "landing6":
      return LANDING6_CAMPAIGN;
    case "landing7":
      return LANDING7_CAMPAIGN;
    default: {
      const num = /^landing(\d+)$/.exec(slug)?.[1];
      return {
        utm: "T",
        package: num ?? "default",
        parameter: slug,
        payment: "jazzcash",
      };
    }
  }
}

export function normalizeCampaignForLandingSlug(
  slug: string,
  input: Readonly<
    Partial<Record<"utm" | "package" | "parameter" | "payment", string | string[] | undefined>>
  >,
): LandingCampaign {
  return normalizeWithDefaults(input, campaignDefaultsForLandingSlug(slug));
}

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
 * Campaign landings (`/landing2`, `/landing3`, … any `/landingN`) check out as monthly (PKR 990).
 * `package` in the URL remains for attribution only on those routes.
 */
export function planCodeForLanding(
  packageId: string,
  landing?: string,
): "premium-monthly" | "premium-yearly" {
  if (
    landing === "landing" ||
    landing === "mainLanding" ||
    landing === "mainLanding2" ||
    (landing !== undefined && /^landing\d+$/.test(landing))
  ) {
    return "premium-monthly";
  }
  return planCodeForPackage(packageId);
}

export function landingOfferNotice(
  planCode: ReturnType<typeof planCodeForLanding>,
  monthlyNotice: string,
): string {
  if (planCode === "premium-yearly") {
    return "Your trial is free today. After that, JazzCash auto-pay renews at PKR 4,999/year.";
  }
  return monthlyNotice;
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

export function buildDynamicLandingPath(
  campaign: LandingCampaign = DEFAULT_LANDING_CAMPAIGN,
): string {
  return `/landing?${buildLandingQuery(campaign)}`;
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
