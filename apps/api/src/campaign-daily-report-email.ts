import { randomUUID } from "node:crypto";

import type { DatabaseClient } from "@skillup/database";
import type { Transporter } from "nodemailer";
import { buildCampaignDailyReportWorkbookXml } from "./campaign-daily-report-workbook.js";
import type { ApiConfig } from "./config.js";
import { createSmtpTransport } from "./email-delivery.js";
import {
  type CampaignAttributionReport,
  loadCampaignAttributionReport,
} from "./premium-campaign-attribution-report.js";
import { PREMIUM_REPORT_TIMEZONE, PremiumReportQuerySchema } from "./premium-reporting-contract.js";

/** Overall (admin) daily report email — separate from TikTok client daily email. */
export const CAMPAIGN_DAILY_REPORT_EMAIL_ACTION = "campaign.daily_report_email";
const DEFAULT_RECIPIENTS = [
  "m.abdullah73111@gmail.com",
  "moizkhalid2000@gmail.com",
  "fatima@digisphere.com.pk",
] as const;

/** Parse one email or a comma-separated list into normalized unique addresses. */
export function parseCampaignDailyReportRecipients(raw: string | undefined | null): string[] {
  if (!raw?.trim()) return [];
  const seen = new Set<string>();
  const recipients: string[] = [];
  for (const part of raw.split(",")) {
    const email = part.trim().toLocaleLowerCase("en-US");
    if (!email || seen.has(email)) continue;
    seen.add(email);
    recipients.push(email);
  }
  return recipients;
}

export type CampaignDailyReportMailer = Readonly<{
  sendMail: (
    message: Readonly<{
      from: string;
      to: string;
      subject: string;
      text: string;
      html: string;
      attachments?: readonly Readonly<{
        filename: string;
        content: string | Buffer;
        contentType: string;
      }>[];
    }>,
  ) => Promise<unknown>;
}>;

function karachiParts(now: Date): Readonly<{
  year: string;
  month: string;
  day: string;
  hour: number;
  minute: number;
}> {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: PREMIUM_REPORT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}

