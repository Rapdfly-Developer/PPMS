"use client";

// The OT notes written in the OT module. One copy stays in OT; this view also
// shows the copy added to the IPD file (read-only there).
import { format } from "date-fns";
import { CheckCircle2, OctagonX } from "lucide-react";
import { abortStepText, abortedStep, followStep, isOtNotesCopy, type OtNotesCopy } from "@/lib/ot";
import type { OtNotesData } from "@/lib/ipd-forms";
import { OtNotesForm, type FileInfo } from "./IpdForms";

const t = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE, h:mm a") : "-");

/** How the operation went and its times. The details of an eventful one are under Events / complications. */
export function OtResultBanner({ value }: { value: OtNotesCopy }) {
  const times = value.times ?? { shiftedToOt: null, begun: null, anaesthesia: null, ended: null, aborted: null };
  const points: { label: string; at: string | null; stop?: boolean }[] = [
    { label: "Shifted to OT", at: times.shiftedToOt },
    { label: "Operation begun", at: times.begun },
    { label: "Anaesthesia", at: times.anaesthesia },
    times.aborted ? { label: "Aborted", at: times.aborted, stop: true } : { label: "Operation ended", at: times.ended },
  ];
  return (
    <div className="space-y-2">
      {value.result === "ABORTED" && value.abort ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <p className="flex items-center gap-1.5 font-semibold"><OctagonX size={14} /> Operation aborted</p>
          <p className="mt-1">At <b>{t(value.abort.at)}</b> · at step: <b>{abortStepText(value.abort, abortedStep(value))}</b></p>
          <p className="mt-0.5">Reason: {value.abort.reason || "-"}{value.abort.by ? ` · by ${value.abort.by}` : ""}</p>
        </div>
      ) : value.result === "EVENTFUL" ? null : (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800 flex items-center gap-2">
          <CheckCircle2 size={14} /> Uneventful
        </div>
      )}
      {/* The times as points on one line: down the side on a phone, across on wider screens */}
      <ol className="grid grid-cols-1 rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 sm:grid-cols-4">
        {points.map((p, i) => (
          <li key={p.label} className="relative pb-3 pl-6 last:pb-0 sm:pb-0 sm:pl-0 sm:pr-3 sm:pt-5">
            {i < points.length - 1 && (
              <span aria-hidden className="absolute bottom-0 left-[5px] top-2 w-0.5 bg-[var(--color-border)] sm:bottom-auto sm:left-0 sm:right-0 sm:top-[5px] sm:h-0.5 sm:w-auto" />
            )}
            <span aria-hidden className={`absolute left-0 top-1 h-3 w-3 rounded-full border-2 sm:top-0 ${!p.at ? "bg-white" : p.stop ? "!border-red-600 bg-red-600" : "!border-[var(--color-primary-600)] bg-[var(--color-primary-600)]"}`} />
            <p className="text-[11.5px] font-medium text-[var(--color-ink-500)]">{p.label}</p>
            {p.at ? (
              <>
                <p className={`text-sm font-bold tabular-nums ${p.stop ? "text-red-700" : "text-[var(--color-ink-900)]"}`}>{format(new Date(p.at), "h:mm a")}</p>
                <p className="text-xs tabular-nums text-[var(--color-ink-500)]">{format(new Date(p.at), "d MMM yyyy, EEE")}</p>
              </>
            ) : <p className="text-sm text-[var(--color-ink-400)]">Not recorded</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function OtNotesView({ value, f, editable = false, onChange, onAdopt, template }: {
  value: OtNotesCopy | OtNotesData | null | undefined;
  f: FileInfo;
  editable?: boolean;
  onChange?: (v: OtNotesCopy) => void;
  /** A change that is not the user's own edit (the surgery following the file). */
  onAdopt?: (v: OtNotesCopy) => void;
  template?: string[];
}) {
  if (!value) return <p className="text-sm italic text-[var(--color-ink-400)]">No OT notes yet.</p>;
  const copy = value as OtNotesCopy;
  const at = isOtNotesCopy(value) ? abortedStep(value) : -1;
  return (
    <div className="space-y-3">
      {isOtNotesCopy(value) && <OtResultBanner value={value} />}
      <OtNotesForm
        value={copy}
        change={(v) => onChange?.({ ...copy, ...v, ...(copy.abort ? { abort: { ...copy.abort, stepNo: followStep(copy.steps ?? [], v.steps ?? [], at) } } : {}) })}
        adopt={onAdopt ? (g) => onAdopt({ ...copy, ...g(copy) }) : undefined}
        saveNow={async () => undefined}
        editable={editable}
        canLog={false}
        addLog={async () => undefined}
        log={[]}
        f={f}
        abortedAt={at}
        abortReason={copy.abort?.reason}
        eventful={copy.result === "EVENTFUL"}
        template={template ?? copy.steps ?? []}
      />
    </div>
  );
}
