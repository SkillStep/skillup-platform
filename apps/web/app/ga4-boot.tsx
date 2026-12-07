"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactElement, Suspense, useEffect, useRef } from "react";

import { bootGa4, trackGa4PageView } from "../lib/ga4";

/**
 * GTM Google tag (GTM-KX542Z7G → G-GF9V7B4HSL) owns the initial page_view.
 * This component only:
 * 1) Ensures gtag is available for custom funnel events (reuses GTM's gtag/js).
 * 2) Sends page_view on App Router client navigations (GTM has no History Change trigger).
 */
function Ga4BootInner(): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isFirstLoad = useRef(true);

  useEffect(() => {
    bootGa4();
    if (isFirstLoad.current) {
      isFirstLoad.current = false;
      return;
    }
    const query = searchParams?.toString();
    const pagePath = query ? `${pathname}?${query}` : pathname;
    trackGa4PageView({ pagePath });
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
