"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactElement, Suspense, useEffect } from "react";

import { bootGa4, trackGa4PageView } from "../lib/ga4";

/**
 * Boots gtag on every page and sends an explicit page_view so GA4 Realtime
 * and Tag Assistant see the Measurement ID without waiting for landing events.
 */
function Ga4BootInner(): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    bootGa4();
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
