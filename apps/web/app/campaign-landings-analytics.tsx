"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactElement, Suspense, useEffect } from "react";

import { buildLandingAnalyticsContext, trackLandingView } from "../lib/landing-analytics";
import {
  campaignLandingSlugFromPath,
  normalizeCampaignForLandingSlug,
} from "../lib/landing-campaign";
import { postPremiumFunnelEvent } from "../lib/premium-funnel";
import { activateTikTokSubscribeForEventsManager } from "../lib/tiktok-pixel";

/**
 * Global campaign-landing analytics. Any `/landingN` or `/mainLanding` is covered
 * automatically — new TikTok landings do not need a manual GA/GTM/TikTok wiring pass.
 * Page-level `LandingAnalyticsBoot` remains safe (deduped via trackLandingView).
 */
function CampaignLandingsAnalyticsInner(): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    const slug = campaignLandingSlugFromPath(pathname || "/");
    if (!slug) return;

    const input: Partial<Record<"utm" | "package" | "parameter" | "payment", string>> = {};
    const utm = searchParams?.get("utm")?.trim();
    const packageId = searchParams?.get("package")?.trim();
    const parameter = searchParams?.get("parameter")?.trim();
    const payment = searchParams?.get("payment")?.trim();
    if (utm) input.utm = utm;
    if (packageId) input.package = packageId;
    if (parameter) input.parameter = parameter;
    if (payment) input.payment = payment;

    const campaign = normalizeCampaignForLandingSlug(slug, input);
    const context = buildLandingAnalyticsContext(campaign, { landing: slug });
    const first = trackLandingView(context);
    if (!first) return;

    activateTikTokSubscribeForEventsManager({
      item_id: context.item_id,
      item_name: context.item_name,
      value: context.value,
      currency: context.currency,
      traffic_source: context.traffic_source,
      landing: context.landing,
    });
    void postPremiumFunnelEvent({ event: "landing_view", campaign, landing: slug });
    void postPremiumFunnelEvent({ event: "paywall_viewed", campaign, landing: slug });
  }, [pathname, searchParams]);

  return null;
}

export function CampaignLandingsAnalytics(): ReactElement {
  return (
    <Suspense fallback={null}>
      <CampaignLandingsAnalyticsInner />
    </Suspense>
  );
}
