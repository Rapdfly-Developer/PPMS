"use client";

// Asks before leaving the patient file (or the OT file) while something typed in it is not saved:
// Save, Discard or Keep editing. Works the same way as the EMR's ConsultationExitGuard
// (links, browser / top bar Back, reload), but only while there are unsaved edits.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, X } from "lucide-react";
import { setLeaveCheck } from "@/lib/leave-check";

export interface UnsavedSource {
  /** What is unsaved, as shown in the prompt. */
  label: string;
  /** Something the user should know about saving it. */
  hint?: string;
  /** Read at the moment of leaving. */
  dirty: () => boolean;
  /** For a form that saves itself: edits not sent yet, the only ones a reload or closing the browser tab can lose. */
  pending?: () => boolean;
  /** Returns an error message when it could not be saved. */
  save: () => Promise<string | undefined>;
  /** Called when the edits are discarded. Returns an error message when they could not be undone. */
  discard?: () => Promise<string | undefined>;
}

interface Guard {
  register: (s: RefObject<UnsavedSource>) => () => void;
  check: () => void;
  go: (href: string) => void;
  save: (label?: string) => Promise<string | undefined>;
}

const GuardContext = createContext<Guard | null>(null);

/** Registers a place that can hold unsaved edits. Does nothing outside a LeaveGuard. Returns a re-check for edits that do not re-render. */
export function useUnsaved(source: UnsavedSource): () => void {
  const guard = useContext(GuardContext);
  const ref = useRef(source);
  useEffect(() => guard?.register(ref), [guard]);
  useEffect(() => { ref.current = source; guard?.check(); });
  return useCallback(() => guard?.check(), [guard]);
}

/** Saves the unsaved edits of the file (only those under a label, if given). Returns an error message, if any. */
export function useSaveEdits(): (label?: string) => Promise<string | undefined> {
  const guard = useContext(GuardContext);
  return async (label) => guard?.save(label);
}

/** Go to another page from inside the file, asking first when there are unsaved edits. */
export function useLeaveTo(): (href: string) => void {
  const guard = useContext(GuardContext);
  const router = useRouter();
  return (href) => (guard ? guard.go(href) : router.push(href));
}

