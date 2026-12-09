import { describe, expect, it, vi } from "vitest";
import type { CampaignOpsDailyMetrics } from "./campaign-ops-daily-metrics.js";
import {
  buildCampaignTikTokDailyReportEmail,
  createCampaignTikTokDailyReportEmailTask,
  resolveCampaignTikTokReportRecipient,
} from "./campaign-tiktok-daily-report-email.js";
import type { ApiConfig } from "./config.js";

const sampleOps: CampaignOpsDailyMetrics = {
  date: "2026-10-14",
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
  insufficientBalanceCount: 3,
  trafficFilter: "tiktok_paid",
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
    CAMPAIGN_DAILY_REPORT_HOUR_PKT: 6,
    ...overrides,
  } as ApiConfig;
}

describe("TikTok campaign daily report email", () => {
  it("defaults recipients to Fatima and Moiz on staging", () => {
    expect(resolveCampaignTikTokReportRecipient(baseConfig())).toBe(
      "fatima@digisphere.com.pk, moizkhalid2000@gmail.com",
    );
  });

  it("builds a TikTok-only single-sheet message", () => {
    const message = buildCampaignTikTokDailyReportEmail("2026-10-15", [sampleOps]);
    expect(message.subject).toContain("TikTok Campaign");
    expect(message.text).toContain("ttclid");
    expect(message.html).toContain("Traffic on Landing Page");
    expect(message.workbookXml).toContain("TikTok Daily");
    expect(message.csv).toContain("22,15,5,10,8,2,1");
  });

  it("sends TikTok email separately after 06:00 PKT", async () => {
    type MailPayload = Readonly<{
      to: string;
      subject: string;
      attachments?: readonly Readonly<{ filename: string }>[];
    }>;
    const sent: MailPayload[] = [];
    const sendMail = vi.fn(async (message: MailPayload) => {
      sent.push(message);
      return { messageId: "tt-1" };
    });
    const queries: unknown[][] = [];
    const pool = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        queries.push([sql, params]);
        if (sql.includes("exists(")) {
          const already =
            queries.filter((entry) => String(entry[0]).includes("exists(")).length > 1;
          return { rows: [{ exists: already }] };
        }
        if (sql.includes("insert into privileged_audit_events")) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };

    const before = createCampaignTikTokDailyReportEmailTask({
      pool: pool as never,
      config: baseConfig(),
      mailer: { sendMail },
      now: () => new Date("2026-10-14T00:30:00.000Z"),
    });
    expect(await before()).toEqual({ status: "skipped_before_send_hour" });

    const afterSix = createCampaignTikTokDailyReportEmailTask({
      pool: pool as never,
      config: baseConfig(),
      mailer: { sendMail },
      now: () => new Date("2026-10-14T01:05:00.000Z"),
    });
    expect(await afterSix()).toEqual({ status: "sent", reportDate: "2026-10-14" });
    expect(sendMail).toHaveBeenCalledOnce();
    expect(sent[0]?.to).toContain("fatima@digisphere.com.pk");
    expect(sent[0]?.to).toContain("moizkhalid2000@gmail.com");
    expect(sent[0]?.subject).toContain("TikTok Campaign");
    expect(sent[0]?.attachments?.[0]?.filename).toMatch(/skillup-tiktok-client-daily-.*\.xls$/);
  });
});
