"use client";

// Shown once a discharge is signed: the patient goes to the Patient Library now, or stays in
// IPD and goes on their own at the end of the next day (that is already set when they are discharged).

import { useState, useTransition } from "react";
import { addDays, format } from "date-fns";
import { CheckCircle2, Loader2 } from "lucide-react";
import { sendToLibrary } from "../actions";

export function LibraryPrompt({ admissionId, name, onDone }: { admissionId: string; name: string; onDone: () => void }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [lastDay] = useState(() => format(addDays(new Date(), 1), "d MMMM, EEEE"));
  const send = () => start(async () => {
    setError("");
    try {
      const r = await sendToLibrary(admissionId);
      if (r.error) setError(r.error); else onDone();
    } catch { setError("Could not send. Check the connection and try again."); }
  });
  const btn = "inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60";
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-labelledby="library-prompt-title">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700"><CheckCircle2 size={14} /> {name} is discharged</p>
        <h2 id="library-prompt-title" className="mt-1.5 text-base font-bold text-[var(--color-ink-900)]">Send to the Patient Library now?</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--color-ink-500)]">If not, the patient stays in IPD and moves to the Patient Library on their own at the end of tomorrow ({lastDay}).</p>
        {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row">
          <button type="button" disabled={pending} onClick={onDone} className={`${btn} border border-[var(--color-border)] text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)]`}>Keep in IPD until tomorrow</button>
          <button type="button" disabled={pending} onClick={send} className={`${btn} bg-[var(--color-primary-600)] text-white hover:bg-[var(--color-primary-700)]`}>
            {pending && <Loader2 size={14} className="animate-spin" />} Send now
          </button>
        </div>
      </div>
    </div>
  );
}
