/**
 * Google Tag Manager container bootstrap (official gtm.js snippet).
 * Does not replace GA4 gtag — keep Ga4Boot until GA4 is published inside GTM,
 * then disable direct gtag to avoid duplicate page_view / conversions.
 */

const SCRIPT_ID = "skillup-gtm";
const META_NAME = "skillup-gtm-container-id";
/** SkillUp web container created for skillupshop.com. */
export const SKILLUP_GTM_CONTAINER_ID = "GTM-KX542Z7G";

function runtimeContainerId(): string {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") {
    return "";
  }
  return document.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute("content")?.trim() ?? "";
}

function containerId(): string | null {
  const runtime = runtimeContainerId();
  const buildTime = process.env["NEXT_PUBLIC_GTM_CONTAINER_ID"]?.trim() ?? "";
  const value = runtime || buildTime || SKILLUP_GTM_CONTAINER_ID;
  return /^GTM-[A-Z0-9]+$/i.test(value) ? value.toUpperCase() : null;
}

export function isGtmConfigured(): boolean {
  return containerId() !== null;
}

export function gtmNoscriptSrc(): string | null {
  const id = containerId();
  if (!id) return null;
  return `https://www.googletagmanager.com/ns.html?id=${encodeURIComponent(id)}`;
}

/**
 * Inject official GTM bootstrap once. Never throws.
 * Equivalent to Google's:
 *   (function(w,d,s,l,i){ w[l]=w[l]||[]; w[l].push({'gtm.start':...}); ... gtm.js?id=i })(...)
 */
export function bootGtm(): boolean {
  try {
    if (typeof window === "undefined" || typeof document === "undefined") return false;
    const id = containerId();
    if (!id) return false;
    if (document.getElementById(SCRIPT_ID)) return true;

    const dataLayerName = "dataLayer";
    const w = window as Window & { dataLayer?: unknown[] };
    w.dataLayer = w.dataLayer ?? [];
    w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });

    const firstScript = document.getElementsByTagName("script")[0];
    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`;
    if (firstScript?.parentNode) {
      firstScript.parentNode.insertBefore(script, firstScript);
    } else {
      document.head.appendChild(script);
    }
    return true;
  } catch {
    return false;
  }
}
