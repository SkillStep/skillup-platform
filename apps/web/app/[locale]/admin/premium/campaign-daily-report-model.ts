import { dailyReportPlatformLabel } from "./campaign-detailed-view";

/** TikTok Campaign Excel history starts on this Karachi calendar day (inclusive). */
export const TIKTOK_CAMPAIGN_HISTORY_START_DATE = "2026-12-04";

export type CampaignDailyOps = Readonly<{
  landingTraffic: number;
  paywallTraffic: number;
  heTraffic: number;
  nonHeTraffic: number;
  untaggedNetworkTraffic: number;
  jazzcashPaywallTraffic: number;
  mpinCount: number;
  successCount: number;
  failureCount: number;
  failureReasons: readonly Readonly<{ reason: string; count: number }>[];
  /** Payment debit failures after a successful Rs. 0 wallet link. */
  insufficientBalanceCount: number;
}>;

export type CampaignDailyRow = Readonly<{
  date: string;
  subscriptions: number;
  byPlatform: Readonly<Record<string, number>>;
  byPackage: Readonly<Record<string, number>>;
  byParameter: Readonly<Record<string, number>>;
  ops?: CampaignDailyOps | undefined;
  /** Paid TikTok click traffic only (`ttclid`) — client Excel source of truth. */
  tiktokPaidOps?: CampaignDailyOps | undefined;
}>;

export const EMPTY_OPS: CampaignDailyOps = {
  landingTraffic: 0,
  paywallTraffic: 0,
  heTraffic: 0,
  nonHeTraffic: 0,
  untaggedNetworkTraffic: 0,
  jazzcashPaywallTraffic: 0,
  mpinCount: 0,
  successCount: 0,
  failureCount: 0,
  failureReasons: [],
  insufficientBalanceCount: 0,
};

export const OPS_COLUMN_LABELS = [
  "Traffic on landing page",
  "Traffic on SkillUp paywall",
  "HE traffic",
  "NON HE traffic",
  "Untagged HE",
  "Traffic on JazzCash paywall",
  "MPIN count",
  "Success count",
  "Failure count",
  "Failure reasons",
  "Insufficient balance",
] as const;

/** Client-facing TikTok paid-campaign columns (single sheet; `ttclid` only). */
export const TIKTOK_CLIENT_DAILY_HEADERS = [
  "Date",
  "Traffic on Landing Page",
  "HE Traffic",
  "Non-HE Traffic",
  "Traffic on JazzCash Paywall",
  "MPIN Count",
  "Success Count",
  "Failure Count",
  "Failure Reasons",
] as const;

export function formatFailureReasons(
  reasons: readonly Readonly<{ reason: string; count: number }>[],
): string {
  if (reasons.length === 0) return "(none)";
  return reasons.map((row) => `${row.reason} (${row.count})`).join("; ");
}

export function opsValues(ops: CampaignDailyOps): readonly (string | number)[] {
  return [
    ops.landingTraffic,
    ops.paywallTraffic,
    ops.heTraffic,
    ops.nonHeTraffic,
    ops.untaggedNetworkTraffic,
    ops.jazzcashPaywallTraffic,
    ops.mpinCount,
    ops.successCount,
    ops.failureCount,
    formatFailureReasons(ops.failureReasons),
    ops.insufficientBalanceCount ?? 0,
  ];
}

export function tiktokClientDailyRows(
  daily: readonly CampaignDailyRow[],
): readonly (readonly (string | number)[])[] {
  return daily.map((day) => {
    const ops = day.tiktokPaidOps ?? EMPTY_OPS;
    return [
      day.date,
      ops.landingTraffic,
      ops.heTraffic,
      ops.nonHeTraffic,
      ops.jazzcashPaywallTraffic,
      ops.mpinCount,
      ops.successCount,
      ops.failureCount,
      formatFailureReasons(ops.failureReasons),
    ];
  });
}

export function collectDailyDims(daily: readonly CampaignDailyRow[]): Readonly<{
  platforms: readonly string[];
  packages: readonly string[];
  parameters: readonly string[];
}> {
  const platforms = new Set<string>();
  const packages = new Set<string>();
  const parameters = new Set<string>();
  for (const day of daily) {
    for (const [key, count] of Object.entries(day.byPlatform)) {
      if (count > 0 && key !== "none" && key !== "unknown" && key.trim()) platforms.add(key);
    }
    for (const [key, count] of Object.entries(day.byPackage)) {
      if (count > 0 && key !== "none" && key !== "unknown" && key.trim()) packages.add(key);
    }
    for (const [key, count] of Object.entries(day.byParameter)) {
      if (count > 0 && key !== "none" && key !== "unknown" && key.trim()) parameters.add(key);
    }
  }
  return {
    platforms: [...platforms].sort((left, right) => left.localeCompare(right)),
    packages: [...packages].sort((left, right) => left.localeCompare(right)),
    parameters: [...parameters].sort((left, right) => left.localeCompare(right)),
  };
}

/**
 * Admin Daily spreadsheet rows: attribution only (no ops funnel columns).
 * Ops logs stay on email workbooks / TikTok client Excel.
 */
export function buildDailyReportWideRows(daily: readonly CampaignDailyRow[]): {
  headers: readonly string[];
  rows: readonly (readonly (string | number)[])[];
} {
  const dims = collectDailyDims(daily);
  const platformKeys = dims.platforms.length > 0 ? dims.platforms : [];
  const packageKeys = dims.packages.length > 0 ? dims.packages : [];
  const parameterKeys = dims.parameters.length > 0 ? dims.parameters : [];

  const headers = [
    "Date",
    ...platformKeys.map((platform) => dailyReportPlatformLabel(platform)),
    "Total Sub",
    ...packageKeys.map((pkg) => `Plan ${pkg}`),
    ...parameterKeys.map((parameter) => `Param ${parameter}`),
  ];

  const rows = daily.map((day) => [
    day.date,
    ...platformKeys.map((platform) => day.byPlatform[platform] ?? 0),
    day.subscriptions,
    ...packageKeys.map((pkg) => day.byPackage[pkg] ?? 0),
    ...parameterKeys.map((parameter) => day.byParameter[parameter] ?? 0),
  ]);

  return { headers, rows };
}
