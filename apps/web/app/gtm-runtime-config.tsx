import type { ReactElement } from "react";

import { SKILLUP_GTM_CONTAINER_ID } from "../lib/gtm";

/**
 * Exposes the GTM container ID at request time so staging/production can
 * configure tracking via container `.env` without rebuilding the web image.
 */
export function GtmRuntimeConfig(): ReactElement | null {
  const containerId = (
    process.env["GTM_CONTAINER_ID"] ??
    process.env["NEXT_PUBLIC_GTM_CONTAINER_ID"] ??
    SKILLUP_GTM_CONTAINER_ID
  ).trim();
  if (!/^GTM-[A-Z0-9]+$/i.test(containerId)) return null;

  return <meta name="skillup-gtm-container-id" content={containerId.toUpperCase()} />;
}
