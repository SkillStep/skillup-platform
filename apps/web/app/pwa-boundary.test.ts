import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const serviceWorker = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const nextConfig = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
const manifest = readFileSync(new URL("./manifest.ts", import.meta.url), "utf8");
const layout = readFileSync(new URL("./layout.tsx", import.meta.url), "utf8");

describe("installable PWA privacy boundary", () => {
  it("excludes every private learner surface from service-worker caching", () => {
    for (const prefix of [
      "/api",
      "/admin",
      "/app",
      "/en/sign-in",
      "/en/onboarding",
      "/en/progress",
      "/en/learn",
    ]) {
      expect(serviceWorker).toContain(`"${prefix}"`);
    }
    expect(serviceWorker).toContain('cacheBoundary === "public"');
    expect(serviceWorker).toContain('cacheControl.includes("private")');
    expect(serviceWorker).toContain('cacheControl.includes("no-store")');
    expect(serviceWorker).toContain('robots.includes("noindex")');
  });

  it("declares explicit public caching instead of caching all navigations", () => {
    expect(nextConfig).toContain('X-SkillUp-Cacheable", value: "public"');
    expect(nextConfig).toContain('Cache-Control", value: "private, no-store"');
    expect(serviceWorker).not.toContain("caches.match(event.request).then");
  });

  it("provides install metadata, scalable icons and quiet update activation", () => {
    expect(manifest).toContain('display: "standalone"');
    expect(manifest).toContain('purpose: "maskable"');
    expect(manifest).toContain('url: "/en/skills"');
    expect(layout).toContain("<PwaStatus />");
    expect(serviceWorker).toContain('event.data?.type === "SKIP_WAITING"');
    const pwaStatus = readFileSync(new URL("./pwa-status.tsx", import.meta.url), "utf8");
    expect(pwaStatus).toContain('type: "SKIP_WAITING"');
    expect(pwaStatus).not.toContain("A reviewed SkillUp update is ready");
    expect(pwaStatus).not.toContain("Update safely");
  });

  it("keeps campaign landings outside the installed desktop PWA", () => {
    expect(manifest).toContain('scope: "/en"');
    expect(manifest).toContain('handle_links: "not-preferred"');
    expect(manifest).toContain('capture_links: "none"');
    expect(manifest).not.toMatch(/scope:\s*"\/"/);
    const pwaStatus = readFileSync(new URL("./pwa-status.tsx", import.meta.url), "utf8");
    expect(pwaStatus).toContain('scope: "/en"');
    const mainLanding = readFileSync(new URL("./mainLanding/page.tsx", import.meta.url), "utf8");
    const landing2 = readFileSync(new URL("./landing2/page.tsx", import.meta.url), "utf8");
    const landing3 = readFileSync(new URL("./landing3/page.tsx", import.meta.url), "utf8");
    const landing4 = readFileSync(new URL("./landing4/page.tsx", import.meta.url), "utf8");
    const landing5 = readFileSync(new URL("./landing5/page.tsx", import.meta.url), "utf8");
    const landing6 = readFileSync(new URL("./landing6/page.tsx", import.meta.url), "utf8");
    const landing7 = readFileSync(new URL("./landing7/page.tsx", import.meta.url), "utf8");
    expect(mainLanding).toContain("LandingBrowserEscape");
    expect(landing2).toContain("LandingBrowserEscape");
    expect(landing3).toContain("LandingBrowserEscape");
    expect(landing4).toContain("LandingBrowserEscape");
    expect(landing5).toContain("LandingBrowserEscape");
    expect(landing6).toContain("LandingBrowserEscape");
    expect(landing7).toContain("LandingBrowserEscape");
    const association = readFileSync(
      new URL("../public/.well-known/web-app-origin-association", import.meta.url),
      "utf8",
    );
    expect(association).toContain('"/landing2"');
    expect(association).toContain('"/landing3"');
    expect(association).toContain('"/landing4"');
    expect(association).toContain('"/landing5"');
    expect(association).toContain('"/landing6"');
    expect(association).toContain('"/landing7"');
    expect(association).toContain('"/mainLanding"');
    expect(association).toContain('"/en/*"');
    const pwaStatusPaths = readFileSync(new URL("./pwa-status.tsx", import.meta.url), "utf8");
    expect(pwaStatusPaths).toContain('"/landing3"');
    expect(pwaStatusPaths).toContain('"/landing4"');
    expect(pwaStatusPaths).toContain('"/landing5"');
    expect(pwaStatusPaths).toContain('"/landing6"');
    expect(pwaStatusPaths).toContain('"/landing7"');
  });

  it("does not surface an in-app install SkillUp prompt", () => {
    const pwaStatus = readFileSync(new URL("./pwa-status.tsx", import.meta.url), "utf8");
    expect(pwaStatus).not.toContain("Install SkillUp for quicker access");
    expect(pwaStatus).not.toContain("Install SkillUp");
    expect(pwaStatus).toContain("beforeinstallprompt");
    expect(pwaStatus).toContain("preventDefault");
  });

  it("does not show a reviewed update ready banner", () => {
    const pwaStatus = readFileSync(new URL("./pwa-status.tsx", import.meta.url), "utf8");
    expect(pwaStatus).not.toContain("A reviewed SkillUp update is ready");
    expect(pwaStatus).not.toContain("Update safely");
    expect(pwaStatus).not.toContain("waitingWorker");
  });
});
