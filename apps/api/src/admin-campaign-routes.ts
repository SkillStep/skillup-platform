import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AdminIdentity, AdminService } from "./admin.js";
import {
  type AdminCampaignService,
  buildCampaignDailyLogsSpreadsheetXml,
  CampaignDailyLogsQuerySchema,
  CampaignUpsertSchema,
} from "./admin-campaign-service.js";
import type { AuthenticatedLearner, AuthService } from "./auth.js";
import type { ApiConfig } from "./config.js";
import { premiumAccess } from "./premium-reporting-contract.js";
import {
  RequestAuthorizationError,
  requireAuthenticatedLearner,
  requireTrustedRequestOrigin,
} from "./request-auth.js";

const IdParamsSchema = z.object({ id: z.string().uuid() });
const ListQuerySchema = z
  .object({
    includeArchived: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .strict();

async function requireCampaignAdmin(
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
      action: `admin.campaign.${mode}`,
      targetType: "admin_route",
      targetId: request.routeOptions.url ?? request.url,
      result: "denied",
      reason: "Missing campaign administration capability",
      correlationId: request.id,
    });
    throw new RequestAuthorizationError(403, "Campaign administration access is not allowed.");
  }
  return { learner, admin };
}

export function registerAdminCampaignRoutes(
  app: FastifyInstance,
  options: Readonly<{
    config: ApiConfig;
    authService: AuthService;
    adminService: AdminService;
    campaignService: AdminCampaignService;
  }>,
): void {
  app.get("/v1/admin/campaigns", async (request) => {
    await requireCampaignAdmin(request, options, "read");
    const query = ListQuerySchema.parse(request.query);
    return { items: await options.campaignService.list(query.includeArchived) };
  });

  app.get("/v1/admin/campaigns/:id", async (request) => {
    await requireCampaignAdmin(request, options, "read");
    const { id } = IdParamsSchema.parse(request.params);
    const campaign = await options.campaignService.get(id);
    if (!campaign) throw new RequestAuthorizationError(404, "Campaign was not found.");
    return { campaign };
  });

  app.post("/v1/admin/campaigns", async (request, reply) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireCampaignAdmin(request, options, "write");
    const body = CampaignUpsertSchema.parse(request.body);
    const campaign = await options.campaignService.create(admin, body);
    return reply.status(201).send({ campaign });
  });

  app.patch("/v1/admin/campaigns/:id", async (request) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireCampaignAdmin(request, options, "write");
    const { id } = IdParamsSchema.parse(request.params);
    const body = CampaignUpsertSchema.parse(request.body);
    return { campaign: await options.campaignService.update(admin, id, body) };
  });

  app.post("/v1/admin/campaigns/:id/archive", async (request) => {
    requireTrustedRequestOrigin(request, options.config);
    const { admin } = await requireCampaignAdmin(request, options, "write");
    const { id } = IdParamsSchema.parse(request.params);
    return { campaign: await options.campaignService.archive(admin, id) };
  });

  app.get("/v1/admin/campaigns/:id/daily-logs", async (request) => {
    await requireCampaignAdmin(request, options, "read");
    const { id } = IdParamsSchema.parse(request.params);
    const query = CampaignDailyLogsQuerySchema.parse(request.query);
    return options.campaignService.dailyLogs(id, {
      from: new Date(query.from),
      to: new Date(query.to),
    });
  });

  app.get("/v1/admin/campaigns/:id/attribution-report", async (request) => {
    await requireCampaignAdmin(request, options, "read");
    const { id } = IdParamsSchema.parse(request.params);
    const query = CampaignDailyLogsQuerySchema.parse(request.query);
    return options.campaignService.attributionReport(id, {
      from: new Date(query.from),
      to: new Date(query.to),
    });
  });

  app.get("/v1/admin/campaigns/:id/daily-logs/export", async (request, reply) => {
    await requireCampaignAdmin(request, options, "read");
    const { id } = IdParamsSchema.parse(request.params);
    const query = CampaignDailyLogsQuerySchema.parse(request.query);
    const result = await options.campaignService.dailyLogs(id, {
      from: new Date(query.from),
      to: new Date(query.to),
    });
    const xml = buildCampaignDailyLogsSpreadsheetXml(result.campaign, result.rows);
    const safeName = result.campaign.name
      .toLocaleLowerCase("en-US")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48);
    reply.header("content-type", "application/vnd.ms-excel; charset=utf-8");
    reply.header(
      "content-disposition",
      `attachment; filename="campaign-daily-logs-${safeName || "export"}.xls"`,
    );
    return reply.send(xml);
  });
}
