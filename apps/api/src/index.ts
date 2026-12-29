import { createDatabaseClient } from "@skillup/database";

import { createAccountLifecycleService } from "./account-lifecycle-service.js";
import { createAdminService } from "./admin.js";
import { registerAdminCampaignRoutes } from "./admin-campaign-routes.js";
import { createAdminCampaignService } from "./admin-campaign-service.js";
import { createAiJobService, registerAiJobRoutes } from "./ai-job-service.js";
import { createAiJobStatusService, registerAiJobStatusRoutes } from "./ai-job-status.js";
import { createAnalyticsService } from "./analytics-service.js";
import { buildApi } from "./app.js";
import { registerV2StagingPilot } from "./v2-staging-pilot.js";
import { createExpansionService, registerExpansionRoutes } from "./v2-expansion-service.js";
import { createAuthService } from "./auth.js";
import { createCapabilityService } from "./capabilities.js";
import { createCertificateService, registerCertificateRoutes } from "./certificates.js";
import { createCommercialService } from "./commercial.js";
import { createCommercialAutomationService } from "./commercial-automation.js";
import { isJazzCashV11CheckoutEnabled, readApiConfig } from "./config.js";
import {
  createContentOperationsService,
  registerContentOperationsRoutes,
} from "./content-operations.js";
import {
  createPublishedCourseCatalogService,
  registerPublishedCourseCatalogRoutes,
} from "./course-catalog.js";
import { createConfiguredAuthCodeDelivery } from "./email-delivery.js";
import { createExternalBillingService, registerExternalBillingRoutes } from "./external-billing.js";
import { createExternalPaymentClient } from "./external-payment-client.js";
import { createGameplayService } from "./gameplay.js";
import { resolveJazzCashCpsClient } from "./jazzcash-cps.js";
import { postJazzCashIpn } from "./jazzcash-ipn-forward.js";
import { createJazzCashV11BillingService } from "./jazzcash-v11-billing.js";
import { registerLandingCampaignRoutes } from "./landing-campaign-routes.js";
import { createLandingCampaignService } from "./landing-campaign-service.js";
import { createMaintenanceRunner } from "./maintenance.js";
import {
  createPaymentOperationsService,
  registerPaymentOperationsRoutes,
} from "./payment-operations.js";
import { registerPremiumFunnelEventRoutes } from "./premium-funnel-events.js";
import { createPremiumMembershipService } from "./premium-membership-service.js";
import { registerPremiumReportingRoutes } from "./premium-reporting-routes.js";
import { createPremiumReportingService } from "./premium-reporting-service.js";
import { createProgressService } from "./progress.js";
import { createRecommendationService, registerRecommendationRoutes } from "./recommendations.js";

const config = readApiConfig();
const database = createDatabaseClient({
  connectionString: config.DATABASE_URL,
  maxConnections: config.DATABASE_MAX_CONNECTIONS,
  applicationName: "skillup-api",
});
const authService = createAuthService({
  pool: database.pool,
  secret: config.SESSION_SECRET,
  challengeMinutes: config.AUTH_CHALLENGE_MINUTES,
  sessionIdleMinutes: config.SESSION_IDLE_MINUTES,
  sessionAbsoluteHours: config.SESSION_ABSOLUTE_HOURS,
  delivery: createConfiguredAuthCodeDelivery(config),
  appEnv: config.APP_ENV,
});

const gameplayService = createGameplayService({ pool: database.pool });
const progressService = createProgressService({ pool: database.pool });
const jazzCashCps = resolveJazzCashCpsClient(config);
const commercialService = createCommercialService({
  pool: database.pool,
  config,
  ...(jazzCashCps ? { jazzCashCps } : {}),
});
const jazzCashV11BillingService = isJazzCashV11CheckoutEnabled(config)
  ? createJazzCashV11BillingService({
      pool: database.pool,
      config,
      commercialService,
    })
  : undefined;
const commercialAutomationService = createCommercialAutomationService({
  pool: database.pool,
  jazzCashCps,
});
const externalPaymentClient = config.FEATURE_PAYMENT_SERVICE_ENABLED
  ? createExternalPaymentClient(config)
  : undefined;
const externalBilling = externalPaymentClient
  ? createExternalBillingService({
      pool: database.pool,
      config,
      client: externalPaymentClient,
    })
  : undefined;
