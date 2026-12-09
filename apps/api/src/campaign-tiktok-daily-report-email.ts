import { randomUUID } from "node:crypto";

import type { DatabaseClient } from "@skillup/database";
import type { Transporter } from "nodemailer";

import type { CampaignDailyReportMailer } from "./campaign-daily-report-email.js";
import {
  karachiCalendarDate,
  parseCampaignDailyReportRecipients,
  shouldSendCampaignDailyReport,
} from "./campaign-daily-report-email.js";
import {
  buildTikTokClientDailyReportCsv,
  buildTikTokClientDailyReportWorkbookXml,
} from "./campaign-tiktok-client-daily-report.js";
import type { ApiConfig } from "./config.js";
import { createSmtpTransport } from "./email-delivery.js";
import { loadCampaignAttributionReport } from "./premium-campaign-attribution-report.js";
import { PREMIUM_REPORT_TIMEZONE, PremiumReportQuerySchema } from "./premium-reporting-contract.js";

export const CAMPAIGN_TIKTOK_DAILY_REPORT_EMAIL_ACTION = "campaign.tiktok_daily_report_email";

const DEFAULT_TIKTOK_RECIPIENTS = ["fatima@digisphere.com.pk", "moizkhalid2000@gmail.com"] as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Comma-joined TikTok client report recipients, or null when none apply. */
export function resolveCampaignTikTokReportRecipient(config: ApiConfig): string | null {
  const configured = parseCampaignDailyReportRecipients(config.CAMPAIGN_TIKTOK_REPORT_TO);
  if (configured.length > 0) return configured.join(", ");
  if (config.APP_ENV === "staging" || config.APP_ENV === "production") {
    return [...DEFAULT_TIKTOK_RECIPIENTS].join(", ");
  }
  return null;
}

export function buildCampaignTikTokDailyReportEmail(
  reportDate: string,
  tiktokPaidOps: Parameters<typeof buildTikTokClientDailyReportWorkbookXml>[0],
): Readonly<{
  subject: string;
  text: string;
  html: string;
  csv: string;
  workbookXml: string;
}> {
  const subject = `SkillUp TikTok Campaign daily report — ${reportDate} (PKT)`;
  const rows = tiktokPaidOps.map((ops) => {
    const reasons =
      ops.failureReasons.length === 0
        ? "(none)"
        : ops.failureReasons.map((row) => `${row.reason} (${row.count})`).join("; ");
    return `${ops.date}: landing=${ops.landingTraffic} HE=${ops.heTraffic} NONHE=${ops.nonHeTraffic} jazzcash=${ops.jazzcashPaywallTraffic} mpin=${ops.mpinCount} success=${ops.successCount} fail=${ops.failureCount} reasons=${reasons}`;
  });

  const text = [
    `SkillUp TikTok Campaign daily report (${PREMIUM_REPORT_TIMEZONE})`,
    `Send day (PKT): ${reportDate}`,
    "Paid TikTok clicks only (non-empty ttclid). Direct URL / internal test traffic excluded.",
    "Success = JazzCash wallet link at Rs. 0.",
    "",
    ...(rows.length > 0 ? rows : ["(no rows)"]),
    "",
    "Single-sheet Excel + CSV attached.",
  ].join("\n");

  const tableRows =
    tiktokPaidOps.length === 0
      ? "<tr><td colspan='9'>(no rows)</td></tr>"
      : tiktokPaidOps
          .map((ops) => {
            const reasons =
              ops.failureReasons.length === 0
                ? "(none)"
                : ops.failureReasons.map((row) => `${row.reason} (${row.count})`).join("; ");
            return `<tr><td>${escapeHtml(ops.date)}</td><td>${ops.landingTraffic}</td><td>${ops.heTraffic}</td><td>${ops.nonHeTraffic}</td><td>${ops.jazzcashPaywallTraffic}</td><td>${ops.mpinCount}</td><td>${ops.successCount}</td><td>${ops.failureCount}</td><td>${escapeHtml(reasons)}</td></tr>`;
          })
          .join("");

  const html = [
    '<div style="font-family:Arial,sans-serif;color:#0f172a;max-width:960px">',
    `<h1 style="font-size:20px">SkillUp TikTok Campaign daily report</h1>`,
    `<p>Send day (PKT): <strong>${escapeHtml(reportDate)}</strong><br/>Paid clicks only (<code>ttclid</code>). Success = wallet link at Rs. 0.</p>`,
    "<table border='1' cellpadding='6' cellspacing='0' style='border-collapse:collapse;width:100%;font-size:12px'><thead><tr><th>Date</th><th>Traffic on Landing Page</th><th>HE Traffic</th><th>Non-HE Traffic</th><th>Traffic on JazzCash Paywall</th><th>MPIN Count</th><th>Success Count</th><th>Failure Count</th><th>Failure Reasons</th></tr></thead>",
    `<tbody>${tableRows}</tbody></table>`,
    "<p style='color:#64748b;font-size:12px'>Single-sheet Excel attached. Direct URL visits and internal testing are excluded.</p>",
    "</div>",
  ].join("");

  return {
    subject,
    text,
    html,
    csv: buildTikTokClientDailyReportCsv(tiktokPaidOps),
    workbookXml: buildTikTokClientDailyReportWorkbookXml(tiktokPaidOps),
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
    [CAMPAIGN_TIKTOK_DAILY_REPORT_EMAIL_ACTION, reportDate],
  );
  return Boolean(result.rows[0]?.exists);
}

