import type { DatabaseClient } from "@skillup/database";

import { PREMIUM_REPORT_TIMEZONE } from "./premium-reporting-contract.js";

export type CampaignOpsFailureReason = Readonly<{ reason: string; count: number }>;

export type CampaignOpsDailyMetrics = Readonly<{
  date: string;
  /** Landing page opens (`landing_view`), falling back to `paywall_viewed` when opens were not yet instrumented. */
  landingTraffic: number;
  /** SkillUp paywall impressions (`paywall_viewed`) — may equal landing opens on TikTok landings. */
  paywallTraffic: number;
  heTraffic: number;
  nonHeTraffic: number;
  /** Visits without `he` on the URL / event — reported so HE + NON HE + untagged ≈ landing traffic. */
  untaggedNetworkTraffic: number;
  jazzcashPaywallTraffic: number;
  mpinCount: number;
  /** Campaign-aligned succeeded payment_orders (omitFromCampaignReport excluded). */
  successCount: number;
  failureCount: number;
  failureReasons: readonly CampaignOpsFailureReason[];
}>;

function asNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizeHeTag(raw: unknown): "he" | "nonhe" | "untagged" {
  if (typeof raw !== "string") return "untagged";
  const value = raw.trim().toLocaleLowerCase("en-US");
  if (value === "1" || value === "true" || value === "he" || value === "yes") return "he";
  if (
    value === "0" ||
    value === "false" ||
    value === "nonhe" ||
    value === "non-he" ||
    value === "no"
  ) {
    return "nonhe";
  }
  return "untagged";
}

function emptyDay(date: string): {
  landingViews: number;
  paywallViews: number;
  heTraffic: number;
  nonHeTraffic: number;
  untaggedNetworkTraffic: number;
  jazzcashPaywallTraffic: number;
  mpinCount: number;
  successCount: number;
  failureCount: number;
  failureReasons: CampaignOpsFailureReason[];
} {
  return {
    landingViews: 0,
    paywallViews: 0,
    heTraffic: 0,
    nonHeTraffic: 0,
    untaggedNetworkTraffic: 0,
    jazzcashPaywallTraffic: 0,
    mpinCount: 0,
    successCount: 0,
    failureCount: 0,
    failureReasons: [],
  };
}

function finalizeDay(
  date: string,
  day: ReturnType<typeof emptyDay>,
): CampaignOpsDailyMetrics {
  const landingTraffic = day.landingViews > 0 ? day.landingViews : day.paywallViews;
  return {
    date,
    landingTraffic,
    paywallTraffic: day.paywallViews,
    heTraffic: day.heTraffic,
    nonHeTraffic: day.nonHeTraffic,
    untaggedNetworkTraffic: day.untaggedNetworkTraffic,
    jazzcashPaywallTraffic: day.jazzcashPaywallTraffic,
    mpinCount: day.mpinCount,
    successCount: day.successCount,
    failureCount: day.failureCount,
    failureReasons: [...day.failureReasons].sort((left, right) => right.count - left.count),
  };
}

/**
 * Ops funnel metrics by Asia/Karachi day.
 * - Landing traffic: `landing_view` (page open), else legacy `paywall_viewed`
 * - HE/NON-HE/untagged: from landing_view when present, else paywall_viewed
 * - JazzCash paywall / MPIN: wallet-link intents
 * - Success: campaign-aligned succeeded orders (completed_at)
 * - Failure: failed orders (created_at) + top reasons
 */