const adminService = createAdminService({
  pool: database.pool,
  releaseSha: config.RELEASE_SHA,
});
const capabilityService = createCapabilityService({ pool: database.pool });
const accountLifecycleService = createAccountLifecycleService({
  pool: database.pool,
  sessionSecret: config.SESSION_SECRET,
});
const analyticsService = createAnalyticsService({
  pool: database.pool,
  environment: config.APP_ENV,
  releaseSha: config.RELEASE_SHA,
});
const premiumReportingService = createPremiumReportingService({
  pool: database.pool,
  adminService,
});
const premiumMembershipService = createPremiumMembershipService({
  pool: database.pool,
  adminService,
});
const paymentOperationsService = createPaymentOperationsService({
  pool: database.pool,
  adminService,
});
const app = buildApi({
  config,
  readiness: database.ping,
  authService,
  gameplayService,
  progressService,
  commercialService,
  ...(jazzCashV11BillingService ? { jazzCashV11BillingService } : {}),
  ...(config.FEATURE_PAYMENT_SERVICE_ENABLED && config.PAYMENT_SERVICE_BASE_URL
    ? {
        forwardJazzCashIpn: (fields: Readonly<Record<string, string>>) =>
          postJazzCashIpn(
            config.PAYMENT_SERVICE_BASE_URL!,
            config.PAYMENT_SERVICE_TIMEOUT_SECONDS ?? 15,
            fields,
          ),
        forwardJazzCashWalletReturn: (fields: Readonly<Record<string, string>>) =>
          postJazzCashIpn(
            config.PAYMENT_SERVICE_BASE_URL!,
            config.PAYMENT_SERVICE_TIMEOUT_SECONDS ?? 15,
            fields,
          ),
      }
    : {}),
  adminService,
  capabilityService,
  accountLifecycleService,
  analyticsService,
});

registerV2StagingPilot(app, { config, authService, pool: database.pool });
if (config.FEATURE_V2_EXPANSION === true) {
  registerExpansionRoutes(app, {
    enabled: true,
    config,
    authService,
    service: createExpansionService(database.pool, true, config.RELEASE_SHA),
  });
}

if (externalBilling) {
  registerExternalBillingRoutes(app, {
    config,
    authService,
    billingService: externalBilling,
  });
}

registerPublishedCourseCatalogRoutes(app, {
  service: createPublishedCourseCatalogService({ pool: database.pool }),
});

registerCertificateRoutes(app, {
  config,
  authService,
  service: createCertificateService({
    pool: database.pool,
    // Human-signed per-skill policies are required before this feature is enabled.
    issuanceEnabled: process.env["SKILLUP_CERTIFICATE_ISSUANCE_ENABLED"] === "yes",
  }),
});

registerRecommendationRoutes(app, {
  config,
  authService,
  recommendationService: createRecommendationService({
    pool: database.pool,
    capabilityService,
  }),
});

const contentService = createContentOperationsService({
  pool: database.pool,
  adminService,
  releaseSha: config.RELEASE_SHA,
});
registerContentOperationsRoutes(app, {
  config,
  authService,
  adminService,
  contentService,
});

registerPremiumReportingRoutes(app, {
  config,
  authService,
  adminService,
  reportingService: premiumReportingService,
  membershipService: premiumMembershipService,
});
registerAdminCampaignRoutes(app, {
  config,
  authService,
  adminService,
  campaignService: createAdminCampaignService({
    pool: database.pool,
    adminService,
  }),
});
registerLandingCampaignRoutes(app, {
  config,
  authService,
  adminService,
  landingCampaignService: createLandingCampaignService({
    pool: database.pool,
    adminService,
    publicAppUrl: config.PUBLIC_APP_URL,
  }),
});
registerPremiumFunnelEventRoutes(app, {
  config,
  authService,
  pool: database.pool,
});
registerPaymentOperationsRoutes(app, {
  config,
  authService,
  adminService,
  paymentOperationsService,
});

const workerSecret = process.env["AI_WORKER_SHARED_SECRET"]?.trim();
if (workerSecret) {
  registerAiJobRoutes(app, {
    workerSecret,
    aiJobService: createAiJobService({ pool: database.pool }),
  });
  registerAiJobStatusRoutes(app, {
    workerSecret,
    statusService: createAiJobStatusService({ pool: database.pool }),
  });
}

const maintenance = createMaintenanceRunner({
  intervalMs: (config.MAINTENANCE_INTERVAL_SECONDS ?? 60) * 1_000,
  logger: {
    info: (context, message) => app.log.info(context, message),
    error: (context, message) => app.log.error(context, message),
  },
  tasks: [
    ...(config.FEATURE_PAYMENT_SERVICE_ENABLED
      ? []
      : [
          {
            name: "commercial-automation",
            run: () => commercialAutomationService.run(100),
          },
        ]),
    {
      name: "scheduled-plan-activation",
      run: () => premiumReportingService.activateDuePlanVersions(20),
    },
    {
      name: "scheduled-publication",
      run: () => contentService.processScheduled(100),
    },
    {
      name: "account-deletion",
      run: () => accountLifecycleService.processDueDeletions(25),
    },
    // Task 1: daily reporting emails paused for now (re-enable by restoring create*Task runners).
    {
      name: "campaign-daily-report-email",
      run: async () => ({ status: "paused" }),
    },
    {
      name: "campaign-tiktok-daily-report-email",
      run: async () => ({ status: "paused" }),
    },
    {
      name: "campaign-daily-logs-email",
      run: async () => ({ status: "paused" }),
    },
  ],
});

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Shutting down SkillUp API");
  maintenance.stop();
  await app.close();
  await database.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
  maintenance.start();
} catch (error) {
  app.log.fatal({ error }, "SkillUp API failed to start");
  maintenance.stop();
  await database.close().catch(() => undefined);
  process.exit(1);
}
