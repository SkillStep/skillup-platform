import { describe, expect, it, vi } from "vitest";

import {
  buildCampaignBasicDetailedDailyEmail,
  buildCampaignOpsAttributionDailyEmail,
  createCampaignDailyReportEmailTask,
  karachiCalendarDate,
  resolveCampaignDailyReportRecipient,
  shouldSendCampaignDailyReport,
} from "./campaign-daily-report-email.js";
import type { ApiConfig } from "./config.js";
import type { CampaignAttributionReport } from "./premium-campaign-attribution-report.js";

const sampleOps = {
  date: "2026-10-14",
  landingTraffic: 40,
  paywallTraffic: 38,
  heTraffic: 25,
  nonHeTraffic: 10,
  untaggedNetworkTraffic: 5,
  jazzcashPaywallTraffic: 18,
  mpinCount: 12,
  successCount: 3,
  failureCount: 2,
  failureReasons: [{ reason: "Incorrect MPIN", count: 2 }],
  insufficientBalanceCount: 4,
  trafficFilter: "all" as const,
};

const sampleTikTokOps = {
  ...sampleOps,
  landingTraffic: 22,
  paywallTraffic: 22,
  heTraffic: 15,
  nonHeTraffic: 5,
  untaggedNetworkTraffic: 2,
  jazzcashPaywallTraffic: 10,
  mpinCount: 8,
  successCount: 2,
  failureCount: 1,
  failureReasons: [{ reason: "Incorrect MPIN", count: 1 }],
  insufficientBalanceCount: 1,
  trafficFilter: "tiktok_paid" as const,
};

const sampleReport: CampaignAttributionReport = {
  reportSchemaVersion: "premium-campaign-attribution.v4",
  timezone: "Asia/Karachi",
  effectiveRange: {
    from: "2026-10-13T19:00:00.000Z",
    to: "2026-10-14T19:00:00.000Z",
    preset: "yesterday",
  },
  aggregation: "daily",
  totals: { subscriptions: 3, amountMinor: 1797 },
  basic: [
    {
      date: "2026-10-14",
      platform: "T",
      package: "2",
      parameter: "20percentoff",
      subscriptions: 2,
      amountMinor: 1198,
    },
  ],
  detailed: {
    platformByParameter: [
      {
        date: "2026-10-14",
        platform: "T",
        parameter: "20percentoff",
        subscriptions: 2,
        amountMinor: 1198,
      },
    ],
    packageByParameter: [
      {
        date: "2026-10-14",
        package: "2",
        parameter: "20percentoff",
        subscriptions: 2,
        amountMinor: 1198,
      },
    ],
  },
  daily: [
    {
      date: "2026-10-14",
      subscriptions: 3,
      amountMinor: 1797,
      byPlatform: { T: 2, none: 1 },
      byPackage: { "2": 2, none: 1 },
      byParameter: { "20percentoff": 2, none: 1 },
      ops: sampleOps,
      tiktokPaidOps: sampleTikTokOps,
    },
  ],
  exportRows: [],
};

function baseConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    APP_ENV: "staging",
    API_HOST: "127.0.0.1",
    API_PORT: 3001,
    PUBLIC_APP_URL: "https://skillupshop.codistan.org",
    DATABASE_URL: "postgresql://skillup:skillup@127.0.0.1:5432/skillup",
    DATABASE_MAX_CONNECTIONS: 10,
    SESSION_COOKIE_NAME: "skillup_session",
    SESSION_SECRET: "test-session-secret-at-least-32-chars",
    SESSION_IDLE_MINUTES: 60,
    SESSION_ABSOLUTE_HOURS: 168,
    AUTH_CHALLENGE_MINUTES: 10,
    EMAIL_PROVIDER: "smtp",
    EMAIL_FROM: "no-reply@skillup.example",
    SMTP_HOST: "smtp.skillup.example",
    SMTP_PORT: 587,
    SMTP_SECURE: false,
    SMTP_REQUIRE_TLS: true,
    SMTP_USERNAME: "smtp-user",
    SMTP_PASSWORD: "smtp-pass",
    SMS_PROVIDER: "disabled",
    FEATURE_PREMIUM_ENABLED: true,
    FEATURE_PAYMENT_SERVICE_ENABLED: false,
    FEATURE_JAZZCASH_ENABLED: false,
    JAZZCASH_MODE: "disabled",
    JAZZCASH_VERSION: "1.1",
    JAZZCASH_TXN_TYPE: "MWALLET",
    JAZZCASH_BANK_ID: "",
    JAZZCASH_PRODUCT_ID: "",
    JAZZCASH_CHECKOUT_MINUTES: 15,
    PREMIUM_JAZZCASH_V11_CHECKOUT: false,
    PREMIUM_CHECKOUT_BYPASS: false,
    RELEASE_SHA: "test-sha",
    RELEASE_PIPELINE_ID: "test",
    RELEASE_ARTIFACT_REF: "test",
    RELEASE_IMAGE_DIGEST: "test",
    ROLLBACK_ARTIFACT_REF: "unknown",
    LOG_LEVEL: "silent",
    CAMPAIGN_DAILY_REPORT_TO: "m.abdullah73111@gmail.com",
    CAMPAIGN_DAILY_REPORT_HOUR_PKT: 6,
    ...overrides,
  } as ApiConfig;
}

