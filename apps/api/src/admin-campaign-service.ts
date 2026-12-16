import type { DatabaseClient } from "@skillup/database";
import { z } from "zod";

import type { AdminIdentity, AdminService } from "./admin.js";
import {
  type CampaignOpsDailyMetrics,
  loadCampaignOpsDailyMetricsByDateRange,
} from "./campaign-ops-daily-metrics.js";
import {
  type CampaignAttributionReport,
  loadCampaignAttributionReport,
} from "./premium-campaign-attribution-report.js";
import { PremiumReportQuerySchema } from "./premium-reporting-contract.js";

export const CAMPAIGN_ATTRIBUTE_SLOT_COUNT = 8;

const AttributeKeySchema = z.union([
  z.literal(""),
  z
    .string()
    .trim()
    .regex(
      /^[A-Za-z][A-Za-z0-9_]{0,39}$/,
      "Attribute keys must be letters, numbers, or underscore.",
    ),
]);

const AttributeValueSchema = z.string().trim().max(120);

export const CampaignAttributePairSchema = z
  .object({
    key: AttributeKeySchema,
    value: AttributeValueSchema,
  })
  .strict();

export const CampaignUpsertSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    landingPageUrl: z.string().trim().min(1).max(2_000),
    attributes: z.array(CampaignAttributePairSchema).max(CAMPAIGN_ATTRIBUTE_SLOT_COUNT),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.attributes.length > CAMPAIGN_ATTRIBUTE_SLOT_COUNT) {
      context.addIssue({
        code: "custom",
        path: ["attributes"],
        message: `At most ${String(CAMPAIGN_ATTRIBUTE_SLOT_COUNT)} attribute slots are allowed.`,
      });
    }
    const keys = value.attributes
      .map((item) => item.key.trim().toLocaleLowerCase("en-US"))
      .filter(Boolean);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({
        code: "custom",
        path: ["attributes"],
        message: "Attribute keys must be unique.",
      });
    }
  });

export const CampaignDailyLogsQuerySchema = z
  .object({
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Date(value.from).getTime() >= new Date(value.to).getTime()) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "The end of the range must be after the start.",
      });
    }
  });

export type CampaignAttributePair = z.infer<typeof CampaignAttributePairSchema>;
export type CampaignUpsertInput = z.infer<typeof CampaignUpsertSchema>;

export type AdminCampaignDefinition = Readonly<{
  id: string;
  name: string;
  landingPageUrl: string;
  attributes: readonly CampaignAttributePair[];
  generatedUrl: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}>;

function padAttributes(
  attributes: readonly CampaignAttributePair[],
): readonly CampaignAttributePair[] {
  const next = attributes
    .slice(0, CAMPAIGN_ATTRIBUTE_SLOT_COUNT)
    .map((item) => ({ key: item.key.trim(), value: item.value.trim() }));
  while (next.length < CAMPAIGN_ATTRIBUTE_SLOT_COUNT) {
    next.push({ key: "", value: "" });
  }
  return next;
}

function filledAttributes(
  attributes: readonly CampaignAttributePair[],
): readonly CampaignAttributePair[] {
  return attributes.filter((item) => item.key.trim() && item.value.trim());
}

export function attributesToMatchMap(
  attributes: readonly CampaignAttributePair[],
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const item of filledAttributes(attributes)) {
    out[item.key.trim()] = item.value.trim();
  }
  return out;
}

/** Build tracking URL from landing base + configured query attributes. */
export function buildCampaignTrackingUrl(
  landingPageUrl: string,
  attributes: readonly CampaignAttributePair[],
): string {
  const trimmed = landingPageUrl.trim();
  if (!trimmed)
    throw Object.assign(new Error("Landing page URL is required."), { statusCode: 400 });

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    try {
      // Relative paths are resolved against a throwaway origin then re-serialized as path+query.
      url = new URL(trimmed.startsWith("/") ? trimmed : `/${trimmed}`, "https://skillup.invalid");
      for (const item of filledAttributes(attributes)) {
        url.searchParams.set(item.key.trim(), item.value.trim());
      }
      return `${url.pathname}${url.search}`;
    } catch {
      throw Object.assign(new Error("Landing page URL is invalid."), { statusCode: 400 });
    }
  }

  for (const item of filledAttributes(attributes)) {
    url.searchParams.set(item.key.trim(), item.value.trim());
  }
  return url.toString();
}

