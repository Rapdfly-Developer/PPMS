"use client";

// The doctor's notes on an investigation with its time log button, the same in
// every module. Saves on its own shortly after typing stops.

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { Check, History, Pencil } from "lucide-react";
import { KeywordInput } from "./KeywordField";
import { INV_DOCTOR_NOTE_DEFAULTS } from "@/lib/investigation-keywords";
import type { InvNoteEdit } from "@/lib/investigation-note";
import { getInvestigationNoteLog, saveInvestigationNote } from "@/app/(app)/investigation-note-actions";

const SAVE_AFTER_MS = 1000;
const RETRY_AFTER_MS = 5000;
const DENSE_INPUT = "block w-full rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-[3px] text-sm leading-5 focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-500)]";

export function InvestigationNote({ orderId, testName, note, canEdit, paused = false, showLog = true, compact, dense = false, quiet = false, inputClassName, boxClassName }: {
  orderId: string;
  testName: string;
  note: string | null | undefined;
  canEdit: boolean;
  /** Hold saves for now (a signed visit being edited again). */
  paused?: boolean;
  showLog?: boolean;
  compact?: boolean;
  /** Same content with tighter spacing (the compact investigation cards). */
  dense?: boolean;
  /** Reads as text until its pencil is clicked (the frozen preview in OT). */
  quiet?: boolean;
  inputClassName?: string;
  /** The read-only box, for those who may not edit. */
  boxClassName?: string;
}) {
  const incoming = note ?? "";
  const [text, setText] = useState(incoming);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [writing, setWriting] = useState(false);
  const input = canEdit && (!quiet || writing);
  const latest = useRef(incoming);
  /** The text last sent to the server; anything else still has to be saved. */
  const sent = useRef(incoming);
  const saving = useRef(0);
  const live = useRef({ canEdit, paused });
  useEffect(() => { live.current = { canEdit, paused }; }, [canEdit, paused]);

  const change = (v: string) => { latest.current = v; setText(v); };

  // Edited in another module: take the new text unless something here is unsaved
  useEffect(() => {
    if (saving.current > 0 || latest.current !== sent.current || incoming === sent.current) return;
    sent.current = incoming;
    latest.current = incoming;
    setText(incoming);
  }, [incoming]);

  useEffect(() => {
    if (!canEdit || paused || text === sent.current) return;
    const timer = setTimeout(async () => {
      const before = sent.current;
      sent.current = text;
      saving.current++;
      try {
        const r = await saveInvestigationNote(orderId, text);
        setError(r.error ?? "");
      } catch {
        setError("Not saved. Trying again...");
        if (sent.current === text) sent.current = before;
        setTimeout(() => setRetry((n) => n + 1), RETRY_AFTER_MS);
      } finally {
        saving.current--;
      }
    }, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [text, canEdit, paused, orderId, retry]);

  // Leaving before the save has fired
  useEffect(() => () => {
    if (live.current.canEdit && !live.current.paused && latest.current !== sent.current) {
      void saveInvestigationNote(orderId, latest.current).catch(() => {});
    }
  }, [orderId]);

  if (!canEdit && !showLog && !text) return null;

  // An uploaded report's notes also work while the signed EMR waits for "Edit" (its tabs block clicks)
  return (
    <div className={`w-full ${showLog ? "pointer-events-auto select-text" : ""}`}>
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          {input ? (
            <KeywordInput
              compact={compact}
              dense={dense}
              fieldKey={`inv_doctor_notes:${testName}`}
              value={text}
              onChange={change}
              builtIns={INV_DOCTOR_NOTE_DEFAULTS[testName]}
              placeholder="Doctor's notes"
              className={inputClassName ?? (dense ? DENSE_INPUT : undefined)}
            />
          ) : (
            <div className={`${boxClassName ?? ""} whitespace-pre-wrap break-words`}>
              <span><span className="text-[var(--color-ink-400)]">Doctor&apos;s notes: </span>{text || (quiet ? <span className="text-[var(--color-ink-400)]">None yet</span> : "")}</span>
            </div>
          )}
        </div>
        {quiet && canEdit && (
          <button type="button" onClick={() => setWriting((w) => !w)} title={writing ? "Done (saved)" : "Edit the doctor's notes"} aria-label={writing ? "Done editing the doctor's notes" : "Edit the doctor's notes"}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[var(--color-border)] bg-white text-[var(--color-ink-500)] transition-colors hover:border-[var(--color-primary-400)] hover:text-[var(--color-primary-700)]">
            {writing ? <Check size={13} /> : <Pencil size={12} />}
          </button>
        )}
        {showLog && <NoteLogButton orderId={orderId} small={dense} />}
      </div>
      {error && <p className="mt-0.5 text-caption text-red-600">{error}</p>}
    </div>
  );
}

/** Small button beside the notes: opens the list of when they were edited. */
function NoteLogButton({ orderId, small }: { orderId: string; small: boolean }) {
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState<InvNoteEdit[] | null>(null);
  const [error, setError] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    setEdits(null);
    setError("");
    try {
      const r = await getInvestigationNoteLog(orderId);
      setEdits(r.edits);
      setError(r.error ?? "");
    } catch {
      setError("Could not load the time log.");
    }
  };

  return (
    <div ref={boxRef} data-overview-hide className="relative shrink-0 print:hidden">
      <button type="button" onClick={toggle} aria-expanded={open} title="Time log of the doctor's notes" aria-label="Time log of the doctor's notes"
        className={`grid ${small ? "h-7 w-7" : "h-8 w-8"} place-items-center rounded-lg border border-[var(--color-border)] bg-white text-[var(--color-ink-500)] transition-colors hover:border-[var(--color-primary-400)] hover:text-[var(--color-primary-700)]`}>
        <History size={13} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-lg border border-[var(--color-border)] bg-white py-1.5 text-left shadow-lg">
          <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-ink-400)]">Doctor&apos;s notes edited</p>
          {error ? <p className="px-3 py-1 text-xs text-red-600">{error}</p>
            : !edits ? <p className="px-3 py-1 text-xs text-[var(--color-ink-400)]">Loading...</p>
            : edits.length === 0 ? <p className="px-3 py-1 text-xs text-[var(--color-ink-400)]">No edits recorded.</p>
            : (
              <ul className="max-h-56 overflow-y-auto">
                {edits.map((e) => (
                  <li key={`${e.at}${e.by}`} className="px-3 py-1 text-xs leading-snug">
                    <span className="block font-medium text-[var(--color-ink-800)]">{format(new Date(e.at), "dd MMM yyyy, EEE, h:mm a")}</span>
                    <span className="block text-[var(--color-ink-500)]">{e.by}</span>
                  </li>
                ))}
              </ul>
            )}
        </div>
      )}
    </div>
  );
}
