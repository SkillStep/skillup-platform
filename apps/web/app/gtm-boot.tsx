"use client";

import { type ReactElement, useEffect } from "react";

import { bootGtm, gtmNoscriptSrc } from "../lib/gtm";

/**
 * Loads GTM on every page. Keep Ga4Boot active until GA4 is configured and
 * published inside this GTM container (avoids duplicate Measurement ID hits).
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
