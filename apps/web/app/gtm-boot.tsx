"use client";

import { type ReactElement, useEffect } from "react";

import { bootGtm, gtmNoscriptSrc } from "../lib/gtm";

/**
 * Loads GTM on every page. Ga4Boot owns explicit page_view (send_page_view: false
 * on the shared Measurement ID) so /landing2–/landing7 show in GA4 Landing Page.
 */
export function GtmBoot(): ReactElement {
  useEffect(() => {
    bootGtm();
  }, []);

  const noscriptSrc = gtmNoscriptSrc();
  if (!noscriptSrc) return <></>;

  return (
    <noscript>
      <iframe
        src={noscriptSrc}
        height={0}
        width={0}
        style={{ display: "none", visibility: "hidden" }}
        title="Google Tag Manager"
      />
    </noscript>
  );
}
