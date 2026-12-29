// Never run on staging or production. Real routes and services, temporary DB only.
import assert from "node:assert/strict";
import { createDatabaseClient } from "@skillup/database";
import { buildApi } from "./app.ts";
import { readApiConfig } from "./config.ts";
import { createAuthService, createUnavailableAuthCodeDelivery } from "./auth.ts";
import { createGameplayService } from "./gameplay.ts";
import { createProgressService } from "./progress.ts";
import { createCertificateService, registerCertificateRoutes } from "./certificates.ts";
import {
  createPublishedCourseCatalogService,
  registerPublishedCourseCatalogRoutes,
} from "./course-catalog.ts";
const url = "postgresql://lp_fixture:fixture_only@127.0.0.1:5432/lp_fixture";
assert.equal(process.env.DATABASE_URL, url);
assert.equal(process.env.APP_ENV, "test");
assert.equal(process.env.QA_DISPOSABLE_FIXTURE, "skillup-actual-bank-rollback-only");
assert.equal(process.env.GITHUB_REPOSITORY, "SkillStep/aifs-private-assessment-bank");
const config = readApiConfig({
  APP_ENV: "test",
  DEPLOYMENT_ENVIRONMENT: "test",
  PUBLIC_APP_URL: "http://127.0.0.1:3000",
  DATABASE_URL: url,
  SESSION_SECRET: process.env.SESSION_SECRET,
  SESSION_IDLE_MINUTES: "480",
  LOG_LEVEL: "error",
  EMAIL_PROVIDER: "disabled",
  FEATURE_AI_GENERATION_ENABLED: "false",
  AI_PROVIDER: "disabled",
  AI_FALLBACK_PROVIDER: "disabled",
});
const database = createDatabaseClient({
  connectionString: url,
  applicationName: "actual-bank-fixture-api",
  maxConnections: 5,
});
assert.deepEqual(
  (await database.pool.query("select current_database() as db,current_user as role")).rows[0],
  { db: "lp_fixture", role: "lp_fixture" },
);
const authService = createAuthService({
  pool: database.pool,
  secret: config.SESSION_SECRET,
  challengeMinutes: 10,
  sessionIdleMinutes: 480,
  sessionAbsoluteHours: 8,
  delivery: createUnavailableAuthCodeDelivery(),
  appEnv: "test",
});
const gameplayService = createGameplayService({ pool: database.pool });
const progressService = createProgressService({ pool: database.pool });
const app = buildApi({
  config,
  authService,
  gameplayService,
  progressService,
  readiness: database.ping,
  rateLimit: { windowMs: 60000, maxRequests: 100000, maxEntries: 1000 },
});
registerCertificateRoutes(app, {
  config,
  authService,
  service: createCertificateService({ pool: database.pool, issuanceEnabled: true }),
});
registerPublishedCourseCatalogRoutes(app, {
  service: createPublishedCourseCatalogService({ pool: database.pool }),
});
await app.listen({ host: "127.0.0.1", port: 3001 });
const close = async () => {
  await app.close();
  await database.close();
  process.exit(0);
};
process.once("SIGINT", close);
process.once("SIGTERM", close);
console.log("Disposable actual-bank API running on loopback only.");
