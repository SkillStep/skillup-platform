import type { ReactElement } from "react";

import { SKILLUP_TIKTOK_PIXEL_ID } from "../lib/tiktok-pixel";

/**
 * Exposes the TikTok Pixel ID at request time so staging/production can
 * configure tracking via container `.env` without rebuilding the web image.
 * Falls back to the client-provided SkillUp TikTok Pixel ID when unset.
 *
 * Optional Test Events / debug meta (Events Manager activation):
 * - `TIKTOK_TEST_EVENT_CODE` / `NEXT_PUBLIC_TIKTOK_TEST_EVENT_CODE` (TEST…)
 * - `TIKTOK_PIXEL_DEBUG` / `NEXT_PUBLIC_TIKTOK_PIXEL_DEBUG` (`1` / `true`)
 */
export function TikTokRuntimeConfig(): ReactElement {
  const pixelId = (
    process.env["TIKTOK_PIXEL_ID"] ??
    process.env["NEXT_PUBLIC_TIKTOK_PIXEL_ID"] ??
    SKILLUP_TIKTOK_PIXEL_ID
  ).trim();
  const resolvedPixel = /^[A-Z0-9]{10,64}$/i.test(pixelId) ? pixelId : SKILLUP_TIKTOK_PIXEL_ID;

  const testEventCode = (
    process.env["TIKTOK_TEST_EVENT_CODE"] ??
    process.env["NEXT_PUBLIC_TIKTOK_TEST_EVENT_CODE"] ??
    ""
  )
    .trim()
    .toUpperCase();
  const debugRaw = (
    process.env["TIKTOK_PIXEL_DEBUG"] ??
    process.env["NEXT_PUBLIC_TIKTOK_PIXEL_DEBUG"] ??
    ""
  )
    .trim()
    .toLowerCase();
  const debugEnabled = debugRaw === "1" || debugRaw === "true";

  return (
    <>
      <meta name="skillup-tiktok-pixel-id" content={resolvedPixel} />
      {/^TEST[A-Z0-9]{2,64}$/i.test(testEventCode) ? (
        <meta name="skillup-tiktok-test-event-code" content={testEventCode} />
      ) : null}
      {debugEnabled ? <meta name="skillup-tiktok-pixel-debug" content="1" /> : null}
    </>
  );
}
