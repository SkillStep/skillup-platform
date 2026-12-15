"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactElement, Suspense, useEffect } from "react";

import { bootGa4, trackGa4PageView } from "../lib/ga4";
import {
  ga4MediumFromTraffic,
  ga4SourceFromTraffic,
  resolveGa4PageCampaignContext,
} from "../lib/landing-analytics";

/**
 * Owns GA4 page_view for every route (first load + App Router navigations).
 * Attaches campaign params when URL/storage has them so Traffic Acquisition and
 * custom dimensions can separate TikTok landings from default /en traffic.
 */
function Ga4BootInner(): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    bootGa4();
    const query = searchParams?.toString() ?? "";
    const pageLocation =
      typeof window !== "undefined"
        ? window.location.href
        : query
          ? `${pathname}?${query}`
          : pathname;

    const context = resolveGa4PageCampaignContext({
      pathname: pathname || "/",
      search: query ? `?${query}` : "",
    });
    const params = context
      ? {
          traffic_source: context.traffic_source,
          utm_code: context.utm_code,
          package_id: context.package_id,
          banner_parameter: context.banner_parameter,
          landing: context.landing,
          campaign_landing: context.landing,
          campaign_package: context.package_id,
          campaign_parameter: context.banner_parameter,
          utm_source: ga4SourceFromTraffic(context.traffic_source),
          utm_medium: ga4MediumFromTraffic(context.traffic_source),
          utm_campaign: context.banner_parameter,
          utm_content: context.landing,
          campaign_source: ga4SourceFromTraffic(context.traffic_source),
          campaign_medium: ga4MediumFromTraffic(context.traffic_source),
          campaign_name: context.banner_parameter,
          campaign_content: context.landing,
        }
      : undefined;

    trackGa4PageView({
      pagePath: pathname || "/",
      pageLocation,
      ...(params ? { params } : {}),
    });
  }, [pathname, searchParams]);

  return null;
}

export function Ga4Boot(): ReactElement {
  return (
    <Suspense fallback={null}>
      <Ga4BootInner />
    </Suspense>
  );
}
