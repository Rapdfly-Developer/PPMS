"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Eye } from "lucide-react";
import { VIEWER_BEAT_MS, viewerPage } from "@/lib/viewer-pages";
import { bareName } from "@/lib/doctor-name";
import type { Viewer } from "@/lib/patient-viewers";

const API = "/api/patient-viewers";
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const initials = (name: string) => bareName(name).split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
const roleText = (role: string) => role === "HOSPITAL" ? "Hospital Admin" : role.charAt(0).toUpperCase() + role.slice(1).toLowerCase().replace(/_/g, " ");

/** The names of everyone else who has the same page open right now. */
export function PatientViewers() {
  const page = viewerPage(usePathname());
  return <Viewers key={page} page={page} />;
}

function Viewers({ page }: { page: string }) {
  const [viewers, setViewers] = useState<Viewer[]>([]);

  useEffect(() => {
    let id = newId();
    let stopped = false;
    let refused = false;
    let last: Promise<void> = Promise.resolve();

    const beat = () => {
      if (stopped || refused || document.visibilityState !== "visible") return;
      const mine = id;
      last = (async () => {
        try {
          const res = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: mine, page }) });
          if (!res.ok || res.redirected) return;
          const { viewers: list } = (await res.json()) as { viewers: Viewer[] | null };
          if (list === null) refused = true;
          if (!stopped && mine === id) setViewers(list ?? []);
        } catch { /* offline or restarting: the next beat tries again */ }
      })();
    };
    // Sent as a beacon, so it still goes out while the page is closing
    const leave = () => { navigator.sendBeacon(API, JSON.stringify({ id, page, leave: true })); id = newId(); };
    const onVisibility = () => { if (document.visibilityState === "visible") beat(); else leave(); };

    beat();
    const timer = setInterval(beat, VIEWER_BEAT_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", leave);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", leave);
      // After a beat still on its way, so it cannot add the page back
      void last.finally(leave);
    };
  }, [page]);

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence initial={false}>
        {viewers.length > 0 && (
          <motion.div key="viewers" role="status" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: "easeOut" }}
            className="no-print sticky top-0 z-20 overflow-hidden border-b border-[var(--color-primary-200)] bg-[var(--color-primary-50)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1.5 lg:px-6">
              <span className="inline-flex items-center gap-1.5 text-caption sm:text-xs font-semibold text-[var(--color-primary-700)]"><Eye size={13} /> Viewing</span>
              {viewers.map((v) => (
                <span key={v.userId} title={roleText(v.role)} className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-caption sm:text-xs font-medium text-[var(--color-ink-800)]">
                  <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary-700)] text-micro font-bold leading-none text-white">{initials(v.name)}</span>
                  <span className="break-words">{v.name}</span>
                </span>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
