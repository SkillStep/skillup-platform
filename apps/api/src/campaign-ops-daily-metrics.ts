import type { DatabaseClient } from "@skillup/database";

import {
  ATTRIBUTION_PAID_TIKTOK_SQL,
  COMMERCIAL_EVENT_PAID_TIKTOK_SQL,
} from "./premium-attribution.js";
import { PREMIUM_REPORT_TIMEZONE } from "./premium-reporting-contract.js";

export type CampaignOpsTrafficFilter = "all" | "tiktok_paid";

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
  /** Users who reached JazzCash wallet-link (intent created). */
  jazzcashPaywallTraffic: number;
  /**
   * Users who submitted an MPIN/OTP attempt (wallet-link completed or failed).
   * Pending/expired abandoned intents are excluded.
   */
  mpinCount: number;
  /**
   * Successful JazzCash wallet linking at Rs. 0 (intent status completed).
   * Subsequent payment debit / retries do not change this count.
   */
  successCount: number;
  /** Wallet-link failures only (wrong MPIN/OTP / unmatched wallet) — not payment debit failures. */
  failureCount: number;
  failureReasons: readonly CampaignOpsFailureReason[];
  /**
   * Payment-time insufficient balance (or similar debit failures) after a successful wallet link.
   * Tracked separately from wallet-link Failure.
   */
  insufficientBalanceCount: number;
  trafficFilter: CampaignOpsTrafficFilter;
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

function emptyDay(_date: string): {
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
  insufficientBalanceCount: number;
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
    insufficientBalanceCount: 0,
  };
}

function finalizeDay(
  date: string,
  day: ReturnType<typeof emptyDay>,
  trafficFilter: CampaignOpsTrafficFilter,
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
    insufficientBalanceCount: day.insufficientBalanceCount,
    trafficFilter,
  };
}

function isInsufficientBalanceFailure(reason: string): boolean {
  const value = reason.toLocaleLowerCase("en-US");
  return (
    value.includes("insufficient") ||
    value.includes("low balance") ||
    value.includes("not enough balance") ||
    value.includes("balance is low")
  );
}

/**
 * Ops funnel metrics by Asia/Karachi day.
 * - Landing / HE: commercial_events
 * - JazzCash paywall / MPIN / Success / wallet-link Failure: jazzcash_wallet_link_intents
 * - Insufficient balance: payment_orders debit failures (excluded from wallet-link Failure)
 * - trafficFilter=tiktok_paid: only rows with non-empty attribution/event ttclid
 */
const ATTR_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/**
 * Build AND clauses matching campaign URL attributes on commercial_events.properties
 * or intent/payment attribution jsonb. Values are parameterized (never interpolated).
 */
export function buildAttributeMatchSql(
  attributes: Readonly<Record<string, string>>,
  kind: "event" | "attribution",
  startParamIndex: number,
): Readonly<{ clause: string; values: readonly string[]; nextIndex: number }> {
  const values: string[] = [];
  const parts: string[] = [];
  let index = startParamIndex;

  for (const [rawKey, rawValue] of Object.entries(attributes)) {
    const key = rawKey.trim();
    const value = rawValue.trim();
    if (!key || !value || !ATTR_KEY_PATTERN.test(key)) continue;

    values.push(value);
    const param = `$${String(index)}`;
    index += 1;

    if (kind === "event") {
      if (key === "utm" || key === "utm_source") {
        parts.push(
          `(lower(trim(coalesce(
              nullif(properties #>> '{attribution,utm}', ''),
              nullif(properties #>> '{utm}', ''),
              nullif(properties #>> '{attribution,utm_source}', ''),
              nullif(properties #>> '{utm_source}', ''),
              ''
            ))) = lower(trim(${param})))`,
        );
      } else {
        parts.push(
          `(lower(trim(coalesce(
              nullif(properties #>> '{attribution,${key}}', ''),
              nullif(properties #>> '{${key}}', ''),
              ''
            ))) = lower(trim(${param})))`,
        );
      }
    } else if (key === "utm" || key === "utm_source") {
      parts.push(
        `(lower(trim(coalesce(
            nullif(attribution->>'utm', ''),
            nullif(attribution->>'utm_source', ''),
            ''
          ))) = lower(trim(${param})))`,
      );
    } else {
      parts.push(
        `(lower(trim(coalesce(nullif(attribution->>'${key}', ''), ''))) = lower(trim(${param})))`,
      );
    }
  }

  return {
    clause: parts.length > 0 ? `and ${parts.join(" and ")}` : "",
    values,
    nextIndex: index,
  };
}

