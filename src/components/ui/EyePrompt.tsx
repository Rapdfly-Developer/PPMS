"use client";

import { useState, useTransition } from "react";
import { SURGERY_EYES } from "@/lib/surgery-eye";

const LABEL: Record<string, string> = { RE: "Right eye", LE: "Left eye", OU: "Both eyes" };

/** Asked when a surgery has no eye recorded, before the step that needs it. */
export function EyePrompt({ surgery, save, onSaved, onCancel }: {
  surgery: string | null; save: (eye: string) => Promise<{ error?: string }>; onSaved: () => void; onCancel: () => void;
}) {
  const [eye, setEye] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const submit = () => start(async () => {
    setError("");
    try {
      const r = await save(eye);
      if (r.error) setError(r.error); else onSaved();
    } catch { setError("Could not save the eye. Try again."); }
  });
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div role="dialog" aria-modal="true" aria-label="Which eye is the surgery for?" className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <p className="mb-2 text-sm font-semibold text-[var(--color-ink-900)]">Which eye is the surgery for?</p>
        <p className="mb-4 text-sm leading-relaxed text-[var(--color-ink-500)]">{surgery || "This surgery"} has no laterality recorded. It is needed to go ahead.</p>
        <div className="grid grid-cols-3 gap-2">
          {SURGERY_EYES.map((e) => (
            <button key={e} type="button" aria-pressed={eye === e} onClick={() => { setEye(e); setError(""); }}
              className={`rounded-xl border py-2 text-center transition-colors ${eye === e ? "border-[var(--color-primary-600)] bg-[var(--color-primary-600)] text-white" : "border-[var(--color-border)] text-[var(--color-ink-700)] hover:border-[var(--color-primary-300)] hover:bg-[var(--color-primary-50)]"}`}>
              <span className="block text-sm font-bold">{e}</span>
              <span className="block text-[11px]">{LABEL[e]}</span>
            </button>
          ))}
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-xl border border-[var(--color-border)] bg-white px-4 py-2 text-sm font-medium text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)] transition-colors">Cancel</button>
          <button type="button" disabled={!eye || pending} onClick={submit} className="rounded-xl bg-[var(--color-primary-600)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--color-primary-700)] disabled:opacity-50 transition-colors">Save and continue</button>
        </div>
      </div>
    </div>
  );
}
