"use client";

// Opened from the patient banner: link another patient by relationship, as when registering a
// new patient, and see or remove the links made here.

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Loader2, Search, UsersRound, X } from "lucide-react";
import { linkPatients, searchPatientsToLink, unlinkPatients, type LinkCandidate } from "@/app/(app)/patient-link-actions";
import { MatchHighlight } from "@/components/ui/MatchHighlight";
import { RELATIONSHIP_CHIPS, type RelatedPatient } from "@/lib/relations";

const inputCls = "h-10 w-full rounded-xl border border-[var(--color-border)] bg-white px-3 text-sm text-[var(--color-ink-900)] placeholder:text-[var(--color-ink-500)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-500)]";
const sub = (p: LinkCandidate) => [p.udid, `${p.age}y ${p.sex.charAt(0)}`, p.mobile].filter(Boolean).join(" · ");

export function LinkPatientDialog({ patientId, patientName, people, onClose }: { patientId: string; patientName: string; people: RelatedPatient[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; list: LinkCandidate[] } | null>(null);
  const [picked, setPicked] = useState<LinkCandidate | null>(null);
  const [relation, setRelation] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) return;
    let stale = false;
    const t = setTimeout(() => {
      searchPatientsToLink(patientId, term)
        .then((list) => { if (!stale) setFound({ q: term, list }); })
        .catch(() => { if (!stale) setError("Could not search. Try again."); });
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [term, patientId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = (fn: () => Promise<{ error?: string }>, done: () => void) => start(async () => {
    setError("");
    const r = await fn().catch(() => ({ error: "Could not save. Check the connection and try again." }));
    if (r.error) setError(r.error); else done();
  });
  const list = found?.q === term ? found.list : null;

  return createPortal(
    // Clicks stay in the dialog: React would pass them on to the banner that opened it
    <div className="fixed inset-0 z-[210] flex items-center justify-center p-4" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} style={{ background: "rgba(15,23,42,0.45)" }}>
      <div role="dialog" aria-modal="true" aria-label="Link a patient" className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white text-[var(--color-ink-900)] shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold">Link a patient</h2>
            <p className="truncate text-xs text-[var(--color-ink-500)]">Related to {patientName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-[var(--color-ink-500)] hover:bg-[var(--color-surface-sunken)]"><X size={16} /></button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 pb-4">
          {people.length > 0 && (
            <ul className="divide-y divide-[var(--color-border)]">
              {people.map((p) => (
                <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
                  <UsersRound size={14} className="shrink-0 text-[var(--color-primary-600)]" />
                  <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{p.name}</b>{p.relation && <span className="text-[var(--color-ink-500)]"> · {p.relation}</span>}</span>
                  {p.linkId
                    ? <button type="button" disabled={pending} onBlur={() => setRemoving(null)}
                        onClick={() => (removing === p.linkId ? run(() => unlinkPatients(p.linkId!), () => setRemoving(null)) : setRemoving(p.linkId!))}
                        className={`shrink-0 rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-60 ${removing === p.linkId ? "bg-red-600 text-white" : "text-red-700 hover:bg-red-50"}`}>{removing === p.linkId ? "Remove link?" : "Remove"}</button>
                    : <span className="shrink-0 text-xs text-[var(--color-ink-500)]">From registration</span>}
                </li>
              ))}
            </ul>
          )}

          {picked ? (
            <>
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--color-primary-50)] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{picked.name}</p>
                  <p className="truncate text-xs text-[var(--color-ink-500)]">{sub(picked)}</p>
                </div>
                <button type="button" onClick={() => { setPicked(null); setRelation(""); }} className="shrink-0 text-xs font-semibold text-[var(--color-primary-700)] hover:underline">Change</button>
              </div>
              <div>
                <p className="mb-1.5 text-sm font-medium">{picked.name} is the patient&apos;s</p>
                <div className="flex flex-wrap gap-1.5">
                  {RELATIONSHIP_CHIPS.map((r) => (
                    <button key={r} type="button" aria-pressed={relation === r} onClick={() => setRelation(relation === r ? "" : r)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${relation === r ? "border-[var(--color-primary-700)] bg-[var(--color-primary-700)] text-white" : "border-[var(--color-border)] bg-white text-[var(--color-ink-700)] hover:border-[var(--color-primary-400)]"}`}>{r}</button>
                  ))}
                </div>
                <input value={relation} maxLength={40} onChange={(e) => setRelation(e.target.value)} aria-label="Relationship" placeholder="Or type a custom relationship" className={`${inputCls} mt-2`} />
              </div>
            </>
          ) : (
            <div>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-500)]" />
                <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setError(""); }} aria-label="Search patients" placeholder="Search by name, patient ID or mobile" className={`${inputCls} pl-9`} />
              </div>
              {term.length >= 2 && (
                <div className="mt-1.5 min-h-10">
                  {!list ? <p className="flex items-center gap-2 px-1 py-2 text-xs text-[var(--color-ink-500)]"><Loader2 size={13} className="animate-spin" /> Searching</p>
                    : list.length === 0 ? <p className="px-1 py-2 text-xs text-[var(--color-ink-500)]">No other patient matches.</p>
                    : (
                      <ul>
                        {list.map((p) => (
                          <li key={p.id}>
                            <button type="button" onClick={() => { setPicked(p); setError(""); }} className="w-full rounded-lg px-3 py-2 text-left hover:bg-[var(--color-primary-50)]">
                              <span className="block truncate text-sm font-medium"><MatchHighlight text={p.name} term={term} /></span>
                              <span className="block truncate text-xs text-[var(--color-ink-500)]">{sub(p)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                </div>
              )}
            </div>
          )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>

        {picked && (
          <div className="flex justify-end gap-2 border-t border-[var(--color-border)] px-5 py-3">
            <button type="button" onClick={onClose} className="rounded-lg px-3.5 py-2 text-sm font-medium text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)]">Cancel</button>
            <button type="button" disabled={pending || !relation.trim()} onClick={() => run(() => linkPatients(patientId, picked.id, relation), onClose)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-primary-700)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--color-primary-800)] disabled:opacity-50">
              {pending && <Loader2 size={14} className="animate-spin" />} Link patient
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
