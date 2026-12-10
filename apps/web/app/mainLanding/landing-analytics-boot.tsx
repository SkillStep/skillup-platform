"use client";

import { useEffect } from "react";

import type { LandingCampaign } from "../../lib/landing-campaign";
import { buildLandingAnalyticsContext, trackLandingView } from "../../lib/landing-analytics";
import { postPremiumFunnelEvent } from "../../lib/premium-funnel";
import { activateTikTokSubscribeForEventsManager } from "../../lib/tiktok-pixel";

export function LandingAnalyticsBoot({
  campaign,
  landing,
}: Readonly<{
  campaign: LandingCampaign;
  landing: string;
}>): null {
  useEffect(() => {
    const context = buildLandingAnalyticsContext(campaign, { landing });
    trackLandingView(context);
    // Opt-in: `tt_debug=1` + `tt_activate_subscribe=1` (+ optional TEST code) primes
    // Events Manager so Subscribe becomes Active before a JazzCash journey.
    activateTikTokSubscribeForEventsManager({
      item_id: context.item_id,
      item_name: context.item_name,
      value: context.value,
      currency: context.currency,
      traffic_source: context.traffic_source,
      landing: context.landing,
    });
    void postPremiumFunnelEvent({
      event: "landing_view",
      campaign,
      landing,
    });
    void postPremiumFunnelEvent({
      event: "landing_view",
      campaign,
      landing,
    });
    void postPremiumFunnelEvent({
      event: "paywall_viewed",
      campaign,
      landing,
    });
  }, [campaign, landing]);

  return null;
}