describe("campaign daily report schedule (Asia/Karachi)", () => {
  it("detects Karachi calendar date and send window", () => {
    // 2026-10-14 00:30 UTC = 05:30 PKT → before 06:00
    const before = new Date("2026-10-14T00:30:00.000Z");
    expect(karachiCalendarDate(before)).toBe("2026-10-14");
    expect(shouldSendCampaignDailyReport(before, { hourPkt: 6 })).toBe(false);

    // 2026-10-14 01:00 UTC = 06:00 PKT
    const atSix = new Date("2026-10-14T01:00:00.000Z");
    expect(shouldSendCampaignDailyReport(atSix, { hourPkt: 6 })).toBe(true);

    // 2026-10-14 10:00 UTC = 15:00 PKT → still eligible for same-day catch-up
    const afternoon = new Date("2026-10-14T10:00:00.000Z");
    expect(shouldSendCampaignDailyReport(afternoon, { hourPkt: 6 })).toBe(true);
  });
});

describe("campaign daily report email content", () => {
  it("splits Ops+Attribution and Basic+Detailed into separate emails", () => {
    const ops = buildCampaignOpsAttributionDailyEmail(sampleReport, "2026-10-15");
    expect(ops.subject).toContain("Ops + Attribution");
    expect(ops.subject).toContain("2026-10-15");
    expect(ops.text).toContain("landing=40");
    expect(ops.text).toContain("success(wallet-link)=3");
    expect(ops.text).toContain("insufficient_balance=4");
    expect(ops.text).toContain("separate email");
    expect(ops.text).not.toContain("Basic View — Platform");
    expect(ops.html).toContain("Daily report (ops + attribution)");
    expect(ops.html).not.toContain(">Basic View<");
    expect(ops.csv).toContain("landing_traffic");
    expect(ops.workbookXml).toContain("Ops + Attribution");
    expect(ops.workbookXml).toContain("Traffic on landing page");
    expect(ops.workbookXml).not.toContain("Basic View");

    const basic = buildCampaignBasicDetailedDailyEmail(sampleReport, "2026-10-15");
    expect(basic.subject).toContain("Basic + Detailed");
    expect(basic.text).toContain("Basic View — Platform | Plan ID | Parameter | Total Sub");
    expect(basic.text).toContain("Detailed view — Platform × Parameter");
    expect(basic.text).toContain("2026-10-14 | T | 20percentoff | 2");
    expect(basic.text).not.toContain("landing=40");
    expect(basic.html).toContain("Basic View");
    expect(basic.html).not.toContain("<th>Landing</th>");
    expect(basic.csv).toContain("basic,");
    expect(basic.workbookXml).toContain("Basic View");
    expect(basic.workbookXml).toContain("Detailed Platform");
    expect(basic.workbookXml).not.toContain("Traffic on landing page");
  });
});

describe("resolveCampaignDailyReportRecipient", () => {
  it("uses configured recipient(s) and defaults on staging/production", () => {
    expect(resolveCampaignDailyReportRecipient(baseConfig())).toBe("m.abdullah73111@gmail.com");
    expect(
      resolveCampaignDailyReportRecipient(
        baseConfig({
          CAMPAIGN_DAILY_REPORT_TO: "m.abdullah73111@gmail.com, moizkhalid2000@gmail.com",
        }),
      ),
    ).toBe("m.abdullah73111@gmail.com, moizkhalid2000@gmail.com");
    expect(
      resolveCampaignDailyReportRecipient(
        baseConfig({ CAMPAIGN_DAILY_REPORT_TO: undefined, APP_ENV: "staging" }),
      ),
    ).toBe("m.abdullah73111@gmail.com, moizkhalid2000@gmail.com, fatima@digisphere.com.pk");
    expect(
      resolveCampaignDailyReportRecipient(
        baseConfig({ CAMPAIGN_DAILY_REPORT_TO: undefined, APP_ENV: "local" }),
      ),
    ).toBeNull();
  });
});

describe("createCampaignDailyReportEmailTask", () => {
  it("skips before send hour; sends both split emails after 06:00 PKT", async () => {
    type MailPayload = Readonly<{
      to: string;
      subject: string;
    }>;
    const sent: MailPayload[] = [];
    const sendMail = vi.fn(async (message: MailPayload) => {
      sent.push(message);
      return { messageId: "1" };
    });
    const sentActions = new Set<string>();
    const pool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes("exists(")) {
          const action = String(params?.[0] ?? "");
          return { rows: [{ exists: sentActions.has(`${action}:${params?.[1] ?? ""}`) }] };
        }
        if (sql.includes("insert into privileged_audit_events")) {
          const action = String(params?.[0] ?? "");
          const meta = JSON.parse(String(params?.[5] ?? "{}")) as { reportDate?: string };
          sentActions.add(`${action}:${meta.reportDate ?? ""}`);
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };

    const task = createCampaignDailyReportEmailTask({
      pool: pool as never,
      config: baseConfig(),
      mailer: { sendMail },
      now: () => new Date("2026-10-14T00:30:00.000Z"),
    });
    expect(await task()).toEqual({ status: "skipped_before_send_hour" });
    expect(sendMail).not.toHaveBeenCalled();

    const afterSix = createCampaignDailyReportEmailTask({
      pool: pool as never,
      config: baseConfig(),
      mailer: { sendMail },
      now: () => new Date("2026-10-14T01:05:00.000Z"),
    });
    const first = await afterSix();
    expect(first.status).toBe("sent");
    expect(first.reportDate).toBe("2026-10-14");
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(sent[0]?.to).toBe("m.abdullah73111@gmail.com");
    expect(sent.some((row) => row.subject.includes("Ops + Attribution"))).toBe(true);
    expect(sent.some((row) => row.subject.includes("Basic + Detailed"))).toBe(true);

    expect(await afterSix()).toEqual({
      status: "skipped_already_sent",
      reportDate: "2026-10-14",
    });
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});