export async function loadCampaignOpsDailyMetricsByDateRange(
  pool: DatabaseClient["pool"],
  options: Readonly<{ from: Date; to: Date }>,
): Promise<readonly CampaignOpsDailyMetrics[]> {
  const fromIso = options.from.toISOString();
  const toIso = options.to.toISOString();

  const [funnel, network, intents, successes, failures] = await Promise.all([
    pool.query<{ date: string; event_name: string; count: string }>(
      `select
          to_char(date_trunc('day', occurred_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          event_name,
          count(*)::text as count
         from commercial_events
        where occurred_at >= $1::timestamptz
          and occurred_at < $2::timestamptz
          and event_name in ('landing_view', 'paywall_viewed')
        group by 1, 2`,
      [fromIso, toIso],
    ),
    pool.query<{ date: string; event_name: string; he_tag: string | null; count: string }>(
      `select
          to_char(date_trunc('day', occurred_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          event_name,
          coalesce(
            nullif(properties #>> '{attribution,he}', ''),
            nullif(properties #>> '{he}', '')
          ) as he_tag,
          count(*)::text as count
         from commercial_events
        where occurred_at >= $1::timestamptz
          and occurred_at < $2::timestamptz
          and event_name in ('landing_view', 'paywall_viewed')
        group by 1, 2, 3`,
      [fromIso, toIso],
    ),
    pool.query<{ date: string; status: string; count: string }>(
      `select
          to_char(date_trunc('day', created_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          status,
          count(*)::text as count
         from jazzcash_wallet_link_intents
        where created_at >= $1::timestamptz
          and created_at < $2::timestamptz
        group by 1, 2`,
      [fromIso, toIso],
    ),
    pool.query<{ date: string; count: string }>(
      `select
          to_char(date_trunc('day', completed_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          count(*)::text as count
         from payment_orders
        where status = 'succeeded'
          and completed_at is not null
          and completed_at >= $1::timestamptz
          and completed_at < $2::timestamptz
          and coalesce(attribution->>'omitFromCampaignReport', 'false') <> 'true'
        group by 1`,
      [fromIso, toIso],
    ),
    pool.query<{ date: string; reason: string; count: string }>(
      `select
          to_char(date_trunc('day', created_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          coalesce(nullif(trim(failure_message), ''), nullif(trim(failure_code), ''), 'unknown') as reason,
          count(*)::text as count
         from payment_orders
        where created_at >= $1::timestamptz
          and created_at < $2::timestamptz
          and status = 'failed'
        group by 1, 2`,
      [fromIso, toIso],
    ),
  ]);

  const byDate = new Map<string, ReturnType<typeof emptyDay>>();
  const ensure = (date: string) => {
    let day = byDate.get(date);
    if (!day) {
      day = emptyDay(date);
      byDate.set(date, day);
    }
    return day;
  };

  for (const row of funnel.rows) {
    const day = ensure(row.date);
    const count = asNumber(row.count);
    if (row.event_name === "landing_view") day.landingViews += count;
    if (row.event_name === "paywall_viewed") day.paywallViews += count;
  }

  // Prefer HE split from landing_view; if a day has no landing_view rows, use paywall_viewed.
  const heSourceByDate = new Map<string, "landing_view" | "paywall_viewed">();
  for (const row of network.rows) {
    if (row.event_name === "landing_view") heSourceByDate.set(row.date, "landing_view");
  }
  for (const row of network.rows) {
    if (!heSourceByDate.has(row.date) && row.event_name === "paywall_viewed") {
      heSourceByDate.set(row.date, "paywall_viewed");
    }
  }
  for (const row of network.rows) {
    const preferred = heSourceByDate.get(row.date);
    if (!preferred || row.event_name !== preferred) continue;
    const day = ensure(row.date);
    const count = asNumber(row.count);
    const tag = normalizeHeTag(row.he_tag);
    if (tag === "he") day.heTraffic += count;
    else if (tag === "nonhe") day.nonHeTraffic += count;
    else day.untaggedNetworkTraffic += count;
  }

  for (const row of intents.rows) {
    const day = ensure(row.date);
    const count = asNumber(row.count);
    day.jazzcashPaywallTraffic += count;
    if (row.status === "completed") day.mpinCount += count;
  }

  for (const row of successes.rows) {
    ensure(row.date).successCount += asNumber(row.count);
  }

  for (const row of failures.rows) {
    const day = ensure(row.date);
    const count = asNumber(row.count);
    day.failureCount += count;
    day.failureReasons.push({ reason: row.reason || "unknown", count });
  }

  return [...byDate.keys()]
    .sort((left, right) => left.localeCompare(right))
    .map((date) => finalizeDay(date, byDate.get(date) ?? emptyDay(date)));
}

export async function loadCampaignOpsDailyMetrics(
  pool: DatabaseClient["pool"],
  options: Readonly<{ fromIso: string; toIso: string; reportDate: string }>,
): Promise<CampaignOpsDailyMetrics> {
  const rows = await loadCampaignOpsDailyMetricsByDateRange(pool, {
    from: new Date(options.fromIso),
    to: new Date(options.toIso),
  });
  const match = rows.find((row) => row.date === options.reportDate);
  if (match) return match;
  // Aggregate across the window when the explicit reportDate slice is empty but other days exist.
  if (rows.length === 1) return rows[0]!;
  if (rows.length === 0) return emptyCampaignOpsDailyMetrics(options.reportDate);
  return {
    date: options.reportDate,
    landingTraffic: rows.reduce((sum, row) => sum + row.landingTraffic, 0),
    paywallTraffic: rows.reduce((sum, row) => sum + row.paywallTraffic, 0),
    heTraffic: rows.reduce((sum, row) => sum + row.heTraffic, 0),
    nonHeTraffic: rows.reduce((sum, row) => sum + row.nonHeTraffic, 0),
    untaggedNetworkTraffic: rows.reduce((sum, row) => sum + row.untaggedNetworkTraffic, 0),
    jazzcashPaywallTraffic: rows.reduce((sum, row) => sum + row.jazzcashPaywallTraffic, 0),
    mpinCount: rows.reduce((sum, row) => sum + row.mpinCount, 0),
    successCount: rows.reduce((sum, row) => sum + row.successCount, 0),
    failureCount: rows.reduce((sum, row) => sum + row.failureCount, 0),
    failureReasons: rows.flatMap((row) => row.failureReasons),
  };
}

export function emptyCampaignOpsDailyMetrics(reportDate: string): CampaignOpsDailyMetrics {
  return {
    date: reportDate,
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
  };
}

export const CAMPAIGN_OPS_METRICS_TIMEZONE = PREMIUM_REPORT_TIMEZONE;