async function recordSend(
  pool: DatabaseClient["pool"],
  input: Readonly<{
    reportDate: string;
    recipient: string;
    releaseSha: string;
    landingTraffic: number;
    successCount: number;
  }>,
): Promise<void> {
  await pool.query(
    `insert into privileged_audit_events (
       actor_user_id, actor_role, action, target_type, target_id, result,
       reason, correlation_id, release_sha, metadata
     ) values (
       null, 'maintenance', $1, 'campaign_tiktok_report', $2, 'succeeded',
       $3, $4, $5, $6::jsonb
     )`,
    [
      CAMPAIGN_TIKTOK_DAILY_REPORT_EMAIL_ACTION,
      input.reportDate,
      "TikTok paid-campaign daily report emailed at/after 06:00 Asia/Karachi",
      randomUUID(),
      input.releaseSha,
      JSON.stringify({
        reportDate: input.reportDate,
        recipient: input.recipient,
        landingTraffic: input.landingTraffic,
        successCount: input.successCount,
        timezone: PREMIUM_REPORT_TIMEZONE,
      }),
    ],
  );
}

export function createCampaignTikTokDailyReportEmailTask(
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
    const recipient = resolveCampaignTikTokReportRecipient(options.config);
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
    const tiktokPaidOps = report.daily.map((row) => row.tiktokPaidOps);
    const message = buildCampaignTikTokDailyReportEmail(reportDate, tiktokPaidOps);
    const from = options.config.EMAIL_FROM;
    if (!from) {
      throw new Error("EMAIL_FROM is required to send the TikTok campaign daily report.");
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
          filename: `skillup-tiktok-client-daily-${reportDate}.xls`,
          content: message.workbookXml,
          contentType: "application/vnd.ms-excel; charset=utf-8",
        },
        {
          filename: `skillup-tiktok-client-daily-${reportDate}.csv`,
          content: message.csv,
          contentType: "text/csv; charset=utf-8",
        },
      ],
    });

    const landingTraffic = tiktokPaidOps.reduce((sum, row) => sum + row.landingTraffic, 0);
    const successCount = tiktokPaidOps.reduce((sum, row) => sum + row.successCount, 0);
    await recordSend(options.pool, {
      reportDate,
      recipient,
      releaseSha: options.config.RELEASE_SHA,
      landingTraffic,
      successCount,
    });

    return { status: "sent", reportDate };
  };
}
