import type { Pool } from "pg";
import { z } from "zod";

import type { AdminIdentity, AdminService } from "./admin.js";
import { type LandingBannerImage, parseLandingBannerImage } from "./landing-campaign-image.js";

export const LandingCampaignUpsertSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    parameter: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and hyphens."),
    package: z.string().trim().min(1).max(40).default("1"),
    altText: z.string().trim().min(2).max(180).default("SkillUp Premium campaign banner"),
  })
  .strict();

export type LandingCampaignUpsert = z.infer<typeof LandingCampaignUpsertSchema>;

export type LandingCampaignRecord = Readonly<{
  id: string;
  name: string;
  parameter: string;
  package: string;
  status: "draft" | "published" | "unpublished";
  altText: string;
  desktopFallbackPath: string | null;
  mobileFallbackPath: string | null;
  desktopMime: string | null;
  mobileMime: string | null;
  desktopWidth: number | null;
  desktopHeight: number | null;
  mobileWidth: number | null;
  mobileHeight: number | null;
  hasDesktopUpload: boolean;
  hasMobileUpload: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  generatedUrl: string;
}>;

type VariationRow = {
  id: string;
  name: string;
  parameter: string;
  package: string;
  status: "draft" | "published" | "unpublished";
  alt_text: string;
  desktop_fallback_path: string | null;
  mobile_fallback_path: string | null;
  desktop_mime: string | null;
  mobile_mime: string | null;
  desktop_width: number | null;
  desktop_height: number | null;
  mobile_width: number | null;
  mobile_height: number | null;
  has_desktop_upload: boolean;
  has_mobile_upload: boolean;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const LIST_SQL = `
  select id, name, parameter, package, status, alt_text,
         desktop_fallback_path, mobile_fallback_path,
         desktop_mime, mobile_mime, desktop_width, desktop_height,
         mobile_width, mobile_height,
         desktop_banner is not null as has_desktop_upload,
         mobile_banner is not null as has_mobile_upload,
         published_at, created_at, updated_at
    from landing_campaign_variations
`;

function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

export function normalizeLandingParameter(value: string): string {
  return value.trim().toLowerCase();
}

export function generatedLandingUrl(
  publicAppUrl: string,
  campaign: Readonly<{ parameter: string; package: string }>,
): string {
  const url = new URL("/landing", publicAppUrl);
  url.searchParams.set("utm", "T");
  url.searchParams.set("package", campaign.package);
  url.searchParams.set("parameter", campaign.parameter);
  url.searchParams.set("payment", "jazzcash");
  return url.toString();
}

function mapRow(row: VariationRow, publicAppUrl: string): LandingCampaignRecord {
  return {
    id: row.id,
    name: row.name,
    parameter: row.parameter,
    package: row.package,
    status: row.status,
    altText: row.alt_text,
    desktopFallbackPath: row.desktop_fallback_path,
    mobileFallbackPath: row.mobile_fallback_path,
    desktopMime: row.desktop_mime,
    mobileMime: row.mobile_mime,
    desktopWidth: row.desktop_width,
    desktopHeight: row.desktop_height,
    mobileWidth: row.mobile_width,
    mobileHeight: row.mobile_height,
    hasDesktopUpload: row.has_desktop_upload,
    hasMobileUpload: row.has_mobile_upload,
    publishedAt: row.published_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    generatedUrl: generatedLandingUrl(publicAppUrl, row),
  };
}

export type PublicLandingCampaign = Readonly<{
  parameter: string;
  package: string;
  altText: string;
  desktopSrc: string;
  mobileSrc: string;
  desktopWidth: number;
  desktopHeight: number;
  mobileWidth: number;
  mobileHeight: number;
  version: string;
}>;

export type LandingCampaignService = Readonly<{
  list: () => Promise<readonly LandingCampaignRecord[]>;
  get: (id: string) => Promise<LandingCampaignRecord | null>;
  create: (admin: AdminIdentity, input: LandingCampaignUpsert) => Promise<LandingCampaignRecord>;
  update: (
    admin: AdminIdentity,
    id: string,
    input: LandingCampaignUpsert,
  ) => Promise<LandingCampaignRecord>;
  saveBanner: (
    admin: AdminIdentity,
    id: string,
    slot: "desktop" | "mobile",
    bytes: Buffer,
    mime?: string,
  ) => Promise<LandingCampaignRecord>;
  publish: (admin: AdminIdentity, id: string) => Promise<LandingCampaignRecord>;
  unpublish: (admin: AdminIdentity, id: string) => Promise<LandingCampaignRecord>;
  getPublishedPublic: (parameter: string) => Promise<PublicLandingCampaign | null>;
  getBannerBytes: (
    parameter: string,
    slot: "desktop" | "mobile",
    publishedOnly: boolean,
  ) => Promise<Readonly<{ mime: string; bytes: Buffer; fallbackPath: string | null }> | null>;
  getBannerBytesById: (
    id: string,
    slot: "desktop" | "mobile",
  ) => Promise<Readonly<{ mime: string; bytes: Buffer; fallbackPath: string | null }> | null>;
}>;

export function createLandingCampaignService(
  options: Readonly<{
    pool: Pool;
    adminService: AdminService;
    publicAppUrl: string;
  }>,
): LandingCampaignService {
  const { pool, adminService, publicAppUrl } = options;

  async function getRow(id: string): Promise<VariationRow | null> {
    const result = await pool.query<VariationRow>(`${LIST_SQL} where id = $1`, [id]);
    return result.rows[0] ?? null;
  }

  async function requireRow(id: string): Promise<VariationRow> {
    const row = await getRow(id);
    if (!row) throw httpError(404, "Landing campaign was not found.");
    return row;
  }

  return {
    async list() {
      const result = await pool.query<VariationRow>(`${LIST_SQL} order by updated_at desc`);
      return result.rows.map((row) => mapRow(row, publicAppUrl));
    },
    async get(id) {
      const row = await getRow(id);
      return row ? mapRow(row, publicAppUrl) : null;
    },
    async create(admin, input) {
      try {
        const result = await pool.query<VariationRow>(
          `insert into landing_campaign_variations
             (name, parameter, package, alt_text, created_by, updated_by)
           values ($1, $2, $3, $4, $5, $5)
           returning id, name, parameter, package, status, alt_text,
                     desktop_fallback_path, mobile_fallback_path,
                     desktop_mime, mobile_mime, desktop_width, desktop_height,
                     mobile_width, mobile_height,
                     desktop_banner is not null as has_desktop_upload,
                     mobile_banner is not null as has_mobile_upload,
                     published_at, created_at, updated_at`,
          [input.name, input.parameter, input.package, input.altText, admin.userId],
        );
        const created = result.rows[0];
        if (!created) throw httpError(500, "Landing campaign could not be created.");
        await adminService.audit({
          actorUserId: admin.userId,
          actorRole: admin.roles[0] ?? null,
          action: "admin.landing_campaign.create",
          targetType: "landing_campaign_variation",
          targetId: created.id,
          result: "succeeded",
          reason: input.parameter,
          correlationId: created.id,
        });
        return mapRow(created, publicAppUrl);
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "23505") {
          throw httpError(409, "That campaign parameter is already in use.");
        }
        throw error;
      }
    },
    async update(admin, id, input) {
      await requireRow(id);
      try {
        const result = await pool.query<VariationRow>(
          `update landing_campaign_variations
              set name = $2, parameter = $3, package = $4, alt_text = $5,
                  updated_by = $6, updated_at = now()
            where id = $1
            returning id, name, parameter, package, status, alt_text,
                      desktop_fallback_path, mobile_fallback_path,
                      desktop_mime, mobile_mime, desktop_width, desktop_height,
                      mobile_width, mobile_height,
                      desktop_banner is not null as has_desktop_upload,
                      mobile_banner is not null as has_mobile_upload,
                      published_at, created_at, updated_at`,
          [id, input.name, input.parameter, input.package, input.altText, admin.userId],
        );
        await adminService.audit({
          actorUserId: admin.userId,
          actorRole: admin.roles[0] ?? null,
          action: "admin.landing_campaign.update",
          targetType: "landing_campaign_variation",
          targetId: id,
          result: "succeeded",
          reason: input.parameter,
          correlationId: id,
        });
        const updated = result.rows[0];
        if (!updated) throw httpError(404, "Landing campaign was not found.");
        return mapRow(updated, publicAppUrl);
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "23505") {
          throw httpError(409, "That campaign parameter is already in use.");
        }
        throw error;
      }
    },
    async saveBanner(admin, id, slot, bytes, mime) {
      await requireRow(id);
      const image: LandingBannerImage = parseLandingBannerImage(bytes, mime);
      const column = slot === "desktop" ? "desktop" : "mobile";
      const result = await pool.query<VariationRow>(
        `update landing_campaign_variations
            set ${column}_banner = $2,
                ${column}_mime = $3,
                ${column}_width = $4,
                ${column}_height = $5,
                updated_by = $6,
                updated_at = now()
          where id = $1
          returning id, name, parameter, package, status, alt_text,
                    desktop_fallback_path, mobile_fallback_path,
                    desktop_mime, mobile_mime, desktop_width, desktop_height,
                    mobile_width, mobile_height,
                    desktop_banner is not null as has_desktop_upload,
                    mobile_banner is not null as has_mobile_upload,
                    published_at, created_at, updated_at`,
        [id, image.bytes, image.mime, image.width, image.height, admin.userId],
      );
      await adminService.audit({
        actorUserId: admin.userId,
        actorRole: admin.roles[0] ?? null,
        action: "admin.landing_campaign.banner",
        targetType: "landing_campaign_variation",
        targetId: id,
        result: "succeeded",
        reason: slot,
        correlationId: id,
      });
      const saved = result.rows[0];
      if (!saved) throw httpError(404, "Landing campaign was not found.");
      return mapRow(saved, publicAppUrl);
    },
    async publish(admin, id) {
      const row = await requireRow(id);
      if (!row.has_desktop_upload && !row.desktop_fallback_path) {
        throw httpError(400, "Upload a desktop banner before publishing.");
      }
      if (!row.has_mobile_upload && !row.mobile_fallback_path) {
        throw httpError(400, "Upload a mobile banner before publishing.");
      }
      const result = await pool.query<VariationRow>(
        `update landing_campaign_variations
            set status = 'published', published_at = now(), updated_by = $2, updated_at = now()
          where id = $1
          returning id, name, parameter, package, status, alt_text,
                    desktop_fallback_path, mobile_fallback_path,
                    desktop_mime, mobile_mime, desktop_width, desktop_height,
                    mobile_width, mobile_height,
                    desktop_banner is not null as has_desktop_upload,
                    mobile_banner is not null as has_mobile_upload,
                    published_at, created_at, updated_at`,
        [id, admin.userId],
      );
      await adminService.audit({
        actorUserId: admin.userId,
        actorRole: admin.roles[0] ?? null,
        action: "admin.landing_campaign.publish",
        targetType: "landing_campaign_variation",
        targetId: id,
        result: "succeeded",
        reason: row.parameter,
        correlationId: id,
      });
      const published = result.rows[0];
      if (!published) throw httpError(404, "Landing campaign was not found.");
      return mapRow(published, publicAppUrl);
    },
    async unpublish(admin, id) {
      await requireRow(id);
      const result = await pool.query<VariationRow>(
        `update landing_campaign_variations
            set status = 'unpublished', updated_by = $2, updated_at = now()
          where id = $1
          returning id, name, parameter, package, status, alt_text,
                    desktop_fallback_path, mobile_fallback_path,
                    desktop_mime, mobile_mime, desktop_width, desktop_height,
                    mobile_width, mobile_height,
                    desktop_banner is not null as has_desktop_upload,
                    mobile_banner is not null as has_mobile_upload,
                    published_at, created_at, updated_at`,
        [id, admin.userId],
      );
      await adminService.audit({
        actorUserId: admin.userId,
        actorRole: admin.roles[0] ?? null,
        action: "admin.landing_campaign.unpublish",
        targetType: "landing_campaign_variation",
        targetId: id,
        result: "succeeded",
        reason: "unpublished",
        correlationId: id,
      });
      const unpublished = result.rows[0];
      if (!unpublished) throw httpError(404, "Landing campaign was not found.");
      return mapRow(unpublished, publicAppUrl);
    },
    async getPublishedPublic(parameter) {
      const normalized = normalizeLandingParameter(parameter);
      const result = await pool.query<VariationRow>(
        `${LIST_SQL} where parameter = $1 and status = 'published'`,
        [normalized],
      );
      const row = result.rows[0];
      if (!row) return null;
      const version = row.updated_at.toISOString();
      const desktopSrc = row.has_desktop_upload
        ? `/landing/media/${row.parameter}/desktop`
        : (row.desktop_fallback_path ?? "/landing/skillup-premium-banner-v2.jpg");
      const mobileSrc = row.has_mobile_upload
        ? `/landing/media/${row.parameter}/mobile`
        : (row.mobile_fallback_path ?? "/landing/skillup-premium-banner-mobile-v3.jpg");
      return {
        parameter: row.parameter,
        package: row.package,
        altText: row.alt_text,
        desktopSrc,
        mobileSrc,
        desktopWidth: row.desktop_width ?? 1600,
        desktopHeight: row.desktop_height ?? 639,
        mobileWidth: row.mobile_width ?? 864,
        mobileHeight: row.mobile_height ?? 1152,
        version,
      };
    },
    async getBannerBytes(parameter, slot, publishedOnly) {
      const normalized = normalizeLandingParameter(parameter);
      const result = await pool.query<{
        mime: string | null;
        bytes: Buffer | null;
        fallback: string | null;
      }>(
        `select ${slot}_mime as mime, ${slot}_banner as bytes, ${slot}_fallback_path as fallback
           from landing_campaign_variations
          where parameter = $1 ${publishedOnly ? "and status = 'published'" : ""}`,
        [normalized],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        mime: row.mime ?? "application/octet-stream",
        bytes: row.bytes ?? Buffer.alloc(0),
        fallbackPath: row.fallback,
      };
    },
    async getBannerBytesById(id, slot) {
      const result = await pool.query<{
        mime: string | null;
        bytes: Buffer | null;
        fallback: string | null;
      }>(
        `select ${slot}_mime as mime, ${slot}_banner as bytes, ${slot}_fallback_path as fallback
           from landing_campaign_variations
          where id = $1`,
        [id],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        mime: row.mime ?? "application/octet-stream",
        bytes: row.bytes ?? Buffer.alloc(0),
        fallbackPath: row.fallback,
      };
    },
  };
}