export function LeaveGuard({ exitHref, place = "the patient file", children }: {
  /** Where Back goes when the file was opened directly (nothing before it in the history). */
  exitHref: string;
  /** What is being left, as the prompt names it. */
  place?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const sources = useRef(new Set<RefObject<UnsavedSource>>());
  const [asking, setAsking] = useState<{ label: string; hint?: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Where the stopped navigation was heading; null is Back
  const target = useRef<string | null>(null);
  // Set once the user has chosen to leave
  const leaving = useRef(false);
  // An extra history entry for this page, added with the first unsaved edit, so Back can be caught
  const armed = useRef(false);

  const dirtyNow = useCallback(() => [...sources.current].map((s) => s.current).filter((s) => s.dirty()), []);

  const ask = useCallback((href: string | null) => {
    target.current = href;
    setError("");
    // One line per tab, even when two parts of it have edits
    const lines = dirtyNow().map((s) => ({ label: s.label, hint: s.hint }));
    setAsking(lines.filter((s, i) => lines.findIndex((x) => x.label === s.label && x.hint === s.hint) === i));
  }, [dirtyNow]);

  const guard = useMemo<Guard>(() => ({
    register: (s) => { sources.current.add(s); return () => { sources.current.delete(s); }; },
    check: () => {
      if (armed.current || leaving.current || dirtyNow().length === 0) return;
      armed.current = true;
      window.history.pushState({ ipdGuard: true }, "");
    },
    go: (href) => { if (dirtyNow().length > 0) ask(href); else router.push(href); },
    save: async (label) => {
      for (const ref of [...sources.current]) {
        const s = ref.current;
        if ((label && s.label !== label) || !s.dirty()) continue;
        try { const err = await s.save(); if (err) return err; } catch { return "Could not save. Check the connection and try again."; }
      }
      return undefined;
    },
  }), [dirtyNow, ask, router]);

  useEffect(() => {
    // Came back to the extra entry from another page: it is still there
    if (window.history.state?.ipdGuard) armed.current = true;

    const onClick = (e: MouseEvent) => {
      if (leaving.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      if (dirtyNow().length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      ask(url.pathname + url.search + url.hash);
    };

    const path = window.location.pathname;
    const onPop = () => {
      if (leaving.current || !armed.current || window.location.pathname !== path) return;
      if (dirtyNow().length > 0) {
        // Stay on the page, then ask
        window.history.pushState({ ipdGuard: true }, "");
        ask(null);
        return;
      }
      // Everything was saved meanwhile: that Back only used up the extra entry, so go back for real
      armed.current = false;
      window.history.back();
    };

    const onUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current || ![...sources.current].some((s) => (s.current.pending ?? s.current.dirty)())) return;
      e.preventDefault();
      e.returnValue = "";
    };

    // Capture: Next's <Link> has its own click handler, which must not run first
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirtyNow, ask]);

  // The top bar's search and notifications navigate without a link, so they check here first
  useEffect(() => setLeaveCheck((href) => {
    if (leaving.current || dirtyNow().length === 0) return false;
    ask(href);
    return true;
  }), [dirtyNow, ask]);

  const leave = () => {
    leaving.current = true;
    setAsking(null);
    const href = target.current;
    // The extra entry is replaced, so Back from the next page does not stop here twice
    if (href) { if (armed.current) router.replace(href); else router.push(href); }
    // Back: over the extra entry and the file itself
    else if (window.history.length > 2) window.history.go(-2);
    else router.replace(exitHref);
  };

  const finish = async (how: "save" | "discard") => {
    setBusy(true);
    setError("");
    // Read each one again at its turn: saving a note also changes the form it is in
    for (const ref of [...sources.current]) {
      const s = ref.current;
      if (!s.dirty()) continue;
      let err: string | undefined;
      try { err = await (how === "save" ? s.save() : s.discard?.()); } catch { err = `Could not ${how}. Check the connection and try again.`; }
      if (err) { setBusy(false); setError(`${s.label}: ${err}`); return; }
    }
    setBusy(false);
    leave();
  };
  const keep = () => { if (!busy) setAsking(null); };

  const btn = "inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-60";
  return (
    <GuardContext.Provider value={guard}>
      {children}
      {asking && (
        <div className="fixed inset-0 z-[210] flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
          role="dialog" aria-modal="true" aria-labelledby="ipd-leave-title" onClick={(e) => { if (e.target === e.currentTarget) keep(); }}>
          <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start gap-3 border-b border-[var(--color-border)] px-5 py-4">
              <span className="mt-0.5 shrink-0 text-amber-600"><AlertTriangle size={18} /></span>
              <div className="min-w-0 flex-1">
                <h2 id="ipd-leave-title" className="text-base font-bold text-[var(--color-ink-900)]">Save your edits?</h2>
                <p className="mt-1 text-sm text-[var(--color-ink-500)]">You are leaving {place} with unsaved edits. Do you wish to save them or discard them?</p>
                <ul className="mt-2 space-y-1">
                  {asking.map((s, i) => (
                    <li key={i} className="text-sm text-[var(--color-ink-500)]"><span className="font-semibold text-[var(--color-ink-800)]">{s.label}</span>{s.hint ? ` · ${s.hint}` : ""}</li>
                  ))}
                </ul>
                {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
              </div>
              <button type="button" disabled={busy} onClick={keep} aria-label="Keep editing" className="shrink-0 rounded-lg p-1.5 text-[var(--color-ink-400)] hover:bg-[var(--color-surface-sunken)] disabled:opacity-60"><X size={16} /></button>
            </div>
            <div className="flex flex-col-reverse gap-2 px-5 py-4 sm:flex-row sm:justify-end">
              <button type="button" disabled={busy} onClick={keep} className={`${btn} border border-[var(--color-border)] text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)]`}>Keep editing</button>
              <button type="button" disabled={busy} onClick={() => finish("discard")} className={`${btn} border border-red-200 bg-red-50 text-red-700 hover:bg-red-100`}>Discard</button>
              <button type="button" disabled={busy} onClick={() => finish("save")} className={`${btn} bg-[var(--color-primary-600)] text-white hover:bg-[var(--color-primary-700)]`}>
                {busy && <Loader2 size={14} className="animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}
    </GuardContext.Provider>
  );
}
