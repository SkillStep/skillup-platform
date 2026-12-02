import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import type { AuthService } from "./auth.js";
import { readApiConfig } from "./config.js";
import { registerV2StagingPilot } from "./v2-staging-pilot.js";

const base = readApiConfig({
  APP_ENV: "test",
  PUBLIC_APP_URL: "https://skillup.example",
  DATABASE_URL: "postgresql://test:test-only@127.0.0.1:5432/skillup_test",
  SESSION_SECRET: "test-only-session-secret-at-least-32-bytes",
});
const unexpected = async () => {
  throw new Error("Unexpected auth call in route registration test.");
};
const authService: AuthService = {
  startSignIn: unexpected,
  verifySignIn: unexpected,
  startEmailSignIn: unexpected,
  verifyEmailSignIn: unexpected,
  listIdentities: unexpected,
  startIdentityLink: unexpected,
  verifyIdentityLink: unexpected,
  removeIdentity: unexpected,
  resolveSession: async () => null,
  revokeSession: unexpected,
  resolveOrCreatePhoneLearnerForCheckout: unexpected,
  signInAdminPassword: unexpected,
  signInLearnerPassword: unexpected,
  registerLearnerPassword: unexpected,
  mergePhoneCheckoutAccountIfNeeded: unexpected,
  updateProfile: unexpected,
};
const pool = {} as never;
const learnerRoute = "/v1/assessments/v2/modules/:moduleId/sessions";
const adminRoute = "/v1/admin/assessments/v2/:versionId/commands";

describe("V2 staging runtime registration", () => {
  it("leaves every route absent by default", async () => {
    const app = Fastify();
    registerV2StagingPilot(app, { config: base, authService, pool });
    expect(app.hasRoute({ method: "POST", url: learnerRoute })).toBe(false);
    expect(app.hasRoute({ method: "POST", url: adminRoute })).toBe(false);
    await app.close();
  });

  it("mounts only staging pilot routes; admin is separately controlled and worker stays absent", async () => {
    const app = Fastify();
    const config = { ...base, APP_ENV: "staging" as const, FEATURE_V2_ASSESSMENT_PILOT: true };
    registerV2StagingPilot(app, { config, authService, pool });
    expect(app.hasRoute({ method: "POST", url: learnerRoute })).toBe(true);
    expect(app.hasRoute({ method: "GET", url: "/v1/assessments/v2/reviews" })).toBe(true);
    expect(app.hasRoute({ method: "POST", url: adminRoute })).toBe(false);
    expect(
      app.hasRoute({ method: "POST", url: "/v1/internal/assessments/v2/written-jobs/claim" }),
    ).toBe(false);
    await app.close();
    const admin = Fastify();
    registerV2StagingPilot(admin, {
      config: { ...config, FEATURE_V2_PILOT_ADMIN: true },
      authService,
      pool,
    });
    expect(admin.hasRoute({ method: "POST", url: adminRoute })).toBe(true);
    await admin.close();
  });

  it("rejects production even if passed an injected enabled config", async () => {
    const app = Fastify();
    expect(() =>
      registerV2StagingPilot(app, {
        config: { ...base, APP_ENV: "production", FEATURE_V2_ASSESSMENT_PILOT: true },
        authService,
        pool,
      }),
    ).toThrow("V2 staging pilot cannot run in this environment.");
    await app.close();
  });
});
