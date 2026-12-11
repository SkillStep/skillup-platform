import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import type { AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { createV2SessionService, registerV2SessionRoutes } from "./v2-assessment-session.js";
import {
  createV2SubmissionService,
  registerV2SubmissionRoutes,
} from "./v2-assessment-submission.js";
import { verifyV2PilotAccess } from "./v2-pilot-access.js";
import { createV2PilotAdminService, registerV2PilotAdminRoutes } from "./v2-pilot-admin.js";
import {
  createV2WrittenReviewReadService,
  registerV2WrittenReviewReadRoutes,
} from "./v2-written-review-read.js";
import {
  createV2WrittenReviewService,
  registerV2WrittenReviewRoutes,
} from "./v2-written-review.js";

/** Default-off staging UAT, with human-only written grading. Never mounts provider or worker routes. */
export function registerV2StagingPilot(
  app: FastifyInstance,
  options: Readonly<{ config: ApiConfig; authService: AuthService; pool: Pool }>,
): void {
  const { config, authService, pool } = options;
  if (config.FEATURE_V2_ASSESSMENT_PILOT !== true) return;
  if (config.APP_ENV !== "staging" && config.APP_ENV !== "test") {
    throw new Error("V2 staging pilot cannot run in this environment.");
  }
  const registration = { enabled: true, config, authService };
  registerV2SessionRoutes(app, {
    ...registration,
    service: createV2SessionService({ pool, enabled: true }),
  });
  registerV2SubmissionRoutes(app, {
    ...registration,
    service: createV2SubmissionService({
      pool,
      enabled: true,
      verifyAccess: verifyV2PilotAccess,
      writtenModelRevision: "manual-review-only",
    }),
  });
  registerV2WrittenReviewReadRoutes(app, {
    ...registration,
    service: createV2WrittenReviewReadService({ pool, enabled: true }),
  });
  registerV2WrittenReviewRoutes(app, {
    ...registration,
    service: createV2WrittenReviewService({ pool, enabled: true }),
  });
  if (config.FEATURE_V2_PILOT_ADMIN === true) {
    registerV2PilotAdminRoutes(app, {
      ...registration,
      service: createV2PilotAdminService({
        pool,
        enabled: true,
        releaseSha: config.RELEASE_SHA,
      }),
    });
  }
}