function mapRow(row: Readonly<Record<string, unknown>>): AdminCampaignDefinition {
  const attributesRaw = row["attributes"];
  const attributes = Array.isArray(attributesRaw)
    ? attributesRaw.map((item) => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
        return {
          key: typeof record["key"] === "string" ? record["key"] : "",
          value: typeof record["value"] === "string" ? record["value"] : "",
        };
      })
    : [];

  return {
    id: String(row["id"]),
    name: String(row["name"]),
    landingPageUrl: String(row["landing_page_url"]),
    attributes: padAttributes(attributes),
    generatedUrl: String(row["generated_url"]),
    status: row["status"] === "archived" ? "archived" : "active",
    createdAt: new Date(String(row["created_at"])).toISOString(),
    updatedAt: new Date(String(row["updated_at"])).toISOString(),
  };
}

export type AdminCampaignService = Readonly<{
  list: (includeArchived?: boolean) => Promise<readonly AdminCampaignDefinition[]>;
  get: (id: string) => Promise<AdminCampaignDefinition | null>;
  create: (actor: AdminIdentity, input: CampaignUpsertInput) => Promise<AdminCampaignDefinition>;
  update: (
    actor: AdminIdentity,
    id: string,
    input: CampaignUpsertInput,
  ) => Promise<AdminCampaignDefinition>;
  archive: (actor: AdminIdentity, id: string) => Promise<AdminCampaignDefinition>;
  dailyLogs: (
    id: string,
    range: Readonly<{ from: Date; to: Date }>,
  ) => Promise<
    Readonly<{
      campaign: AdminCampaignDefinition;
      rows: readonly CampaignOpsDailyMetrics[];
    }>
  >;
  /** Basic / Detailed attribution for one saved campaign (wallet-link Success @ Rs. 0). */
  attributionReport: (
    id: string,
    range: Readonly<{ from: Date; to: Date }>,
  ) => Promise<
    Readonly<{
      campaign: AdminCampaignDefinition;
      report: CampaignAttributionReport;
    }>
  >;
}>;

