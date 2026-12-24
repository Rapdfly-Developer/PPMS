"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 60_000;

/**
 * Keeps the IPD summary on the latest update while the page is open: checks when
 * the page opens, when its tab is looked at again, and every minute. (The shared
 * AutoRefresh leaves patient pages out.) Waits while someone is typing.
 */
export function IpdSummaryRefresh() {
  const router = useRouter();
  useEffect(() => {
    const check = () => {
      if (document.visibilityState !== "visible") return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) return;
      router.refresh();
    };
    check();
    const id = setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", check); };
  }, [router]);
  return null;
}
