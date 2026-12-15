"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { type ReactElement, Suspense, useEffect } from "react";

import { bootGa4, trackGa4PageView } from "../lib/ga4";

/**
 * Owns GA4 page_view for every route (first load + App Router navigations).
 * GTM (GTM-KX542Z7G → G-GF9V7B4HSL) still loads tags; we set send_page_view: false
 * in bootGa4 so campaign landings (/landing2–/landing7) appear in the Landing Page
 * report with a stable page_path (pathname only; full URL stays in page_location).
 */
function Ga4BootInner(): null {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    bootGa4();
    // Pathname only → one Landing Page row per route (/landing2, not every UTM variant).
    // page_location keeps the full URL (query/UTMs) for acquisition debugging.
    const pageLocation =
      typeof window !== "undefined"
        ? window.location.href
        : searchParams?.toString()
          ? `${pathname}?${searchParams.toString()}`
          : pathname;
    trackGa4PageView({
      pagePath: pathname || "/",
      pageLocation,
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