/** YYYY-MM-DD in Asia/Karachi for the given instant. */
export function karachiCalendarDate(now: Date): string {
  const parts = karachiParts(now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * True once the Karachi clock has reached the configured send hour today.
 * Catch-up after 06:00 is intentional so a brief API outage still delivers the same day.
 */
export function shouldSendCampaignDailyReport(
  now: Date,
  options: Readonly<{ hourPkt?: number }> = {},
): boolean {
  const hourPkt = options.hourPkt ?? 6;
  return karachiParts(now).hour >= hourPkt;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function label(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "none" || trimmed === "unknown") return "— (no UTM)";
  return trimmed;
}

function csvCell(value: string | number): string {
  const raw = String(value ?? "");
  if (/[",\n\r]/.test(raw)) return `"${raw.replaceAll('"', '""')}"`;
  return raw;
}

/** Wide CSV matching admin Daily report (ops merged + attribution). */
export function buildCampaignDailyReportCsv(report: CampaignAttributionReport): string {
  const platformKeys = [
    ...new Set(
      report.daily.flatMap((day) =>
        Object.entries(day.byPlatform)
          .filter(([key, count]) => count > 0 && key !== "none" && key !== "unknown")
          .map(([key]) => key),
      ),
    ),
  ].sort((left, right) => left.localeCompare(right));

  const header = [
    "date",
    "landing_traffic",
    "paywall_traffic",
    "he_traffic",
    "non_he_traffic",
    "untagged_he",
    "jazzcash_paywall_traffic",
    "mpin_count",
    "success_count",
    "failure_count",
    "failure_reasons",
    "insufficient_balance_count",
    ...platformKeys.map((key) => `platform_${key}`),
    "total_sub",
  ];
  const lines = [header.join(",")];
  for (const day of report.daily) {
    const reasons =
      day.ops.failureReasons.length === 0
        ? "(none)"
        : day.ops.failureReasons.map((row) => `${row.reason} (${row.count})`).join("; ");
    lines.push(
      [
        csvCell(day.date),
        csvCell(day.ops.landingTraffic),
        csvCell(day.ops.paywallTraffic),
        csvCell(day.ops.heTraffic),
        csvCell(day.ops.nonHeTraffic),
        csvCell(day.ops.untaggedNetworkTraffic),
        csvCell(day.ops.jazzcashPaywallTraffic),
        csvCell(day.ops.mpinCount),
        csvCell(day.ops.successCount),
        csvCell(day.ops.failureCount),
        csvCell(reasons),
        csvCell(day.ops.insufficientBalanceCount),
        ...platformKeys.map((key) => csvCell(day.byPlatform[key] ?? 0)),
        csvCell(day.subscriptions),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Overall admin report email (all traffic). TikTok client report is a separate email. */
export function buildCampaignDailyReportEmail(
  report: CampaignAttributionReport,
  reportDate: string,
): Readonly<{
  subject: string;
  text: string;
  html: string;
  csv: string;
  workbookXml: string;
}> {
  const rangeLabel = `${report.effectiveRange.from.slice(0, 10)} → ${report.effectiveRange.to.slice(0, 10)}`;
  const subject = `SkillUp campaign overall daily report — ${reportDate} (PKT)`;

  const basicLines = report.basic.map(
    (row) =>
      `${row.date} | ${label(row.platform)} | ${label(row.package)} | ${label(row.parameter)} | ${row.subscriptions}`,
  );

  const dailyLines = report.daily.map((row) => {
    const platforms = Object.entries(row.byPlatform)
      .map(([key, count]) => `${label(key)}=${count}`)
      .join(", ");
    return `${row.date}: landing=${row.ops.landingTraffic} paywall=${row.ops.paywallTraffic} HE=${row.ops.heTraffic} NONHE=${row.ops.nonHeTraffic} untagged=${row.ops.untaggedNetworkTraffic} jazzcash=${row.ops.jazzcashPaywallTraffic} mpin=${row.ops.mpinCount} success(wallet-link)=${row.ops.successCount} fail(wallet-link)=${row.ops.failureCount} insufficient_balance=${row.ops.insufficientBalanceCount} | Total Sub=${row.subscriptions} | platforms: ${platforms || "—"}`;
  });

  const detailedPlatformLines = report.detailed.platformByParameter.map(
    (row) =>
      `${row.date} | ${label(row.platform)} | ${label(row.parameter)} | ${row.subscriptions}`,
  );
  const detailedPackageLines = report.detailed.packageByParameter.map(
    (row) => `${row.date} | ${label(row.package)} | ${label(row.parameter)} | ${row.subscriptions}`,
  );

  const text = [
    `SkillUp campaign overall daily report (${PREMIUM_REPORT_TIMEZONE})`,
    `Send day (PKT): ${reportDate}`,
    `Range: ${rangeLabel}`,
    `Total Sub (wallet-link Success): ${report.totals.subscriptions}`,
    "",
    "Basic View — Platform | Plan ID | Parameter | Total Sub",
    ...(basicLines.length > 0 ? basicLines : ["(no rows)"]),
    "",
    "Daily report (ops + attribution, all traffic)",
    ...(dailyLines.length > 0 ? dailyLines : ["(no rows)"]),
    "",
    "Detailed view — Platform × Parameter",
    ...(detailedPlatformLines.length > 0 ? detailedPlatformLines : ["(no rows)"]),
    "",
    "Detailed view — Plan × Parameter",
    ...(detailedPackageLines.length > 0 ? detailedPackageLines : ["(no rows)"]),
    "",
    "Attachment: overall admin workbook (.xls + .csv). TikTok paid-campaign report is sent as a separate email.",
    "Total Sub / Success = successful JazzCash wallet link (Rs. 0). Insufficient balance is payment failure, not wallet-link failure.",
  ].join("\n");

  const basicRowsHtml =
    report.basic.length === 0
      ? "<tr><td colspan='5'>(no rows)</td></tr>"
      : report.basic
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(label(row.platform))}</td><td>${escapeHtml(label(row.package))}</td><td>${escapeHtml(label(row.parameter))}</td><td>${row.subscriptions}</td></tr>`,
          )
          .join("");

  const dailyRowsHtml =
    report.daily.length === 0
      ? "<tr><td colspan='12'>(no rows)</td></tr>"
      : report.daily
          .map((row) => {
            const reasons =
              row.ops.failureReasons.length === 0
                ? "(none)"
                : row.ops.failureReasons.map((item) => `${item.reason} (${item.count})`).join("; ");
            return `<tr><td>${escapeHtml(row.date)}</td><td>${row.ops.landingTraffic}</td><td>${row.ops.paywallTraffic}</td><td>${row.ops.heTraffic}</td><td>${row.ops.nonHeTraffic}</td><td>${row.ops.jazzcashPaywallTraffic}</td><td>${row.ops.mpinCount}</td><td>${row.ops.successCount}</td><td>${row.ops.failureCount}</td><td>${escapeHtml(reasons)}</td><td>${row.ops.insufficientBalanceCount}</td><td>${row.subscriptions}</td></tr>`;
          })
          .join("");

  const platformRowsHtml =
    report.detailed.platformByParameter.length === 0
      ? "<tr><td colspan='4'>(no rows)</td></tr>"
      : report.detailed.platformByParameter
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(label(row.platform))}</td><td>${escapeHtml(label(row.parameter))}</td><td>${row.subscriptions}</td></tr>`,
          )
          .join("");

  const packageRowsHtml =
    report.detailed.packageByParameter.length === 0
      ? "<tr><td colspan='4'>(no rows)</td></tr>"
      : report.detailed.packageByParameter
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(label(row.package))}</td><td>${escapeHtml(label(row.parameter))}</td><td>${row.subscriptions}</td></tr>`,
          )
          .join("");

  const html = [
    '<div style="font-family:Arial,sans-serif;color:#0f172a;max-width:960px">',
    `<h1 style="font-size:20px">SkillUp campaign overall daily report</h1>`,
    `<p>Send day (PKT): <strong>${escapeHtml(reportDate)}</strong><br/>Range: ${escapeHtml(rangeLabel)}<br/>Total Sub (wallet-link Success): <strong>${report.totals.subscriptions}</strong></p>`,
    '<h2 style="font-size:16px">Basic View</h2>',
    "<table border='1' cellpadding='6' cellspacing='0' style='border-collapse:collapse;width:100%;font-size:12px'><thead><tr><th>Date</th><th>Platform</th><th>Plan ID</th><th>Parameter</th><th>Total Sub</th></tr></thead>",
    `<tbody>${basicRowsHtml}</tbody></table>`,
    '<h2 style="font-size:16px">Daily report (ops + attribution)</h2>',
    "<table border='1' cellpadding='6' cellspacing='0' style='border-collapse:collapse;width:100%;font-size:12px'><thead><tr><th>Date</th><th>Landing</th><th>Paywall</th><th>HE</th><th>NON HE</th><th>JazzCash</th><th>MPIN</th><th>Success</th><th>Failure</th><th>Failure reasons</th><th>Insufficient balance</th><th>Total Sub</th></tr></thead>",
    `<tbody>${dailyRowsHtml}</tbody></table>`,
    '<h2 style="font-size:16px">Detailed view — Platform × Parameter</h2>',
    "<table border='1' cellpadding='6' cellspacing='0' style='border-collapse:collapse;width:100%'><thead><tr><th>Date</th><th>Platform</th><th>Parameter</th><th>Total</th></tr></thead>",
    `<tbody>${platformRowsHtml}</tbody></table>`,
    '<h2 style="font-size:16px">Detailed view — Plan × Parameter</h2>',
    "<table border='1' cellpadding='6' cellspacing='0' style='border-collapse:collapse;width:100%'><thead><tr><th>Date</th><th>Plan ID</th><th>Parameter</th><th>Total</th></tr></thead>",
    `<tbody>${packageRowsHtml}</tbody></table>`,
    "<p style='color:#64748b;font-size:12px'>Overall workbook matches admin (all traffic). Total Sub / Success = wallet-link completed at Rs. 0. TikTok paid-campaign Excel is a separate email.</p>",
    "</div>",
  ].join("");

  return {
    subject,
    text,
    html,
    csv: buildCampaignDailyReportCsv(report),
    workbookXml: buildCampaignDailyReportWorkbookXml(report),
  };
}

async function alreadySentForDate(
  pool: DatabaseClient["pool"],
  reportDate: string,
): Promise<boolean> {
  const result = await pool.query<{ exists: boolean }>(
    `select exists(
       select 1
         from privileged_audit_events
        where action = $1
          and result = 'succeeded'
          and metadata->>'reportDate' = $2
     ) as exists`,
    [CAMPAIGN_DAILY_REPORT_EMAIL_ACTION, reportDate],
  );
  return Boolean(result.rows[0]?.exists);
}

async function recordSend(
  pool: DatabaseClient["pool"],
  input: Readonly<{
    reportDate: string;
    recipient: string;
    releaseSha: string;
    subscriptions: number;
  }>,
): Promise<void> {
  await pool.query(
    `insert into privileged_audit_events (
       actor_user_id, actor_role, action, target_type, target_id, result,
       reason, correlation_id, release_sha, metadata
     ) values (
       null, 'maintenance', $1, 'campaign_report', $2, 'succeeded',
       $3, $4, $5, $6::jsonb
     )`,
    [
      CAMPAIGN_DAILY_REPORT_EMAIL_ACTION,
      input.reportDate,
      "Overall campaign daily report emailed at/after 06:00 Asia/Karachi",
      randomUUID(),
      input.releaseSha,
      JSON.stringify({
        reportDate: input.reportDate,
        recipient: input.recipient,
        subscriptions: input.subscriptions,
        timezone: PREMIUM_REPORT_TIMEZONE,
      }),
    ],
  );
}

/** Comma-joined recipient list for nodemailer `to`, or null when none apply. */
export function resolveCampaignDailyReportRecipient(config: ApiConfig): string | null {
  const configured = parseCampaignDailyReportRecipients(config.CAMPAIGN_DAILY_REPORT_TO);
  if (configured.length > 0) return configured.join(", ");
  if (config.APP_ENV === "staging" || config.APP_ENV === "production") {
    return [...DEFAULT_RECIPIENTS].join(", ");
  }
  return null;
}

export function createCampaignDailyReportEmailTask(
  options: Readonly<{
    pool: DatabaseClient["pool"];
    config: ApiConfig;
    mailer?: CampaignDailyReportMailer;
    now?: () => Date;
  }>,
): () => Promise<Readonly<{ status: string; reportDate?: string }>> {
  const now = options.now ?? (() => new Date());
  const hourPkt = options.config.CAMPAIGN_DAILY_REPORT_HOUR_PKT ?? 6;

  return async () => {
    const recipient = resolveCampaignDailyReportRecipient(options.config);
    if (!recipient) {
      return { status: "skipped_no_recipient" };
    }
    if (options.config.EMAIL_PROVIDER !== "smtp") {
      return { status: "skipped_email_disabled" };
    }

    const instant = now();
    if (!shouldSendCampaignDailyReport(instant, { hourPkt })) {
      return { status: "skipped_before_send_hour" };
    }

    const reportDate = karachiCalendarDate(instant);
    if (await alreadySentForDate(options.pool, reportDate)) {
      return { status: "skipped_already_sent", reportDate };
    }

    const query = PremiumReportQuerySchema.parse({
      preset: "yesterday",
      aggregation: "daily",
    });
    const report = await loadCampaignAttributionReport(options.pool, query, instant);
    const message = buildCampaignDailyReportEmail(report, reportDate);
    const from = options.config.EMAIL_FROM;
    if (!from) {
      throw new Error("EMAIL_FROM is required to send the campaign daily report.");
    }

    const mailer: CampaignDailyReportMailer =
      options.mailer ??
      ({
        sendMail: (payload) =>
          (createSmtpTransport(options.config) as Transporter).sendMail({
            ...payload,
            attachments: payload.attachments?.map((attachment) => ({ ...attachment })),
          }),
      } satisfies CampaignDailyReportMailer);

    await mailer.sendMail({
      from,
      to: recipient,
      subject: message.subject,
      text: message.text,
      html: message.html,
      attachments: [
        {
          filename: `skillup-campaign-overall-daily-${reportDate}.xls`,
          content: message.workbookXml,
          contentType: "application/vnd.ms-excel; charset=utf-8",
        },
        {
          filename: `skillup-campaign-overall-daily-${reportDate}.csv`,
          content: message.csv,
          contentType: "text/csv; charset=utf-8",
        },
      ],
    });

    await recordSend(options.pool, {
      reportDate,
      recipient,
      releaseSha: options.config.RELEASE_SHA,
      subscriptions: report.totals.subscriptions,
    });

    return { status: "sent", reportDate };
  };
}
