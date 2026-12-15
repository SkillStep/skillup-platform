import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import "./globals.css";
import "./components.css";
import "./accessibility.css";
import { CampaignLandingsAnalytics } from "./campaign-landings-analytics";
import { GaRuntimeConfig } from "./ga-runtime-config";
import { Ga4Boot } from "./ga4-boot";
import { GtmBoot } from "./gtm-boot";
import { GtmRuntimeConfig } from "./gtm-runtime-config";
import { PwaStatus } from "./pwa-status";
import { TikTokRuntimeConfig } from "./tiktok-runtime-config";

const publicAppUrl = process.env["PUBLIC_APP_URL"] ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(publicAppUrl),
  applicationName: "SkillUp",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/skillup-icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/icons/skillup-icon.svg", type: "image/svg+xml" }],
  },
  title: {
    default: "SkillUp — Learn. Play. Level Up.",
    template: "%s | SkillUp",
  },
  description:
    "Build practical skills through short mobile-first learning games designed for Pakistani learners.",
  alternates: {
    canonical: "/en",
  },
  openGraph: {
    type: "website",
    locale: "en_PK",
    siteName: "SkillUp",
    title: "SkillUp — Learn. Play. Level Up.",
    description:
      "Build practical skills through short mobile-first learning games designed for Pakistani learners.",
    url: "/en",
  },
  twitter: {
    card: "summary",
    title: "SkillUp — Learn. Play. Level Up.",
    description: "Short practical learning games for Pakistani learners.",
  },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#4338CA",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <head>
        <GaRuntimeConfig />
        <GtmRuntimeConfig />
        <TikTokRuntimeConfig />
      </head>
      <body>
        <GtmBoot />
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <div id="main-content" tabIndex={-1}>
          {children}
        </div>
        <Ga4Boot />
        <CampaignLandingsAnalytics />
        <PwaStatus />
      </body>
    </html>
  );
}
