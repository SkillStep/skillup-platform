"use client";

import { useEffect, useState } from "react";

import styles from "./pwa-status.module.css";

export function PwaStatus() {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    setOnline(navigator.onLine);
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Suppress the browser install affordance; do not show an in-app install prompt.
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);

    // Do not register a worker from campaign landings — keep those URLs browser-only.
    // Any /landingN is covered (future TikTok pages need no pwa-status edit).
    const path = window.location.pathname;
    const onCampaignLanding =
      path === "/mainLanding" ||
      path === "/mainLanding2" ||
      path === "/landing" ||
      /^\/landing\d+$/.test(path);

    if ("serviceWorker" in navigator && !onCampaignLanding) {
      // Scope matches the web app manifest (/en) so campaign landings stay browser-only.
      // Activate waiting updates quietly — never show an "update ready" banner.
      void navigator.serviceWorker.register("/sw.js", { scope: "/en" }).then((registration) => {
        const activateQuietly = (worker: ServiceWorker | null | undefined) => {
          worker?.postMessage({ type: "SKIP_WAITING" });
        };

        if (registration.waiting) activateQuietly(registration.waiting);

        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              activateQuietly(worker);
            }
          });
        });
      });
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
    };
  }, []);

  if (online) return null;

  return (
    <aside className={styles["status"]} aria-live="polite" aria-label="Application status">
      <p>
        You are offline. Public pages may use a saved copy; account, gameplay and progress actions
        wait for a secure connection.
      </p>
    </aside>
  );
}
