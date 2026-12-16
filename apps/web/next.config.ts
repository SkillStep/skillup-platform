import path from "node:path";

import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

const monorepoRoot = path.join(process.cwd(), "../..");
// Next may already have loaded apps/web (no .env). Force-reload the monorepo root.
loadEnvConfig(monorepoRoot, process.env.NODE_ENV !== "production", undefined, true);

const privateRouteHeaders = [
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const publicRouteHeaders = [
  { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
  { key: "X-SkillUp-Cacheable", value: "public" },
];

const healthRouteHeaders = [
  { key: "Cache-Control", value: "no-store" },
  { key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
];

function httpsOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** Origins allowed for top-level payment form POST (JazzCash LinkWallet / hosted checkout). */
function paymentFormOrigins(): readonly string[] {
  const origins = new Set<string>([
    "https://onlinepayments.jazzcash.com.pk",
    "https://pgw.jazzcash.com.pk",
  ]);
  for (const key of ["JAZZCASH_PAYMENT_URL", "JAZZCASH_V11_LINK_URL"] as const) {
    const origin = httpsOrigin(process.env[key]);
    if (origin) origins.add(origin);
  }
  return [...origins];
}

const analyticsScriptHosts = "https://www.googletagmanager.com https://analytics.tiktok.com";
const analyticsConnectHosts = [
  "https://www.googletagmanager.com",
  "https://www.google-analytics.com",
  "https://*.google-analytics.com",
  "https://analytics.google.com",
  "https://*.analytics.google.com",
  "https://stats.g.doubleclick.net",
  "https://analytics.tiktok.com",
  "https://analytics-ipv6.tiktok.com",
  "https://analytics-ipv6.tiktokw.us",
  "https://business-api.tiktok.com",
].join(" ");
const analyticsImageHosts =
  "https://www.googletagmanager.com https://www.google-analytics.com https://*.google-analytics.com https://stats.g.doubleclick.net https://analytics.tiktok.com";
const scriptPolicy =
  process.env.NODE_ENV === "production"
    ? `script-src 'self' 'unsafe-inline' ${analyticsScriptHosts}`
    : `script-src 'self' 'unsafe-inline' 'unsafe-eval' ${analyticsScriptHosts}`;
const formAction = ["form-action 'self'", ...paymentFormOrigins()].join(" ");
const contentSecurityPolicy = [
  "default-src 'self'",
  scriptPolicy,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${analyticsImageHosts}`,
  "font-src 'self'",
  `connect-src 'self' ${analyticsConnectHosts}`,
  "manifest-src 'self'",
  "worker-src 'self' blob: https://www.googletagmanager.com",
  // GTM noscript iframe (ns.html). Does not weaken frame-ancestors.
  "frame-src https://www.googletagmanager.com",
  "object-src 'none'",
  "base-uri 'self'",
  formAction,
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Do not put API_BASE_URL / PUBLIC_APP_URL in `env` — Next inlines those at
  // image build time and staging/production Docker must read them at runtime.
  // Monorepo-root .env is loaded above via loadEnvConfig for local Turbopack.
  compress: true,
  images: {
    deviceSizes: [640, 750, 828, 1080, 1200, 1440, 1920, 2048],
    imageSizes: [96, 128, 256, 384, 512, 640, 768],
    qualities: [75, 90],
  },
  output: "standalone",
  outputFileTracingRoot: path.join(process.cwd(), "../.."),
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@skillup/discoverability", "@skillup/ui"],
  typedRoutes: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "Origin-Agent-Cluster", value: "?1" },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
          },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      {
        source: "/.well-known/web-app-origin-association",
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        ],
      },
      {
        source: "/api/health",
        headers: healthRouteHeaders,
      },
      {
        source: "/en",
        headers: publicRouteHeaders,
      },
      {
        source: "/en/(skills|categories|paths|pricing)/:path*",
        headers: publicRouteHeaders,
      },
      {
        source: "/mainLanding",
        headers: publicRouteHeaders,
      },
      {
        source: "/mainLanding2",
        headers: publicRouteHeaders,
      },
      {
        source: "/landing",
        headers: publicRouteHeaders,
      },
      {
        // Matches /landing2, /landing3, … /landing99 (future TikTok pages).
        source: "/landing:num(\\d+)",
        headers: publicRouteHeaders,
      },
      {
        source: "/landing3",
        headers: publicRouteHeaders,
      },
      {
        source: "/landing4",
        headers: publicRouteHeaders,
      },
      {
        source: "/landing5",
        headers: publicRouteHeaders,
      },
      {
        source: "/landing6",
        headers: publicRouteHeaders,
      },
      {
        source: "/landing7",
        headers: publicRouteHeaders,
      },
      {
        source: "/offline",
        headers: publicRouteHeaders,
      },
      {
        source: "/:locale(en|ur)/(sign-in|sign-up|onboarding|progress|account|admin)/:path*",
        headers: privateRouteHeaders,
      },
      {
        source: "/:locale(en|ur)/learn/:path*",
        headers: privateRouteHeaders,
      },
    ];
  },
};

export default nextConfig;
