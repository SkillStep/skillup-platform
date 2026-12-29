import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AdminIdentity, AdminService } from "./admin.js";
import type { AuthenticatedLearner, AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { LANDING_BANNER_MAX_BYTES } from "./landing-campaign-image.js";
import {
  type LandingCampaignService,
  LandingCampaignUpsertSchema,
} from "./landing-campaign-service.js";
import { premiumAccess } from "./premium-reporting-contract.js";
import {
  RequestAuthorizationError,
  requireAuthenticatedLearner,
  requireTrustedRequestOrigin,
} from "./request-auth.js";

const IdParamsSchema = z.object({ id: z.string().uuid() });
const BannerParamsSchema = z.object({
  id: z.string().uuid(),
  slot: z.enum(["desktop", "mobile"]),
});
const PublicBannerParamsSchema = z.object({
  parameter: z.string().trim().min(1).max(80),
  slot: z.enum(["desktop", "mobile"]),
});
const PublicParameterSchema = z.object({
  parameter: z.string().trim().min(1).max(80),
});

async function requireLandingCampaignAdmin(
  request: FastifyRequest,
  options: Readonly<{
    config: ApiConfig;
    authService: AuthService;
    adminService: AdminService;
  }>,
  mode: "read" | "write",
): Promise<Readonly<{ learner: AuthenticatedLearner; admin: AdminIdentity }>> {
  const learner = await requireAuthenticatedLearner(request, options.config, options.authService);
  const admin = await options.adminService.resolveIdentity(learner.id);
  const access = admin ? premiumAccess(admin) : null;
  const allowed =
    mode === "read"
      ? Boolean(access?.canReadReports)
      : Boolean(access?.canExportReports || access?.canReadReports);
  if (!admin || !allowed) {
    await options.adminService.audit({
      actorUserId: learner.id,
      actorRole: admin?.roles[0] ?? null,
      action: `admin.landing_campaign.${mode}`,
      targetType: "admin_route",
      targetId: request.routeOptions.url ?? request.url,
      result: "denied",
      reason: "Missing landing campaign administration capability",
      correlationId: request.id,
    });
    throw new RequestAuthorizationError(
      403,
      "Landing campaign administration access is not allowed.",
    );
  }
  return { learner, admin };
}

function registerBannerParsers(app: FastifyInstance): void {
  const parseBuffer = (
    _request: unknown,
    body: Buffer,
    done: (error: Error | null, value?: Buffer) => void,
  ) => {
    done(null, body);
  };
  for (const mime of ["image/png", "image/jpeg", "image/webp", "application/octet-stream"]) {
    if (!app.hasContentTypeParser(mime)) {
      app.addContentTypeParser(mime, { parseAs: "buffer" }, parseBuffer);
    }
  }
}

export function registerLandingCampaignRoutes(
  app: FastifyInstance,
  options: Readonly<{
    config: ApiConfig;
    authService: AuthService;
    adminService: AdminService;
    landingCampaignService: LandingCampaignService;
  }>,
): void {
  registerBannerParsers(app);

  app.get("/v1/public/landing-campaigns/:parameter", async (request, reply) => {
    const { parameter } = PublicParameterSchema.parse(request.params);
    const campaign =
      (await options.landingCampaignService.getPublishedPublic(parameter)) ??
      (await options.landingCampaignService.getPublishedPublic("default"));
    if (!campaign) {
      return reply.status(404).send({ message: "Landing campaign was not found." });
    }
    return { campaign };
  });

  app.get("/v1/public/landing-campaigns/:parameter/banners/:slot", async (request, reply) => {
    const { parameter, slot } = PublicBannerParamsSchema.parse(request.params);
    const banner = await options.landingCampaignService.getBannerBytes(parameter, slot, true);
    if (!banner) return reply.status(404).send({ message: "Banner was not found." });
    if (banner.bytes.length > 0) {
      return reply
        .header("content-type", banner.mime)
        .header("cache-control", "public, max-age=60")
        .send(banner.bytes);
    }
    return reply.status(404).send({ message: "Banner was not found." });
  });

  app.get("/v1/admin/landing-campaigns", async (request) => {
    await requireLandingCampaignAdmin(request, options, "read");
    return { items: await options.landingCampaignService.list() };
  });

  app.get("/v1/admin/landing-campaigns/:id", async (request) => {
    await requireLandingCampaignAdmin(request, options, "read");
    const { id } = IdParamsSchema.parse(request.params);
    const campaign = await options.landingCampaignService.get(id);
    if (!campaign) throw new RequestAuthorizationError(404, "Landing campaign was not found.");
    return { campaign };
  });

  app.post("/v1/admin/landing-campaigns", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireLandingCampaignAdmin(request, options, "write");
    const body = LandingCampaignUpsertSchema.parse(request.body);
    const campaign = await options.landingCampaignService.create(admin, body);
    return reply.status(201).send({ campaign });
  });

  app.patch("/v1/admin/landing-campaigns/:id", async (request) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireLandingCampaignAdmin(request, options, "write");
    const { id } = IdParamsSchema.parse(request.params);
    const body = LandingCampaignUpsertSchema.parse(request.body);
    return { campaign: await options.landingCampaignService.update(admin, id, body) };
  });

  app.put(
    "/v1/admin/landing-campaigns/:id/banners/:slot",
    { bodyLimit: LANDING_BANNER_MAX_BYTES + 1_024 },
    async (request) => {
      requireTrustedRequestOrigin(request, options.config);
      const { admin } = await requireLandingCampaignAdmin(request, options, "write");
      const { id, slot } = BannerParamsSchema.parse(request.params);
      const bytes = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const mime =
        typeof request.headers["content-type"] === "string"
          ? request.headers["content-type"].split(";")[0]?.trim()
          : undefined;
      return {
        campaign: await options.landingCampaignService.saveBanner(admin, id, slot, bytes, mime),
      };
    },
  );

  app.get("/v1/admin/landing-campaigns/:id/banners/:slot", async (request, reply) => {
    await requireLandingCampaignAdmin(request, options, "read");
    const { id, slot } = BannerParamsSchema.parse(request.params);
    const banner = await options.landingCampaignService.getBannerBytesById(id, slot);
    if (!banner) throw new RequestAuthorizationError(404, "Banner was not found.");
    if (banner.bytes.length > 0) {
      return reply.header("content-type", banner.mime).send(banner.bytes);
    }
    if (banner.fallbackPath) return reply.redirect(banner.fallbackPath);
    throw new RequestAuthorizationError(404, "Banner was not found.");
  });

  app.post("/v1/admin/landing-campaigns/:id/publish", async (request) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireLandingCampaignAdmin(request, options, "write");
    const { id } = IdParamsSchema.parse(request.params);
    return { campaign: await options.landingCampaignService.publish(admin, id) };
  });

  app.post("/v1/admin/landing-campaigns/:id/unpublish", async (request) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireLandingCampaignAdmin(request, options, "write");
    const { id } = IdParamsSchema.parse(request.params);
    return { campaign: await options.landingCampaignService.unpublish(admin, id) };
  });
}
