/**
 * Google Analytics 4, started only after the visitor allows "analytics".
 * Runs on the public marketing pages only: the signed-in app (patient data)
 * never loads it. Does nothing when NEXT_PUBLIC_GA_ID is not set.
 */

import type { ConsentService, SafeEvent } from "./services";

const GA_ID = process.env.NEXT_PUBLIC_GA_ID;
const PUBLIC_PATHS = ["/", "/privacy", "/terms", "/refund"];

type GtagWindow = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void };

const onPublicPage = () => PUBLIC_PATHS.includes(window.location.pathname);

export const googleAnalytics: ConsentService = {
  id: "google-analytics",
  category: "analytics",
  cookiePrefixes: ["_ga"],
  start() {
    if (!GA_ID || !onPublicPage()) return;
    const w = window as GtagWindow;
    w.dataLayer = w.dataLayer || [];
    w.gtag = function () { w.dataLayer!.push(arguments); };
    w.gtag("js", new Date());
    w.gtag("config", GA_ID, { anonymize_ip: true });
    const s = document.createElement("script");
    s.async = true;
    s.id = "ga-script";
    s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(s);
  },
  stop() {
    if (GA_ID) (window as unknown as Record<string, boolean>)[`ga-disable-${GA_ID}`] = true;
  },
  track(event: SafeEvent) {
    const w = window as GtagWindow;
    if (GA_ID && w.gtag) w.gtag("event", event.name, { page: event.page });
  },
};
