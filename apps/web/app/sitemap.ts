import { canonicalUrl } from "@skillup/discoverability";
import type { MetadataRoute } from "next";
import { loadPublishedPublicSkills } from "../lib/live-catalog";
import { launchCategory } from "../lib/public-catalog";
import { publicContentRoutes } from "../lib/public-content";
import { publicPolicies } from "../lib/public-policies";

const publicAppUrl = process.env["PUBLIC_APP_URL"] ?? "http://localhost:3000";
const lastModified = new Date("2026-08-01T00:00:00.000Z");

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const publicSkills = await loadPublishedPublicSkills();
  return [
    {
      url: canonicalUrl(publicAppUrl, "en"),
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: new URL("/mainLanding", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: new URL("/landing2", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: new URL("/landing3", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: new URL("/landing4", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: new URL("/landing5", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: new URL("/landing6", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: new URL("/landing7", publicAppUrl).toString().replace(/\/$/, ""),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: canonicalUrl(publicAppUrl, "en", "/skills"),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: canonicalUrl(publicAppUrl, "en", "/pricing"),
      lastModified,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    {
      url: canonicalUrl(publicAppUrl, "en", "/support"),
      lastModified,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    {
      url: canonicalUrl(publicAppUrl, "en", `/categories/${launchCategory.slug}`),
      lastModified,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    ...publicSkills.flatMap((skill) => [
      {
        url: canonicalUrl(publicAppUrl, "en", `/skills/${skill.slug}`),
        lastModified,
        changeFrequency: skill.status === "pilot" ? ("monthly" as const) : ("weekly" as const),
        priority: skill.status === "pilot" ? 0.9 : 0.7,
      },
      {
        url: canonicalUrl(publicAppUrl, "en", `/paths/${skill.slug}`),
        lastModified,
        changeFrequency: skill.status === "pilot" ? ("monthly" as const) : ("weekly" as const),
        priority: skill.status === "pilot" ? 0.9 : 0.65,
      },
    ]),
    ...publicContentRoutes.map((entry) => ({
      url: canonicalUrl(publicAppUrl, "en", `/${entry.segment}/${entry.slug}`),
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.65,
    })),
    ...publicPolicies.map((policy) => ({
      url: canonicalUrl(publicAppUrl, "en", `/legal/${policy.slug}`),
      lastModified,
      changeFrequency: "yearly" as const,
      priority: 0.5,
    })),
  ];
}