export async function loadCampaignOpsDailyMetricsByDateRange(
  pool: DatabaseClient["pool"],
  options: Readonly<{
    from: Date;
    to: Date;
    trafficFilter?: CampaignOpsTrafficFilter;
    attributeMatch?: Readonly<Record<string, string>>;
  }>,
): Promise<readonly CampaignOpsDailyMetrics[]> {
  const fromIso = options.from.toISOString();
  const toIso = options.to.toISOString();
  const trafficFilter: CampaignOpsTrafficFilter = options.trafficFilter ?? "all";
  const eventTikTokClause =
    trafficFilter === "tiktok_paid" ? `and ${COMMERCIAL_EVENT_PAID_TIKTOK_SQL}` : "";
  const attributionTikTokClause =
    trafficFilter === "tiktok_paid" ? `and ${ATTRIBUTION_PAID_TIKTOK_SQL}` : "";

  const eventMatch = buildAttributeMatchSql(options.attributeMatch ?? {}, "event", 3);
  const attributionMatch = buildAttributeMatchSql(options.attributeMatch ?? {}, "attribution", 3);
  const eventParams = [fromIso, toIso, ...eventMatch.values];
  const attributionParams = [fromIso, toIso, ...attributionMatch.values];

  const [funnel, network, paywallIntents, linkOutcomes, walletFailures, insufficientBalance] =
    await Promise.all([
      pool.query<{ date: string; event_name: string; count: string }>(
        `select
          to_char(date_trunc('day', occurred_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          event_name,
          count(*)::text as count
         from commercial_events
        where occurred_at >= $1::timestamptz
          and occurred_at < $2::timestamptz
          and event_name in ('landing_view', 'paywall_viewed')
          ${eventTikTokClause}
          ${eventMatch.clause}
        group by 1, 2`,
        eventParams,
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
          ${eventTikTokClause}
          ${eventMatch.clause}
        group by 1, 2, 3`,
        eventParams,
      ),
      // JazzCash paywall = intent created (user redirected / form started).
      pool.query<{ date: string; count: string }>(
        `select
          to_char(date_trunc('day', created_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          count(*)::text as count
         from jazzcash_wallet_link_intents
        where created_at >= $1::timestamptz
          and created_at < $2::timestamptz
          ${attributionTikTokClause}
          ${attributionMatch.clause}
        group by 1`,
        attributionParams,
      ),
      // Wallet-link Success / MPIN / Failure outcomes — day of status change.
      pool.query<{ date: string; status: string; count: string }>(
        `select
          to_char(date_trunc('day', coalesce(updated_at, created_at) at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          status,
          count(*)::text as count
         from jazzcash_wallet_link_intents
        where coalesce(updated_at, created_at) >= $1::timestamptz
          and coalesce(updated_at, created_at) < $2::timestamptz
          and status in ('completed', 'failed')
          ${attributionTikTokClause}
          ${attributionMatch.clause}
        group by 1, 2`,
        attributionParams,
      ),
      pool.query<{ date: string; reason: string; count: string }>(
        `select
          to_char(date_trunc('day', coalesce(updated_at, created_at) at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          coalesce(
            nullif(trim(failure_message), ''),
            nullif(trim(failure_code), ''),
            'wallet_link_failed'
          ) as reason,
          count(*)::text as count
         from jazzcash_wallet_link_intents
        where coalesce(updated_at, created_at) >= $1::timestamptz
          and coalesce(updated_at, created_at) < $2::timestamptz
          and status = 'failed'
          ${attributionTikTokClause}
          ${attributionMatch.clause}
        group by 1, 2`,
        attributionParams,
      ),
      pool.query<{ date: string; count: string }>(
        `select
          to_char(date_trunc('day', created_at at time zone 'Asia/Karachi'), 'YYYY-MM-DD') as date,
          count(*)::text as count
         from payment_orders
        where created_at >= $1::timestamptz
          and created_at < $2::timestamptz
          and status = 'failed'
          and (
            coalesce(failure_message, '') ~* 'insufficient|low balance|not enough balance'
            or coalesce(failure_code, '') ~* 'insufficient'
          )
          ${attributionTikTokClause}
          ${attributionMatch.clause}
        group by 1`,
        attributionParams,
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

  for (const row of paywallIntents.rows) {
    ensure(row.date).jazzcashPaywallTraffic += asNumber(row.count);
  }

  for (const row of linkOutcomes.rows) {
    const day = ensure(row.date);
    const count = asNumber(row.count);
    if (row.status === "completed") {
      day.successCount += count;
      day.mpinCount += count;
    } else if (row.status === "failed") {
      day.mpinCount += count;
      day.failureCount += count;
    }
  }

  for (const row of walletFailures.rows) {
    const day = ensure(row.date);
    const count = asNumber(row.count);
    const reason = row.reason?.trim() || "wallet_link_failed";
    day.failureReasons.push({ reason, count });
  }

  for (const row of insufficientBalance.rows) {
    ensure(row.date).insufficientBalanceCount += asNumber(row.count);
  }

  // Guard: if a reason looked like insufficient balance was somehow on wallet intents, move it.
  for (const day of byDate.values()) {
    const kept: CampaignOpsFailureReason[] = [];
    for (const item of day.failureReasons) {
      if (isInsufficientBalanceFailure(item.reason)) {
        day.insufficientBalanceCount += item.count;
        day.failureCount = Math.max(0, day.failureCount - item.count);
        continue;
      }
      kept.push(item);
    }
    day.failureReasons = kept;
  }

  return [...byDate.keys()]
    .sort((left, right) => left.localeCompare(right))
    .map((date) => finalizeDay(date, byDate.get(date) ?? emptyDay(date), trafficFilter));
}

export async function loadCampaignOpsDailyMetrics(
  pool: DatabaseClient["pool"],
  options: Readonly<{
    fromIso: string;
    toIso: string;
    reportDate: string;
    trafficFilter?: CampaignOpsTrafficFilter;
  }>,
): Promise<CampaignOpsDailyMetrics> {
  const trafficFilter = options.trafficFilter ?? "all";
  const rows = await loadCampaignOpsDailyMetricsByDateRange(pool, {
    from: new Date(options.fromIso),
    to: new Date(options.toIso),
    trafficFilter,
  });
  const match = rows.find((row) => row.date === options.reportDate);
  if (match) return match;
  if (rows.length === 1) {
    const only = rows[0];
    if (only) return only;
  }
  if (rows.length === 0) return emptyCampaignOpsDailyMetrics(options.reportDate, trafficFilter);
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
    insufficientBalanceCount: rows.reduce((sum, row) => sum + row.insufficientBalanceCount, 0),
    trafficFilter,
  };
}

export function emptyCampaignOpsDailyMetrics(
  reportDate: string,
  trafficFilter: CampaignOpsTrafficFilter = "all",
): CampaignOpsDailyMetrics {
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
    insufficientBalanceCount: 0,
    trafficFilter,
  };
}

export const CAMPAIGN_OPS_METRICS_TIMEZONE = PREMIUM_REPORT_TIMEZONE;