export function createAdminCampaignService(
  options: Readonly<{
    pool: DatabaseClient["pool"];
    adminService: Pick<AdminService, "audit">;
  }>,
): AdminCampaignService {
  const { pool } = options;

  async function get(id: string): Promise<AdminCampaignDefinition | null> {
    const result = await pool.query(`select * from admin_campaign_definitions where id = $1`, [id]);
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }

  return {
    list: async (includeArchived = false) => {
      const result = await pool.query(
        `select * from admin_campaign_definitions
          where ($1::boolean = true or status = 'active')
          order by updated_at desc, name asc`,
        [includeArchived],
      );
      return (result.rows as readonly Record<string, unknown>[]).map(mapRow);
    },

    get,

    create: async (actor, input) => {
      const attributes = padAttributes(input.attributes);
      const generatedUrl = buildCampaignTrackingUrl(input.landingPageUrl, attributes);
      const result = await pool.query(
        `insert into admin_campaign_definitions (
           name, landing_page_url, attributes, generated_url, status, created_by, updated_by
         ) values ($1, $2, $3::jsonb, $4, 'active', $5, $5)
         returning *`,
        [
          input.name.trim(),
          input.landingPageUrl.trim(),
          JSON.stringify(attributes),
          generatedUrl,
          actor.userId,
        ],
      );
      const created = mapRow(result.rows[0] as Record<string, unknown>);
      await options.adminService.audit({
        actorUserId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "admin.campaign.create",
        targetType: "admin_campaign_definition",
        targetId: created.id,
        result: "allowed",
        reason: `Created campaign ${created.name}`,
        correlationId: created.id,
      });
      return created;
    },

    update: async (actor, id, input) => {
      const existing = await get(id);
      if (!existing || existing.status !== "active") {
        throw Object.assign(new Error("Active campaign was not found."), { statusCode: 404 });
      }
      const attributes = padAttributes(input.attributes);
      const generatedUrl = buildCampaignTrackingUrl(input.landingPageUrl, attributes);
      const result = await pool.query(
        `update admin_campaign_definitions
            set name = $2,
                landing_page_url = $3,
                attributes = $4::jsonb,
                generated_url = $5,
                updated_by = $6,
                updated_at = now()
          where id = $1 and status = 'active'
          returning *`,
        [
          id,
          input.name.trim(),
          input.landingPageUrl.trim(),
          JSON.stringify(attributes),
          generatedUrl,
          actor.userId,
        ],
      );
      const row = result.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        throw Object.assign(new Error("Active campaign was not found."), { statusCode: 404 });
      }
      const updated = mapRow(row);
      await options.adminService.audit({
        actorUserId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "admin.campaign.update",
        targetType: "admin_campaign_definition",
        targetId: updated.id,
        result: "allowed",
        reason: `Updated campaign ${updated.name}`,
        correlationId: updated.id,
      });
      return updated;
    },

    archive: async (actor, id) => {
      const result = await pool.query(
        `update admin_campaign_definitions
            set status = 'archived', updated_by = $2, updated_at = now()
          where id = $1 and status = 'active'
          returning *`,
        [id, actor.userId],
      );
      const row = result.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        throw Object.assign(new Error("Active campaign was not found."), { statusCode: 404 });
      }
      const archived = mapRow(row);
      await options.adminService.audit({
        actorUserId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "admin.campaign.archive",
        targetType: "admin_campaign_definition",
        targetId: archived.id,
        result: "allowed",
        reason: `Archived campaign ${archived.name}`,
        correlationId: archived.id,
      });
      return archived;
    },

    dailyLogs: async (id, range) => {
      const campaign = await get(id);
      if (!campaign) {
        throw Object.assign(new Error("Campaign was not found."), { statusCode: 404 });
      }
      const rows = await loadCampaignOpsDailyMetricsByDateRange(pool, {
        from: range.from,
        to: range.to,
        // Daily Conversion Log: paid TikTok clicks only (existing trafficFilter).
        trafficFilter: "tiktok_paid",
        attributeMatch: attributesToMatchMap(campaign.attributes),
      });
      return { campaign, rows };
    },

    attributionReport: async (id, range) => {
      const campaign = await get(id);
      if (!campaign) {
        throw Object.assign(new Error("Campaign was not found."), { statusCode: 404 });
      }
      const query = PremiumReportQuerySchema.parse({
        preset: "custom",
        aggregation: "daily",
        from: range.from.toISOString(),
        to: range.to.toISOString(),
      });
      const report = await loadCampaignAttributionReport(pool, query, new Date(), {
        // Overall selected campaign URL (all traffic), same wallet-link Success logic.
        attributeMatch: attributesToMatchMap(campaign.attributes),
      });
      return { campaign, report };
    },
  };
}

export function buildCampaignDailyLogsSpreadsheetXml(
  campaign: AdminCampaignDefinition,
  rows: readonly CampaignOpsDailyMetrics[],
): string {
  const escapeXml = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const headers = [
    "Date",
    "Traffic on Landing Page",
    "HE Traffic",
    "Non-HE Traffic",
    "Traffic on JazzCash Paywall",
    "MPIN Count",
    "Success Count",
    "Failure Count",
    "Failure Reasons",
  ] as const;

  const bodyRows = rows.map((row) => {
    const reasons = row.failureReasons
      .map((item) => `${item.reason} (${String(item.count)})`)
      .join("; ");
    return [
      row.date,
      String(row.landingTraffic),
      String(row.heTraffic),
      String(row.nonHeTraffic),
      String(row.jazzcashPaywallTraffic),
      String(row.mpinCount),
      String(row.successCount),
      String(row.failureCount),
      reasons || "—",
    ];
  });

  const xmlRows = [
    `<Row>${headers.map((cell) => `<Cell><Data ss:Type="String">${escapeXml(cell)}</Data></Cell>`).join("")}</Row>`,
    ...bodyRows.map(
      (cells) =>
        `<Row>${cells
          .map((cell, index) => {
            const type = index === 0 || index === 8 ? "String" : "Number";
            const data = escapeXml(cell);
            return `<Cell><Data ss:Type="${type}">${data}</Data></Cell>`;
          })
          .join("")}</Row>`,
    ),
  ].join("");

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="${escapeXml(campaign.name.slice(0, 28) || "Campaign")}">
  <Table>${xmlRows}</Table>
 </Worksheet>
</Workbook>`;
}
