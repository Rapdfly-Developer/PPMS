"use client";

import { isEmrCopy } from "@/lib/ipd-emr-copy";
import { useEffect, useMemo, useRef, useState, useTransition, type RefObject } from "react";
import Link from "next/link";
import { LinkPatientButton } from "@/components/ui/LinkPatientButton";
import { RelatedPatients } from "@/components/ui/RelatedPatients";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import {
  User, FolderOpen, CheckCircle2, Circle, ShieldCheck, Play, Syringe, Square, BedDouble, OctagonX, Lock,
  ChevronDown, ChevronUp, AlertTriangle, Loader2, Save, LogOut, Phone, Printer, Hash, FileText, Unlock, Check, X, RotateCcw } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { ComplaintChips } from "@/components/ui/ComplaintChips";
import { EyePrompt } from "@/components/ui/EyePrompt";
import { setAdmissionEye } from "../../surgery-eye-actions";
import { fileHref } from "@/lib/file-href";
import { printInPlace } from "@/lib/print-in-place";
import { reopenDischarge, isDischargeData, tabColour, wardTypeText, OT_DRAFT_TABS, OT_VIEW_ONLY_TABS, type DischargeData } from "@/lib/ipd";
import { type OtNotesData } from "@/lib/ipd-forms";
import {
  ABORT_REASON_KEYWORDS, ANAESTHESIA_DELAY_KEYWORDS, ANAESTHESIA_DELAY_MIN, EVENT_REASON_KEYWORDS, INTRAOP_KEYWORDS,
  OT_STAGE_LABEL, POSTOP_KEYWORDS, SHIFT_DELAY_KEYWORDS, SHIFT_DELAY_MIN, STEP_KEYWORDS_FALLBACK, abortStepText, abortedStep, buildOtNotesCopy, eventText,
  isAbortedNotesKey, minutesBetween, otNotesLockAt, otNotesOpen, otStage, stepKeywords, withOutcome, type OtNotesCopy, type OtOutcome, type OtStop, type VerifyMap } from "@/lib/ot";
import { SaveIndicator } from "@/lib/useAutoSave";
import { useDischargeDraft } from "../../ipd/[admissionId]/useDischargeDraft";
import { LeaveGuard, useSaveEdits, useUnsaved } from "../../ipd/[admissionId]/LeaveGuard";
import { unsignedConsents, unsignedText } from "@/lib/consent-lock-state";
import { LibraryPrompt } from "../../ipd/[admissionId]/LibraryPrompt";
import { DoctorNotes, ErrorLine, FormPanel, LongSummary, Modal, dischargeCtx, summaryTitle, type Can, type FileData } from "../../ipd/[admissionId]/PatientFile";
import { CompletedRecord, type RecordTab } from "./CompletedRecord";
import type { CounsellingDetailData } from "../../counselling/[visitId]/CounsellingDetail";
import { OtNotesView } from "../../ipd/[admissionId]/OtNotesView";
import { PatientPhoto } from "../../emr/[udid]/PatientPhoto";
import { AbortedSteps, Seg, type EducationPart } from "../../ipd/[admissionId]/IpdForms";
import { ChromeTabBar, type ChromeTab } from "@/components/ui/ChromeTabBar";
import { DischargeEditor } from "../../ipd/[admissionId]/DischargeEditor";
import { ChipRow, SuggestField, removeCsv, replaceTail, useCustomOptions } from "../../ipd/[admissionId]/customOptions";
import { FIELD_OPTIONS } from "@/lib/ipd-field-options";
import { useSuggest } from "@/components/ui/Suggest";
import {
  abortOperation, anaesthesiaAdministered, beginOperation, confirmOtVerified, correctOtTime, dischargeFromOt, endOperation,
  freezeFormsOnOpen, freezeOtNotes, requestOtDischargeOtp, saveOtNotes, saveOtOutcome, saveOtWardForm, sendToOtAgain, shiftToWard, uncheckOtStop, unfreezeOtNotes } from "../actions";

/* ── Types ─────────────────────────────────────────────────────────────── */

export interface OtCaseData {
  verified: VerifyMap;
  confirmedAt: string | null; confirmedBy: string | null;
  begunAt: string | null; begunBy: string | null;
  anaesthesiaAt: string | null; anaesthesiaBy: string | null; anaesthesiaDelayReason: string | null;
  endedAt: string | null; endedBy: string | null;
  abortedAt: string | null; abortedBy: string | null; abortReason: string | null; abortStep: string | null;
  outcomeSavedAt: string | null;
  eventful: boolean; eventReason: string; eventStep: string; intraOp: string; postOp: string;
  otNotesChoice: string | null; wardNotesChoice: string | null;
  otNotes: OtNotesCopy | null; otNotesSavedAt: string | null; otNotesSavedBy: string | null;
  shiftedToWardAt: string | null; shiftedToWardBy: string | null; shiftDelayReason: string | null;
  dischargedFromOt: boolean;
  dischargeSavedInOt: boolean;
}

interface OtCan { verify: boolean; operate: boolean; notes: boolean; shiftWard: boolean; shiftOt: boolean; discharge: boolean; ipd: boolean; profile: boolean }
type Item = { key: string; title: string; display: boolean };
/** Saves for what is typed but not saved yet, by panel: run before a step that closes those panels. */
type Unsaved = RefObject<Map<string, () => Promise<string | undefined>>>;

/** Keeps a panel's save in the list while it has unsaved edits. */
function useKeep(unsaved: Unsaved | undefined, key: string, dirty: boolean, save: () => Promise<string | undefined>) {
  useEffect(() => {
    if (!unsaved || !dirty) return;
    const list = unsaved.current;
    list.set(key, save);
    return () => { list.delete(key); };
  });
}

const fmtTime = (iso: string | null) => (iso ? format(new Date(iso), "h:mm a") : "-");
const fmtFull = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE, h:mm a") : "-");
const fmtDay = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE") : "-");
const istDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const inputCls = "w-full rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-sm text-[var(--color-ink-800)] placeholder:text-[var(--color-ink-300)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent";
const labelCls = "text-[10.5px] font-bold tracking-wider text-[var(--color-ink-500)] uppercase block mb-1";
const btnPrimary = "inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-[var(--color-primary-600)] text-white hover:bg-[var(--color-primary-700)] disabled:opacity-60 transition-colors";
const btnBanner = "inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-white ring-1 ring-white/25 transition-[background-color,color,transform] duration-200 hover:bg-white hover:text-[#0A6C6C] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white motion-reduce:transition-none";
const btnGhost = "inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)] disabled:opacity-60 transition-colors";
const btnDanger = "inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-700 hover:bg-red-50 disabled:opacity-60 transition-colors";

const READ_ONLY: Can = { edit: false, admit: false, shiftOt: false, discharge: false, doctorNotes: false, profile: false };

/* ── Small pieces ──────────────────────────────────────────────────────── */

/**
 * A keyword box with type-ahead: suggestions as you type (most used first),
 * Enter or a click picks, "Save as a keyword" keeps new text for next time.
 * Only the top 5 quick picks show under it. `single` (the step) lists the
 * surgery's steps in order, numbered, as soon as the box is focused.
 */
function KeywordBox({ label, value, onChange, keywords, storeKey, rows = 2, placeholder, single, inline }: {
  label: string; value: string; onChange: (v: string) => void; keywords: readonly string[]; storeKey: string; rows?: number; placeholder?: string; single?: boolean;
  /** Show the list in the page flow (inside dialogs, so it is not cut off). */
  inline?: boolean;
}) {
  const o = useCustomOptions(storeKey, keywords);
  const has = (k: string) => value.split(/[,;\n]\s*/).map((x) => x.trim()).includes(k);
  const toggle = (k: string) => {
    if (has(k)) onChange(value.split(/,\s*/).filter((x) => x.trim() !== k).join(", "));
    else onChange(value.trim() ? `${value.trim().replace(/[,;]$/, "")}, ${k}` : k);
  };
  const stepSuggest = useSuggest({
    ns: `ipd_${storeKey}`, term: single ? value : "", options: o.all, keepOrder: true, openOnFocus: true, numbered: true, max: 40, inline,
    onPick: (x) => onChange(x),
    onAddNew: (x) => { const t = o.add(x); if (t) onChange(t); },
    onRemove: o.remove, canRemove: o.isCustom,
  });
  if (single) {
    return (
      <div>
        <label className={labelCls}>{label}</label>
        <div className="relative">
          <input {...stepSuggest.inputProps} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ? `${placeholder} · or pick from the list` : "Pick from the list or type"} className={inputCls} />
          {stepSuggest.menu}
        </div>
      </div>
    );
  }
  return (
    <div>
      <label className={labelCls}>{label}</label>
      <SuggestField storeKey={storeKey} builtIns={keywords} value={value} onChange={onChange} apply={(v, pick) => replaceTail(v, pick)}>
        {(sp) => <textarea {...sp} value={value} onChange={(e) => onChange(e.target.value)} rows={rows} placeholder={placeholder ?? "Type to search keywords, or write freely"} className={`${inputCls} resize-y`} />}
      </SuggestField>
      <div className="mt-1.5"><ChipRow storeKey={storeKey} builtIns={keywords} isOn={has} onPick={toggle} limit={5} /></div>
    </div>
  );
}

function ReasonDialog({ title, message, keywords, storeKey, confirmLabel, pending, error, onConfirm, onClose }: {
  title: string; message: string; keywords: readonly string[]; storeKey: string; confirmLabel: string; pending: boolean; error: string;
  onConfirm: (reason: string) => void; onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-sm text-[var(--color-ink-600)] mb-3">{message}</p>
      <KeywordBox label="Reason" value={reason} onChange={setReason} keywords={keywords} storeKey={storeKey} rows={2} />
      <div className="mt-4 space-y-3">
        <ErrorLine text={error} />
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className={btnGhost}>Cancel</button>
          <button disabled={pending || !reason.trim()} onClick={() => onConfirm(reason)} className={btnPrimary}>{confirmLabel}</button>
        </div>
      </div>
    </Modal>
  );
}

/** The patient lying on a wheeled stretcher, seen from the side. */
function StretcherIcon({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5" cy="9.5" r="2.3" fill="currentColor" stroke="none" />
      <path d="M9.5 11.5V9.5h7.5a4 4 0 0 1 4 2z" fill="currentColor" />
      <path d="M2 14.5h20M7 14.5v3M17 14.5v3" />
      <circle cx="7" cy="19.3" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="17" cy="19.3" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * The OT timeline as a metro line under the patient banner: one stop per step, the line filled up to the stop
 * reached, the patient on a stretcher on the way to the next one. Every stop is a checkbox. On opening the page the
 * line draws itself and the stops pop in one after the other; later the line and the stretcher glide to the new stop.
 */
type Stop = { key: OtStop; label: string; at: string | null; by?: string | null; bad?: boolean };
const GLIDE = "duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";
function MetroLine({ stops, last, disabled, hint, onToggle }: { stops: Stop[]; last: number; disabled: boolean; hint: (i: number) => string; onToggle: (i: number) => void }) {
  // "start": nothing drawn yet; "intro": drawing, stop by stop; "ready": later changes move without the stagger
  const [phase, setPhase] = useState<"start" | "intro" | "ready">("start");
  useEffect(() => {
    const raf = requestAnimationFrame(() => setPhase("intro"));
    const t = setTimeout(() => setPhase("ready"), 1200);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, []);
  const n = stops.length;
  const drawn = phase !== "start";
  const atEnd = last >= n - 1;
  const inset = `${50 / n}%`; // the track runs from the middle of the first stop to the middle of the last one
  return (
    <div className="overflow-x-auto pt-1.5 [scrollbar-width:none]">
      <div className="relative min-w-[32rem]">
        <div aria-hidden className="absolute top-[12px] h-1 rounded-full bg-[var(--color-border)]" style={{ left: inset, right: inset }}>
          <div className={`absolute inset-0 origin-left rounded-full bg-gradient-to-r from-[var(--color-primary-600)] to-[var(--color-primary-400)] transition-transform ${GLIDE}`}
            style={{ transform: `scaleX(${drawn ? last / (n - 1) : 0})` }} />
          {/* As wide as the track, so moving it by a percentage moves the stretcher along the track */}
          <div className={`absolute inset-x-0 top-1/2 z-[1] transition-[transform,opacity] ${GLIDE}`}
            style={{ transform: `translateX(${drawn ? (atEnd ? 100 : ((last + 0.5) / (n - 1)) * 100) : 0}%)`, opacity: drawn && !atEnd ? 1 : 0 }}>
            <span className="absolute -translate-x-1/2 -translate-y-1/2 inline-flex size-7 items-center justify-center rounded-full bg-white text-[var(--color-primary-700)] ring-2 ring-[var(--color-primary-500)] shadow-md">
              <StretcherIcon size={19} />
            </span>
          </div>
        </div>
        <ol aria-label="OT timeline" className="relative grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {stops.map((s, i) => {
            const done = !!s.at;
            const on = done && drawn;
            const next = i === last + 1;
            const delay = phase === "intro" ? { transitionDelay: `${i * 90}ms` } : undefined;
            return (
              <li key={s.key} className="flex justify-center">
                <button type="button" role="checkbox" aria-checked={done} disabled={disabled} title={hint(i)} onClick={() => onToggle(i)}
                  className="group flex flex-col items-center rounded-lg px-2 pt-1 pb-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary-400)]">
                  <span className="relative inline-flex size-5 transition-transform duration-200 ease-out group-hover:scale-110 group-active:scale-95 motion-reduce:transition-none">
                    {next && <span aria-hidden className="absolute inset-0 rounded-full bg-[var(--color-primary-300)] motion-safe:animate-ping [animation-duration:2.2s]" />}
                    <span className={`absolute inset-0 rounded-full border-2 bg-white transition-colors duration-300 ${next ? "border-[var(--color-primary-500)]" : "border-[var(--color-ink-300)]"}`} />
                    <span style={delay}
                      className={`absolute inset-0 inline-flex items-center justify-center rounded-full shadow-sm transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] motion-reduce:transition-none ${
                        s.bad ? "bg-red-600 text-white" : "bg-[var(--color-primary-600)] text-white"} ${on ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}>
                      {s.bad ? <X size={12} strokeWidth={3.5} /> : <Check size={12} strokeWidth={3.5} />}
                    </span>
                  </span>
                  <span className={`mt-1 text-micro font-semibold leading-tight whitespace-nowrap transition-colors duration-300 ${s.bad ? "text-red-700" : done ? "text-[var(--color-ink-800)]" : next ? "text-[var(--color-primary-700)]" : "text-[var(--color-ink-400)]"}`}>{s.label}</span>
                  <span className={`text-micro leading-tight tabular-nums transition-colors duration-300 ${done ? "text-[var(--color-ink-500)]" : "text-[var(--color-ink-300)]"}`} suppressHydrationWarning>{done ? fmtTime(s.at) : "--:--"}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** From a time to another (or to now while still running), as "45m", "1h 20m" or "2d 3h". */
const span = (from: string, to: string | null, now: number) => {
  const m = Math.max(0, Math.floor(((to ? new Date(to).getTime() : now) - new Date(from).getTime()) / 60000));
  const h = Math.floor(m / 60);
  if (h >= 24) return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h / 24}d`;
  return h > 0 ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m`;
};


/** The form tabs: only the open form is on the page, so what is typed in it is saved before another one opens. */
function FormTabs({ activeId, tabs, onSelect, onError }: { activeId: string; tabs: ChromeTab[]; onSelect: (key: string) => void; onError: (error: string) => void }) {
  const saveEdits = useSaveEdits();
  return <ChromeTabBar label="Forms to verify" activeId={activeId} tabs={tabs} dragDisabled
    onSelect={async (k) => { const error = await saveEdits(); if (error) onError(error); else onSelect(k); }} />;
}

/* ── Page ──────────────────────────────────────────────────────────────── */

export function OtFile({ d, oc, items: given, draft, can, counselling = null, startTab = "notes" }: {
  d: FileData; oc: OtCaseData; items: Item[]; draft: OtNotesData; can: OtCan;
  /** Once the operation is completed: its counselling, and the tab to open on. */
  counselling?: CounsellingDetailData | null; startTab?: RecordTab;
}) {
  // The long summary shows its day and date (or Today's)
  const items = given.map((i) => (i.key === "summary" ? { ...i, title: summaryTitle(d.visitDate) } : i));
  const router = useRouter();
  const refresh = () => router.refresh();
  // As otRequiredKeys: the view-only tabs and the Draft OT Notes are not counted; Patient Education and the Diet Chart are frozen apart
  const required = items.flatMap((i) => (i.key === "education" ? ["education", "diet"] : [i.key])).filter((k) => !OT_VIEW_ONLY_TABS.includes(k) && !OT_DRAFT_TABS.includes(k));
  const stage = otStage(oc, required);
  const operating = stage === "OPERATING" || stage === "ANAESTHESIA";
  // Ticks while the patient is in OT (the In OT and Surgery times count live)
  const now = useNow(stage !== "DONE" && !(stage === "ABORTED" && oc.shiftedToWardAt));
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<null | "confirm" | "begin" | "anaesthesia" | "anaesthesiaReason" | "end" | "abort" | "abortWard" | "shift" | "shiftReason" | "dischargeAsk">(null);
  const [keptSummary, setKeptSummary] = useState<DischargeData | null>(null);
  // The discharge summary opens as a tab beside the steps after the operation
  const [summaryTab, setSummaryTab] = useState<null | "shown" | "behind">(null);
  // A surgery without its eye asks for it before it is confirmed or begun
  const [eyeFor, setEyeFor] = useState<null | "confirm" | "begin" | "again">(null);
  const askStep = (x: "confirm" | "begin") => (d.laterality ? setDialog(x) : setEyeFor(x));
  const [undo, setUndo] = useState<number | null>(null);
  // A corrected time that needs the reason of the delay it makes
  const [late, setLate] = useState<{ stop: OtStop; at: string } | null>(null);
  const [again, setAgain] = useState(false);
  const unsaved: Unsaved = useRef(new Map());
  /** What is typed is saved first, so a step that closes it does not lose it. */
  const saved = async <T extends { error?: string }>(fn: () => Promise<T>): Promise<T | { error: string }> => {
    for (const save of [...unsaved.current.values()]) { const error = await save(); if (error) return { error }; }
    return fn();
  };
  // The patient just discharged from here, while the Patient Library prompt is open
  const [libraryFor, setLibraryFor] = useState<string | null>(null);
  const libraryPrompt = libraryFor && <LibraryPrompt admissionId={d.id} name={d.patient.name} onDone={() => router.push(`/patients/${libraryFor}`)} />;
  // Just shifted to the ward: says where the file is now
  const [moved, setMoved] = useState(false);
  const movedPrompt = moved && (
    <ConfirmDialog title="Shifted to ward"
      message={`${d.patient.name}'s file is now in IPD, under ${oc.abortedAt ? "Pre-op, marked Aborted. Send it to OT again from the patient file." : "Post-op. The operation stays in OT under Completed."}`}
      confirmLabel={can.ipd ? "Open file in IPD" : "OK"} cancelLabel="Close"
      onConfirm={() => { setMoved(false); if (can.ipd) router.push(`/ipd/${d.id}?returnTo=${encodeURIComponent("/ot")}`); }}
      onCancel={() => setMoved(false)} />
  );
  const [showSummary, setShowSummary] = useState(true);
  const [picked, setPicked] = useState(items[0]?.key ?? "summary");
  // Forms changed since they were unfrozen: their button reads Verify & freeze
  const [edited, setEdited] = useState<Set<string>>(() => new Set());
  // Forms opened for editing since the file was opened: every other form shows as its preview
  const [editing, setEditing] = useState<Set<string>>(() => new Set());
  const pinRef = useRef<HTMLDivElement>(null);
  const [pinH, setPinH] = useState(0);
  useEffect(() => {
    const el = pinRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPinH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The tabs, as IPD shows them: Patient Education and Diet Chart are two tabs of the one Education form
  type OtTab = Item & { form: string; part?: EducationPart };
  const tabs: OtTab[] = items.flatMap((i): OtTab[] => i.key === "education"
    ? [{ ...i, key: "education", form: "education", title: "Patient Education", part: "education" }, { ...i, key: "diet", form: "education", title: "Diet Chart", part: "diet" }]
    : [{ ...i, form: i.key }]);
  const sel = tabs.find((i) => i.key === picked) ?? tabs[0];
  const viewOnly = !!sel && OT_VIEW_ONLY_TABS.includes(sel.key);
  const verifiedCount = required.filter((k) => oc.verified[k]).length;
  const rowOf = (key: string) => d.forms.find((f) => f.key === key);
  const steps = useMemo(() => stepKeywords(draft.steps ?? []), [draft.steps]);
  // Aborted: the patient stays in OT until shifted to the ward
  const abortedInOt = stage === "ABORTED" && !oc.shiftedToWardAt;
  const leftOt = stage === "DONE" || (stage === "ABORTED" && !abortedInOt);
  const verifying = stage === "VERIFY" || stage === "CONFIRM";

  // After the operation: Shift to ward goes through the post-op notes (now or later) before the patient moves
  const [toWard, setToWard] = useState(!!oc.wardNotesChoice);
  const [pickedStep, setPickedStep] = useState<number | null>(null);
  const goWard = () => {
    if (oc.outcomeSavedAt && !oc.wardNotesChoice && can.notes) { setToWard(true); setPickedStep(4); return; }
    setError("");
    setDialog("shift");
  };

  // The file opens with every form frozen: the ones left open earlier are frozen again, once, as it opens
  const leftOpen = verifying && can.verify ? required.filter((k) => !oc.verified[k]) : [];
  const opened = useRef(false);
  const [settling, setSettling] = useState(leftOpen.length > 0);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (!leftOpen.length) return;
    start(async () => {
      const r = await freezeFormsOnOpen(d.id, leftOpen).catch(() => ({ frozen: false }));
      if (r.frozen) refresh();
      setSettling(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only as the file opens
  }, []);

  const run = (fn: () => Promise<{ error?: string; needReason?: boolean }>, onNeedReason?: () => void, after?: () => void) => start(async () => {
    setError("");
    const r = await fn();
    if (r.needReason) { onNeedReason?.(); return; }
    if (r.error) { setError(r.error); return; }
    setDialog(null);
    after?.();
    refresh();
  });

  // "None" means no implant for this surgery: leave it out of the title
  const hasImplant = !!d.implant && !/^(none|nil|na|-)$/i.test(d.implant.trim());
  const surgeryLine = [d.laterality, d.surgery].filter(Boolean).join(" ") || "Surgery not recorded";

  /* Timeline: every step of the OT stay as a metro line under the banner; a stop is checked and unchecked by a click */
  const anaesthesiaLate = !!oc.begunAt && minutesBetween(oc.begunAt, new Date(now)) > ANAESTHESIA_DELAY_MIN;
  const shiftLate = !!oc.endedAt && minutesBetween(oc.endedAt, new Date(now)) > SHIFT_DELAY_MIN;
  const stops: Stop[] = [
    { key: "ot", label: "Shifted to OT", at: d.shiftedToOtAt },
    { key: "verified", label: "Verified", at: oc.confirmedAt, by: oc.confirmedBy },
    { key: "draped", label: "Draped", at: oc.begunAt, by: oc.begunBy },
    { key: "anaesthesia", label: "Anaesthesia", at: oc.anaesthesiaAt, by: oc.anaesthesiaBy },
    oc.abortedAt
      ? { key: "aborted", label: "Aborted", at: oc.abortedAt, by: oc.abortedBy, bad: true }
      : { key: "ended", label: "Ended", at: oc.endedAt, by: oc.endedBy },
    { key: "ward", label: oc.dischargedFromOt ? "Discharged" : "Shifted to ward", at: oc.shiftedToWardAt, by: oc.shiftedToWardBy },
  ];
  const lastStop = stops.reduce((n, s, i) => (s.at ? i : n), 0);
  const stopAllowed: Record<OtStop, boolean> = {
    ot: can.shiftOt, verified: can.verify, draped: can.operate, anaesthesia: can.operate, ended: can.operate, aborted: can.operate, ward: can.shiftWard,
  };
  /** Why a checked stop can't be unchecked (it goes with the ones after it), or "". */
  const uncheckBlock = (i: number) => {
    const denied = stops.slice(i).find((x) => x.at && !stopAllowed[x.key]);
    return denied ? `You do not have permission to uncheck ${denied.label}.` : "";
  };
  /** Why the stop can't be clicked now, or "". The next stop is checked; a checked stop is unchecked, or its time corrected. */
  const stopBlock = (i: number): string => {
    const s = stops[i];
    if (oc.dischargedFromOt || d.status === "DISCHARGED") return "The patient is discharged; the steps can't be changed.";
    if (s.at) return stopAllowed[s.key] ? "" : `You do not have permission to change ${s.label}.`;
    if (i < lastStop) return `Uncheck ${stops.slice(i).find((x) => x.at)?.label ?? "the later steps"} first.`;
    if (i > lastStop + 1) return `${stops[lastStop + 1].label} comes first.`;
    if (!stopAllowed[s.key]) return "You do not have permission to check this step.";
    if (s.key === "verified" && stage === "VERIFY") return `Verify every form first (${required.length - verifiedCount} left).`;
    if (s.key === "ward" && !oc.abortedAt && !oc.outcomeSavedAt) return "Record the status of the operation first.";
    return "";
  };
  const toggleStop = (i: number) => {
    const block = stopBlock(i);
    setError(block);
    if (block) return;
    const s = stops[i];
    if (s.at) setUndo(i);
    else if (s.key === "verified") askStep("confirm");
    else if (s.key === "draped") askStep("begin");
    else if (s.key === "anaesthesia") setDialog(anaesthesiaLate ? "anaesthesiaReason" : "anaesthesia");
    else if (s.key === "ended") setDialog("end");
    else if (s.key === "ward") { if (oc.abortedAt) setDialog("abortWard"); else goWard(); }
  };
  const timeline = (
    <div className="mt-2 px-1">
      <MetroLine stops={stops} last={lastStop} disabled={pending} onToggle={toggleStop}
        hint={(i) => [stops[i].at && [`${stops[i].label} ${fmtFull(stops[i].at)}`, stops[i].by].filter(Boolean).join(" · "), stopBlock(i) || (stops[i].at ? "Click to uncheck, or correct the time" : "Click to check")].filter(Boolean).join("\n")} />
      {(leftOt || abortedInOt) && error && <div className="px-2 pt-1"><ErrorLine text={error} /></div>}
    </div>
  );
  const undoStops = undo === null ? [] : stops.slice(undo).filter((s) => s.at);
  const undoDialog = <>{undo !== null && undoStops.length > 0 && (
    <UndoDialog key={undoStops[0].key} stop={undoStops[0]} pending={pending} error={error} block={uncheckBlock(undo)}
      message={[
        undoStops.length > 1 ? `${undoStops.map((s) => s.label).join(", ")} are unchecked and their times removed.` : `The ${undoStops[0].label} time is removed.`,
        undo === 0 ? "The file goes back to the ward and leaves OT; the forms have to be verified in OT again next time." : leftOt && "The file returns from the ward to OT.",
        undoStops.some((s) => s.key === "aborted") ? "The OT notes written for the abort are removed." : oc.otNotes && "The OT notes are kept.",
      ].filter(Boolean).join(" ")}
      onUncheck={() => run(() => saved(() => uncheckOtStop(d.id, undoStops[0].key)), undefined, () => setUndo(null))}
      onTime={(at) => run(() => correctOtTime(d.id, undoStops[0].key, at), () => { setLate({ stop: undoStops[0].key, at }); setUndo(null); }, () => setUndo(null))}
      onClose={() => { setError(""); setUndo(null); }} />
  )}
  {late && (
    <ReasonDialog title="Reason for the delay"
      {...(late.stop === "draped" || late.stop === "anaesthesia"
        ? { storeKey: "ot_anaesthesia_delay", keywords: ANAESTHESIA_DELAY_KEYWORDS, message: `With this time, more than ${ANAESTHESIA_DELAY_MIN} minutes passed between Begin operation and Anaesthesia administered.` }
        : { storeKey: "ot_shift_delay", keywords: SHIFT_DELAY_KEYWORDS, message: `With this time, more than ${SHIFT_DELAY_MIN} minutes passed between End operation and Shift to ward.` })}
      confirmLabel="Save time" pending={pending} error={error}
      onConfirm={(r) => run(() => correctOtTime(d.id, late.stop, late.at, r), undefined, () => setLate(null))} onClose={() => { setError(""); setLate(null); }} />
  )}</>;

  // Right after an abort, and from Shift to ward while the aborted patient is still in OT
  const abortWardDialog = dialog === "abortWard" && (
    <Modal title="Shift the patient to the ward?" onClose={() => setDialog(null)}>
      <p className="text-sm text-[var(--color-ink-700)]">Do you wish to shift {d.patient.name} to the ward? The file goes back to IPD. If not, the patient remains in OT, in the Aborted card.</p>
      <div className="mt-4 space-y-3">
        <ErrorLine text={error} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setDialog(null)} className={btnGhost}>No, remain in OT</button>
          <button type="button" disabled={pending} onClick={() => run(() => saved(() => shiftToWard(d.id)), undefined, () => setMoved(true))} className={btnPrimary}><BedDouble size={14} /> Yes, shift to ward</button>
        </div>
      </div>
    </Modal>
  );

  // Aborted before: the notes of each abort stay in the patient file
  const earlier = d.forms.filter((f) => isAbortedNotesKey(f.key)).map((f) => (f.data as OtNotesCopy)?.abort).filter((x) => !!x);
  const earlierLine = earlier.length > 0 && (
    <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800">
      {earlier.map((x, i) => <p key={i}>Aborted before, on {fmtFull(x.at)} at step <b>{x.step || "-"}</b>. Reason: {x.reason || "-"}.</p>)}
    </div>
  );

  /* The patient banner of the IPD patient file, with the OT stage, the running times and the forms verified */
  const header = (
    <section
      className="relative rounded-2xl overflow-hidden"
      style={{
        background: "linear-gradient(135deg, #0E8282 0%, #0C7676 55%, #0A6C6C 100%)",
        boxShadow: "0 8px 32px rgba(0,0,0,0.22), 0 2px 8px rgba(0,0,0,0.14), inset 0 1px 0 rgba(255,255,255,0.10)",
        border: "1px solid rgba(255,255,255,0.10)",
      }}
    >
        <svg aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none" style={{ opacity: 0.055 }} xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="ot-dots" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#38BDF8" />
            </pattern>
            <pattern id="ot-cross" x="4" y="4" width="64" height="64" patternUnits="userSpaceOnUse">
              <rect x="29" y="22" width="6" height="20" rx="1" fill="#2DD4BF" />
              <rect x="22" y="29" width="20" height="6" rx="1" fill="#2DD4BF" />
            </pattern>
            <pattern id="ot-ecg" x="0" y="0" width="160" height="48" patternUnits="userSpaceOnUse">
              <polyline points="0,24 20,24 28,8 36,40 44,16 52,32 60,24 80,24 88,8 96,40 104,16 112,32 120,24 160,24"
                fill="none" stroke="#38BDF8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#ot-dots)" />
          <rect x="60%" width="40%" height="100%" fill="url(#ot-cross)" />
          <rect y="60%" width="100%" height="40%" fill="url(#ot-ecg)" />
        </svg>

      <div className="relative z-10 p-3 sm:p-4">
        <div className="flex flex-col lg:flex-row lg:items-stretch gap-3 lg:gap-5">
          <div className="flex gap-3 flex-1 min-w-0">
            <div className="shrink-0">
              <PatientPhoto src={d.patient.photoUrl ? fileHref(d.patient.photoUrl)! : null} alt={d.patient.name} statusDot={null} />
            </div>
            <div className="flex-1 min-w-0 flex flex-col justify-center">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 className="text-base sm:text-lg font-bold text-white leading-tight tracking-tight">{d.patient.name}</h2>
                <span className="text-xs font-medium text-white/60">{d.patient.age}y · {(d.patient.sex || "").charAt(0).toUpperCase()}</span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 ring-1 ring-white/20 px-2 py-0.5 text-micro font-semibold text-white">
                  <span className={`w-1.5 h-1.5 rounded-full ${stage === "ABORTED" ? "bg-red-300" : leftOt ? "bg-slate-300" : "bg-emerald-300"}`} />
                  {stage === "DONE" && oc.dischargedFromOt ? "Discharged" : OT_STAGE_LABEL[stage]}
                </span>
              </div>
              {/* Identity line */}
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-white/65">
                <span className="inline-flex items-center gap-1 text-teal-100 font-mono font-semibold tracking-wide"><Hash size={10} />{d.patient.id}</span>
                {d.patient.mobile && <span className="inline-flex items-center gap-1"><Phone size={10} />{d.patient.mobile}</span>}
                {d.drugAllergy.nkda ? (
                  <span className="inline-flex items-center gap-1 text-caption px-2 py-0.5 rounded-full bg-emerald-400/15 text-emerald-300 border border-emerald-400/25">
                    <CheckCircle2 size={10} />NKDA
                  </span>
                ) : d.drugAllergy.text ? (
                  <span className="inline-flex items-center gap-1 text-caption px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/25">
                    <AlertTriangle size={10} />{d.drugAllergy.text.replace(/•\s*/g, "").split("\n").map((x) => x.trim()).filter(Boolean).join(", ")}
                  </span>
                ) : null}
              </div>
              <RelatedPatients people={d.patient.related} canOpen={can.profile} className="mt-1.5" />
              {(d.complaint || d.diagnoses.length > 0) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {d.complaint && <ComplaintChips value={d.complaint} tone="dark" />}
                  {d.diagnoses.map((x, i) => (
                    <span key={i} className="clinical-diagnosis-chip-dark inline-flex items-center gap-1 text-caption px-2.5 py-0.5 rounded-full border">
                      {x.laterality && <span className="clinical-laterality">{x.laterality}</span>}{x.description}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: surgery | dates, in one glass panel as in IPD (the step times are on the timeline under the banner) */}
          <div className="lg:w-[52%] shrink-0 rounded-2xl bg-white/[0.08] ring-1 ring-white/15 backdrop-blur-sm grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0 px-4 py-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/50">Surgery</p>
              <p className="mt-1 text-base sm:text-lg font-bold text-white leading-snug">
                {d.surgery ? <SurgeryChip tone="dark" size="lg" eye={d.laterality} surgery={d.surgery} implant={hasImplant ? d.implant : null} anaesthesia={d.anaesthesia} /> : "Surgery not recorded"}
              </p>
            </div>
            {/* Soft separator: a line that fades out at both ends */}
            <div className="relative px-4 py-3 flex flex-col justify-center gap-0.5 sm:min-w-[11rem] text-caption text-white/60 before:absolute before:pointer-events-none before:top-0 before:left-4 before:right-4 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/40 before:to-transparent sm:before:left-0 sm:before:right-auto sm:before:top-3 sm:before:bottom-3 sm:before:h-auto sm:before:w-px sm:before:bg-gradient-to-b">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/50 mb-0.5">Dates</p>
              <span className="whitespace-nowrap"><span className="inline-block w-10 font-semibold">DOA</span><b className="text-white">{fmtDay(d.admittedOn)}</b></span>
              <span className="whitespace-nowrap"><span className="inline-block w-10 font-semibold">DOS</span><b className="text-white">{fmtDay(d.surgeryDate)}</b></span>
              {d.dischargedAt && <span className="whitespace-nowrap"><span className="inline-block w-10 font-semibold">DOD</span><b className="text-white">{fmtDay(d.dischargedAt)}</b></span>}
            </div>
          </div>
        </div>

        {/* Ward / file / floor, forms verified and the running times, and the actions, as in IPD */}
        <div className="mt-3 pt-3 border-t border-white/15 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-white/65">
          <span><BedDouble size={12} className="inline -mt-0.5 mr-1 text-teal-200" />Ward <b className="text-white">{d.ward || "-"}</b>{d.wardType ? ` (${wardTypeText(d.wardType)})` : ""}</span>
          <span>File <b className="text-white">{d.fileNo || "-"}</b></span>
          <span>Floor <b className="text-white">{d.floor || "-"}</b></span>
          <span className="tabular-nums">Forms verified <b className="text-white">{verifiedCount}/{required.length}</b></span>
          {oc.begunAt && <span className="whitespace-nowrap tabular-nums">Surgery time <b className={!oc.endedAt && !oc.abortedAt ? "text-emerald-300" : "text-white"} suppressHydrationWarning>{span(oc.begunAt, oc.endedAt ?? oc.abortedAt, now)}</b></span>}
          {d.shiftedToOtAt && <span className="whitespace-nowrap tabular-nums">Time in OT <b className={leftOt ? "text-white" : "text-emerald-300"} suppressHydrationWarning>{span(d.shiftedToOtAt, oc.shiftedToWardAt, now)}</b></span>}
          {oc.anaesthesiaDelayReason && <span className="text-amber-200"><AlertTriangle size={11} className="inline -mt-0.5 mr-1" />Anaesthesia delay: {oc.anaesthesiaDelayReason}</span>}
          {oc.shiftDelayReason && <span className="text-amber-200"><AlertTriangle size={11} className="inline -mt-0.5 mr-1" />Shift delay: {oc.shiftDelayReason}</span>}
          {(can.ipd || can.profile || d.patient.linkId) && (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {d.patient.linkId && <LinkPatientButton patientId={d.patient.linkId} name={d.patient.name} people={d.patient.related} />}
              {can.ipd && <Link href={`/ipd/${d.id}?returnTo=${encodeURIComponent(`/ot/${d.id}`)}`} className={btnBanner}><FolderOpen size={12} /> Patient File</Link>}
              {can.profile && <Link href={`/patients/${d.udid}?source=ot&returnTo=${encodeURIComponent(`/ot/${d.id}`)}`} className={btnBanner}><User size={12} /> Patient Profile</Link>}
            </div>
          )}
        </div>
      </div>
    </section>
  );

  /* After the file leaves OT: its counselling, OT notes and discharge notes (only the OT notes when it was aborted) */
  if (leftOt || abortedInOt) {
    const canSendAgain = stage === "ABORTED" && (abortedInOt || d.status === "POST_OP") && can.shiftOt;
    const againLabel = abortedInOt ? "Operate again" : "Send to OT again";
    return (
      <LeaveGuard exitHref="/ot" place="the OT file">
      <div className="fade-in pb-24">
        <div className="mb-3">{header}{timeline}</div>
        {earlierLine}
        <div className={`rounded-lg px-3.5 py-2 mb-3 text-sm ${stage === "ABORTED" ? "border border-red-200 bg-red-50 text-red-800" : "border border-slate-200 bg-slate-50 text-slate-700"}`}>
          {stage === "ABORTED"
            ? <>Operation aborted at {fmtFull(oc.abortedAt)} at step <b>{oc.otNotes?.abort ? abortStepText(oc.otNotes.abort, abortedStep(oc.otNotes)) : oc.abortStep}</b>. Reason: {oc.abortReason}. {abortedInOt ? "The patient is still in OT." : "The file was shifted back to IPD."}
              {((abortedInOt && can.shiftWard) || canSendAgain) && (
                <span className="mt-2 flex flex-wrap gap-2">
                  {abortedInOt && can.shiftWard && <button type="button" disabled={pending} onClick={() => { setError(""); setDialog("abortWard"); }} className={btnPrimary}><BedDouble size={14} /> Shift to ward</button>}
                  {canSendAgain && <button type="button" disabled={pending} onClick={() => { setError(""); if (d.laterality) setAgain(true); else setEyeFor("again"); }} className={abortedInOt ? btnGhost : btnPrimary}><RotateCcw size={14} /> {againLabel}</button>}
                </span>
              )}</>
            : oc.dischargedFromOt
              ? <>Discharged from OT by {oc.shiftedToWardBy} on {fmtFull(oc.shiftedToWardAt)}. {d.libraryDue ? `The file moves to the Patient Library at the end of ${fmtDay(new Date(new Date(d.libraryDue).getTime() - 60_000).toISOString())}.` : "The file is in the Patient Library."}</>
              : <>Shifted to ward by {oc.shiftedToWardBy} on {fmtFull(oc.shiftedToWardAt)}. The file is in IPD.</>}
        </div>
        {stage === "DONE"
          ? <CompletedRecord d={d} counselling={counselling} start={startTab} notes={<OtNotesPanel d={d} oc={oc} draft={draft} canEdit={can.notes} onSaved={refresh} unsaved={unsaved} embedded />} />
          : <OtNotesPanel d={d} oc={oc} draft={draft} canEdit={can.notes} onSaved={refresh} unsaved={unsaved} />}
        {undoDialog}
      {movedPrompt}
        {abortWardDialog}
        {again && (
          <ConfirmDialog title={`${againLabel}?`} message="The notes of the aborted operation stay in the patient file. In OT the Draft OT Notes are verified again and the steps start over."
            warning={unsignedText(unsignedConsents(d.forms.find((f) => f.key === "consents")?.data ?? d.defaults.consents)) || undefined}
            confirmLabel={abortedInOt ? "Operate again" : "Send to OT"} onConfirm={() => { setAgain(false); run(() => saved(() => sendToOtAgain(d.id))); }} onCancel={() => setAgain(false)} />
        )}
        {eyeFor === "again" && <EyePrompt surgery={d.surgery} save={(eye) => setAdmissionEye(d.id, eye)} onSaved={() => { setEyeFor(null); setAgain(true); refresh(); }} onCancel={() => setEyeFor(null)} />}
        {libraryPrompt}
      </div>
      </LeaveGuard>
    );
  }

  /* Action bar: the next step only */
  const outcome: OtOutcome = { eventful: oc.eventful, reason: oc.eventReason, step: oc.eventStep, intraOp: oc.intraOp, postOp: oc.postOp };
  const later = oc.otNotesChoice === "LATER" || oc.wardNotesChoice === "LATER";

  const msg = "text-sm text-[var(--color-ink-700)]";
  const actionBar = (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2.5 mt-2 mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        {stage === "VERIFY" && <p className={msg}>Check each form and freeze the ones that are open · <b className="tabular-nums">{verifiedCount}/{required.length}</b></p>}
        {stage === "CONFIRM" && <p className={msg}>Every form is frozen. Check the previews, unfreeze any form to change it, then confirm to unlock Begin operation.</p>}
        {stage === "READY" && <p className={msg}>Everything confirmed by {oc.confirmedBy} at {fmtTime(oc.confirmedAt)}.</p>}
        {stage === "OPERATING" && <p className={msg}>Operation begun at {fmtTime(oc.begunAt)}. Record when anaesthesia is administered.{anaesthesiaLate && <span className="text-amber-700"> More than {ANAESTHESIA_DELAY_MIN} min: a reason will be asked.</span>}</p>}
        {stage === "ANAESTHESIA" && <p className={msg}>Anaesthesia administered at {fmtTime(oc.anaesthesiaAt)}.</p>}
        {stage === "ENDED" && <p className={msg}>Operation ended at {fmtTime(oc.endedAt)}. Complete the decisions below, then shift to ward.{shiftLate && oc.outcomeSavedAt && <span className="text-amber-700"> More than {SHIFT_DELAY_MIN} min: a reason will be asked.</span>}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {operating && can.operate && (
          <button disabled={pending} onClick={() => { setError(""); setDialog("abort"); }} className={btnDanger}><OctagonX size={14} /> Abort operation</button>
        )}
        {stage === "CONFIRM" && can.verify && (
          <button disabled={pending} onClick={() => askStep("confirm")} className={btnPrimary}><ShieldCheck size={14} /> Confirm everything</button>
        )}
        {stage === "READY" && can.operate && (
          <button disabled={pending} onClick={() => askStep("begin")} className={btnPrimary}><Play size={14} /> Begin operation</button>
        )}
        {stage === "OPERATING" && can.operate && (
          <button disabled={pending} onClick={() => setDialog(anaesthesiaLate ? "anaesthesiaReason" : "anaesthesia")} className={btnPrimary}><Syringe size={14} /> Anaesthesia administered</button>
        )}
        {stage === "ANAESTHESIA" && can.operate && (
          <button disabled={pending} onClick={() => setDialog("end")} className={btnPrimary}><Square size={14} /> End operation</button>
        )}
        {stage === "ENDED" && can.shiftWard && (
          <button disabled={pending || !oc.outcomeSavedAt} title={oc.outcomeSavedAt ? undefined : "Record the status first"}
            onClick={goWard}
            className={`${btnPrimary} ${later && oc.outcomeSavedAt ? "ring-2 ring-offset-1 ring-[var(--color-primary-300)]" : ""}`}>
            <BedDouble size={14} /> Shift to ward
          </button>
        )}
      </div>
      {error && <div className="w-full"><ErrorLine text={error} /></div>}
    </div>
  );

  const summaryCard = (
    <div className="ot-flat rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden">
      <button onClick={() => setShowSummary((v) => !v)} className="w-full flex items-center justify-between gap-2 px-4 py-2 text-left hover:bg-[var(--color-surface-sunken)]/60 shrink-0">
        <span className="text-sm font-bold text-[var(--color-ink-900)]">Patient Long Summary</span>
        {showSummary ? <ChevronUp size={16} className="text-[var(--color-ink-400)]" /> : <ChevronDown size={16} className="text-[var(--color-ink-400)]" />}
      </button>
      {showSummary && <div className="px-4 pb-3 overflow-y-auto"><LongSummary visitId={d.visitId} complaint={d.complaint} diagnoses={d.diagnoses} /></div>}
    </div>
  );

  const barTabs: ChromeTab[] = tabs.map((t) => ({
    id: t.key, title: t.title, label: t.title,
    icon: OT_VIEW_ONLY_TABS.includes(t.key) || OT_DRAFT_TABS.includes(t.key) ? <FileText size={14} className="shrink-0 text-[var(--color-ink-400)]" />
      : oc.verified[t.key] ? <CheckCircle2 size={14} className="shrink-0 text-emerald-600" /> : <Circle size={14} className="shrink-0 text-[var(--color-ink-300)]" />,
    colour: tabColour(d.tabColours?.[t.key]),
  }));

  return (
    <LeaveGuard exitHref="/ot" place="the OT file">
    <div className="fade-in pb-24">
      {/* Patient header and the next action stay pinned while the page scrolls */}
      <div ref={pinRef} className="sticky top-0 z-30 bg-[var(--color-bg)] pt-1 -mt-1">
        {header}
        {timeline}
        {actionBar}
      </div>

      {earlierLine}

      {/* While verifying: only the forms (Today's Long Summary is the first one). After Confirm: the summary; after End: only the decisions */}
      {stage === "ENDED" ? (
        <div>
          {summaryTab && (
            <ChromeTabBar label="After the operation" dragDisabled activeId={summaryTab === "shown" ? "discharge" : "steps"}
              onSelect={(k) => setSummaryTab(k === "discharge" ? "shown" : "behind")} onClose={() => setSummaryTab(null)}
              tabs={[
                { id: "steps", title: "After the operation", label: "After the operation", icon: <CheckCircle2 size={14} className="shrink-0 text-[var(--color-ink-400)]" /> },
                { id: "discharge", title: "Discharge Summary", label: "Discharge Summary", icon: <FileText size={14} className="shrink-0 text-[var(--color-ink-400)]" />, closable: true },
              ]} />
          )}
          {/* Both stay mounted, so nothing typed in one is lost while the other is shown */}
          <div hidden={summaryTab === "shown"} className={summaryTab ? "[&>section]:rounded-tl-none" : ""}>
        <Decisions d={d} oc={oc} draft={draft} can={can} steps={steps} outcome={outcome} unsaved={unsaved}
          toWard={toWard} onToWard={() => { setToWard(true); setPickedStep(4); }} pickedStep={pickedStep} setPickedStep={setPickedStep}
          onRefresh={refresh}
          onDischarge={() => (summaryTab ? setSummaryTab("shown") : setDialog("dischargeAsk"))}
          onShiftWard={can.shiftWard && oc.outcomeSavedAt ? () => setDialog("shift") : undefined} />
          </div>
          {summaryTab && (
            <section hidden={summaryTab !== "shown"} className="ot-flat min-w-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4">
              <DischargeFromOt d={d} oc={oc} outcome={outcome} kept={keptSummary} onKeep={setKeptSummary} onDone={(udid) => { setSummaryTab(null); setLibraryFor(udid); }} />
            </section>
          )}
        </div>
      ) : !verifying ? summaryCard : (
        <div>
          <FormTabs activeId={sel?.key ?? ""} onSelect={(k) => { setError(""); setPicked(k); }} onError={setError} tabs={barTabs} />
          <section className={`ot-flat rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4 min-w-0 space-y-3 ${sel?.key === tabs[0]?.key ? "rounded-tl-none" : ""}`}>
            {sel && (
              <>
                <FormPanel key={sel.key} d={d} keyName={sel.form} title={sel.title} display={sel.display} row={rowOf(sel.form)}
                  freezeRow={sel.part === "diet" ? rowOf("diet") : undefined} part={sel.part}
                  can={!viewOnly && !oc.verified[sel.key] ? { ...READ_ONLY, edit: can.notes } : READ_ONLY}
                  inOt ot={viewOnly ? undefined : {
                    frozen: oc.verified[sel.key] ?? null, canToggle: can.verify && !oc.confirmedAt,
                    settling,
                    draft: OT_DRAFT_TABS.includes(sel.key),
                    edited: edited.has(sel.key),
                    editing: editing.has(sel.key),
                    setEditing: (on) => setEditing((s) => { if (s.has(sel.key) === on) return s; const n = new Set(s); if (on) n.add(sel.key); else n.delete(sel.key); return n; }),
                    setEdited: (on) => setEdited((s) => { if (s.has(sel.key) === on) return s; const n = new Set(s); if (on) n.add(sel.key); else n.delete(sel.key); return n; }),
                  }} onRefresh={refresh} headTop={pinH} />
              </>
            )}
          </section>
        </div>
      )}

      {undoDialog}
      {movedPrompt}
      {eyeFor && eyeFor !== "again" && <EyePrompt surgery={d.surgery} save={(eye) => setAdmissionEye(d.id, eye)} onSaved={() => { setDialog(eyeFor); setEyeFor(null); refresh(); }} onCancel={() => setEyeFor(null)} />}
      {dialog === "confirm" && (
        <ConfirmDialog title="Everything confirmed and verified?"
          message="Has everything been confirmed and verified once again? Begin operation appears only after this."
          confirmLabel="Yes, confirmed" onConfirm={() => run(() => confirmOtVerified(d.id))} onCancel={() => setDialog(null)} />
      )}
      {dialog === "begin" && (
        <ConfirmDialog title="Begin operation?" message={`${surgeryLine}${hasImplant ? ` + ${d.implant}` : ""} for ${d.patient.name}. The time is recorded now.`}
          confirmLabel="Begin operation" onConfirm={() => run(() => beginOperation(d.id))} onCancel={() => setDialog(null)} />
      )}
      {dialog === "anaesthesia" && (
        <ConfirmDialog title="Anaesthesia administered?" message="The time is recorded now."
          confirmLabel="Anaesthesia administered" onConfirm={() => run(() => anaesthesiaAdministered(d.id), () => setDialog("anaesthesiaReason"))} onCancel={() => setDialog(null)} />
      )}
      {dialog === "anaesthesiaReason" && (
        <ReasonDialog title="Reason for the delay" storeKey="ot_anaesthesia_delay" keywords={ANAESTHESIA_DELAY_KEYWORDS}
          message={`More than ${ANAESTHESIA_DELAY_MIN} minutes passed between Begin operation and Anaesthesia administered.`}
          confirmLabel="Anaesthesia administered" pending={pending} error={error}
          onConfirm={(r) => run(() => anaesthesiaAdministered(d.id, r))} onClose={() => setDialog(null)} />
      )}
      {dialog === "end" && (
        <ConfirmDialog title="End operation?" message="The time is recorded now. Then record the status, and complete the notes now or later."
          confirmLabel="End operation" onConfirm={() => run(() => endOperation(d.id))} onCancel={() => setDialog(null)} />
      )}
      {dialog === "abort" && (
        <AbortDialog steps={draft.steps ?? []} pending={pending} error={error} onClose={() => setDialog(null)}
          onAbort={(reason, step, no) => run(() => abortOperation(d.id, reason, step, no), undefined, () => { if (can.shiftWard) setDialog("abortWard"); })} />
      )}
      {abortWardDialog}
      {dialog === "shift" && (
        <ShiftWardDialog d={d} oc={oc} draft={draft} pending={pending} error={error} onNo={() => setDialog(null)}
          onYes={() => (shiftLate ? setDialog("shiftReason") : run(() => saved(() => shiftToWard(d.id)), () => setDialog("shiftReason"), () => setMoved(true)))} />
      )}
      {dialog === "shiftReason" && (
        <ReasonDialog title="Reason for the delay" storeKey="ot_shift_delay" keywords={SHIFT_DELAY_KEYWORDS}
          message={`More than ${SHIFT_DELAY_MIN} minutes passed between End operation and Shift to ward.`}
          confirmLabel="Shift to ward" pending={pending} error={error}
          onConfirm={(r) => run(() => saved(() => shiftToWard(d.id, r)), undefined, () => setMoved(true))} onClose={() => setDialog(null)} />
      )}
      {dialog === "dischargeAsk" && (
        <ConfirmDialog title="Create the discharge summary?"
          message="Discharging creates the full discharge summary from this file in its own tab for a final review. It is signed with an OTP; the patient is then discharged and the file goes to the Patient Library."
          confirmLabel="Yes, create summary" onConfirm={() => run(() => saved(async () => ({})), undefined, () => setSummaryTab("shown"))} onCancel={() => setDialog(null)} />
      )}
      {libraryPrompt}
    </div>
    </LeaveGuard>
  );
}

/* ── A checked step: uncheck it, or correct its time ───────────────────── */

function UndoDialog({ stop, message, block, pending, error, onUncheck, onTime, onClose }: {
  stop: Stop; message: string; block: string; pending: boolean; error: string;
  onUncheck: () => void; onTime: (at: string) => void; onClose: () => void;
}) {
  const was = format(new Date(stop.at!), "yyyy-MM-dd'T'HH:mm");
  const [at, setAt] = useState(was);
  return (
    <Modal title={stop.label} onClose={onClose}>
      <label htmlFor="ot-stop-time" className={labelCls}>Correct the time</label>
      <div className="flex gap-2">
        <input id="ot-stop-time" type="datetime-local" value={at} max={format(new Date(), "yyyy-MM-dd'T'HH:mm")} onChange={(e) => setAt(e.target.value)} className={inputCls} />
        <button type="button" disabled={pending || !at || at === was} onClick={() => onTime(new Date(at).toISOString())} className={`${btnPrimary} shrink-0`}><Save size={14} /> Save time</button>
      </div>
      <p className="mt-1 text-caption text-[var(--color-ink-500)]">The other steps stay as they are.</p>
      <div className="mt-4 border-t border-[var(--color-border)] pt-3">
        <p className="text-sm text-[var(--color-ink-600)]">{block || message}</p>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={pending || !!block} onClick={onUncheck} className={btnDanger}>Uncheck</button>
        </div>
      </div>
      <div className="mt-2"><ErrorLine text={error} /></div>
    </Modal>
  );
}

/* ── Abort ─────────────────────────────────────────────────────────────── */

/** The step is one of the procedure steps of the OT notes, shown marked under the list as the notes will show it. */
function AbortDialog({ steps, pending, error, onClose, onAbort }: {
  steps: string[]; pending: boolean; error: string; onClose: () => void; onAbort: (reason: string, step: string, stepNo: number | null) => void;
}) {
  const [reason, setReason] = useState("");
  const [pick, setPick] = useState("");
  const [sure, setSure] = useState(false);
  const now = useNow(true);
  // Notes without procedure steps offer the usual ones instead
  const own = steps.some((s) => s.trim());
  const list = own ? steps : STEP_KEYWORDS_FALLBACK;
  const no = pick === "" ? -1 : Number(pick);
  const marked = useRef<HTMLDivElement>(null);
  useEffect(() => { marked.current?.querySelector("[data-aborted]")?.scrollIntoView({ block: "nearest" }); }, [pick]);
  return (
    <Modal title="Abort operation" onClose={onClose} wide>
      <p className="text-sm text-[var(--color-ink-600)] mb-3">The OT notes will say the operation was aborted, with the time, the step and the reason.</p>
      <div className="space-y-3">
        <p className="text-sm text-[var(--color-ink-700)]">Aborted at <b className="tabular-nums" suppressHydrationWarning>{format(new Date(now), "d MMM yyyy, EEE, h:mm a")}</b></p>
        <div>
          <label htmlFor="ot-abort-step" className={labelCls}>At what step</label>
          <select id="ot-abort-step" value={pick} onChange={(e) => { setPick(e.target.value); setSure(false); }} className={inputCls}>
            <option value="" disabled>Choose the procedure step</option>
            {list.map((s, i) => s.trim() && <option key={i} value={i}>{i + 1}. {s}</option>)}
          </select>
        </div>
        <KeywordBox label="Reason" value={reason} onChange={setReason} keywords={ABORT_REASON_KEYWORDS} storeKey="ot_abort_reason" rows={2} />
        {no >= 0 && own && (
          <div>
            <p className={labelCls}>In the OT notes</p>
            <div ref={marked} className="max-h-56 overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/40 p-3">
              <AbortedSteps steps={list} at={no} reason={reason} />
            </div>
          </div>
        )}
      </div>
      <div className="mt-4 space-y-3">
        <ErrorLine text={error} />
        {sure ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-red-800">Abort the operation now?</span>
            <div className="flex gap-2">
              <button onClick={() => setSure(false)} className={btnGhost}>Back</button>
              <button disabled={pending} onClick={() => onAbort(reason, list[no], own ? no : null)} className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"><OctagonX size={14} /> Abort now</button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className={btnGhost}>Cancel</button>
            <button disabled={!reason.trim() || no < 0} onClick={() => setSure(true)} className={btnDanger}><OctagonX size={14} /> Abort operation</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ── After End operation ───────────────────────────────────────────────── */

function NowLater({ value, onPick, disabled }: { value: string | null; onPick: (v: "NOW" | "LATER") => void; disabled?: boolean }) {
  const b = (v: "NOW" | "LATER", label: string) => (
    <button type="button" disabled={disabled} onClick={() => onPick(v)}
      className={`px-3 py-1 rounded-md border text-xs font-semibold transition-colors disabled:opacity-60 ${value === v ? "bg-[var(--color-primary-600)] border-[var(--color-primary-600)] text-white" : "border-[var(--color-border)] text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)]"}`}>{label}</button>
  );
  return <div className="flex gap-2">{b("NOW", "Now")}{b("LATER", "Later")}</div>;
}

/** The status as it is stored: spaces at the ends, and the details of an uneventful operation, do not count. */
const statusKey = (o: OtOutcome) => JSON.stringify(o.eventful ? [o.reason, o.step, o.intraOp, o.postOp].map((x) => x.trim()) : []);

/** The doctor's notes signed since the operation ended. */
const postOpNotesOf = (d: FileData) => d.doctorNotes.filter((n) => isEmrCopy(n.data) && !!d.operationEndedAt && n.at >= d.operationEndedAt);

function Decisions({ d, oc, draft, can, steps, outcome, unsaved, toWard, onToWard, pickedStep, setPickedStep, onRefresh, onDischarge, onShiftWard }: {
  d: FileData; oc: OtCaseData; draft: OtNotesData; can: OtCan; steps: string[]; outcome: OtOutcome; unsaved: Unsaved;
  /** Shift to ward was chosen: the post-op notes come next. */
  toWard: boolean; onToWard: () => void;
  pickedStep: number | null; setPickedStep: (n: number | null) => void;
  onRefresh: () => void; onDischarge: () => void;
  onShiftWard?: () => void;
}) {
  const [o, setO] = useState<OtOutcome>(outcome);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const canDecide = can.operate || can.notes;
  const statusSaved = !!oc.outcomeSavedAt;
  const changed = o.eventful !== outcome.eventful || statusKey(o) !== statusKey(outcome);
  const saveStatus = async () => (await saveOtOutcome(d.id, o)).error;
  useKeep(unsaved, "status", canDecide && changed, saveStatus);
  useUnsaved({ label: "Status of the operation", dirty: () => canDecide && changed, save: saveStatus });

  const choose = (kind: "otNotesChoice" | "wardNotesChoice", v: "NOW" | "LATER") => start(async () => {
    // Later closes the notes: what was typed in them is saved first
    const err = v === "LATER" ? await unsaved.current.get(kind)?.() : undefined;
    if (err) { setError(err); return; }
    const r = await saveOtOutcome(d.id, { ...outcome, [kind]: v });
    if (r.error) setError(r.error); else { setError(""); setPickedStep(kind === "wardNotesChoice" ? 4 : null); onRefresh(); }
  });

  const notesDone = oc.otNotesChoice === "NOW" && !!oc.otNotesSavedAt;
  const wardDone = oc.wardNotesChoice === "NOW" && postOpNotesOf(d).length > 0;
  const notesChosen = notesDone || oc.otNotesChoice === "LATER";
  const postOpChosen = wardDone || oc.wardNotesChoice === "LATER";
  const s1 = statusSaved && !changed;

  // Steps in a row; only the current one is open. Saving moves on to the next.
  const STEPS = [
    { n: 1, label: "Status", open: true, done: s1 },
    { n: 2, label: "OT notes", open: s1, done: notesChosen },
    { n: 3, label: "Ward or discharge?", open: s1 && notesChosen, done: toWard },
    // Only for a patient going to the ward
    { n: 4, label: "Post-op notes", open: s1 && toWard, done: postOpChosen },
  ];
  const current = STEPS.find((x) => x.open && !x.done)?.n ?? [...STEPS].reverse().find((x) => x.open)?.n ?? 1;
  const step = pickedStep && STEPS[pickedStep - 1].open ? pickedStep : current;
  const advance = () => { setPickedStep(null); onRefresh(); };

  const title = ["Status of the operation", "Complete OT notes now or later?", "Shift the patient to the ward, or discharge?", "Complete post-op notes now or later?"][step - 1];

  return (
    <section className="ot-flat rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] min-w-0">
      <ol className="flex flex-wrap items-center gap-1 px-2 py-2 border-b border-[var(--color-border)]">
        {STEPS.map((x) => {
          const on = x.n === step;
          return (
            <li key={x.n}>
              <button type="button" disabled={!x.open} onClick={() => setPickedStep(x.n)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${on ? "bg-[var(--color-primary-50)] text-[var(--color-primary-800)] ring-1 ring-[var(--color-primary-200)]" : "text-[var(--color-ink-600)] enabled:hover:bg-[var(--color-surface-sunken)]"}`}>
                <span className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center ${x.done ? "bg-[var(--color-primary-600)] text-white" : "border border-[var(--color-ink-300)] text-[var(--color-ink-500)]"}`}>{x.done ? <CheckCircle2 size={10} /> : x.n}</span>
                {x.label}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="px-4 py-3">
        <h2 className="text-sm font-semibold text-[var(--color-ink-900)] mb-2.5">{title}</h2>

        {step === 1 && (
          <>
            <Seg options={[{ value: "UNEVENTFUL", label: "Uneventful" }, { value: "EVENTFUL", label: "Eventful" }]}
              value={o.eventful ? "EVENTFUL" : "UNEVENTFUL"} disabled={!canDecide}
              tone={(v) => (v === "EVENTFUL" ? "bg-amber-600 text-white" : "bg-[var(--color-primary-600)] text-white")}
              onChange={(v) => setO({ ...o, eventful: v === "EVENTFUL" })} />
            {o.eventful && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mt-3">
                <KeywordBox label="Reason" value={o.reason} onChange={(x) => setO({ ...o, reason: x })} keywords={EVENT_REASON_KEYWORDS} storeKey="ot_event_reason" />
                <KeywordBox label="At what step" value={o.step} onChange={(x) => setO({ ...o, step: x })} keywords={steps} storeKey={`ot_steps_${(d.surgery ?? "").toLowerCase().slice(0, 30)}`} single placeholder="e.g. Nucleus removal" />
                <KeywordBox label="Intra-op management" value={o.intraOp} onChange={(x) => setO({ ...o, intraOp: x })} keywords={INTRAOP_KEYWORDS} storeKey="ot_intraop" />
                <KeywordBox label="Post-op management" value={o.postOp} onChange={(x) => setO({ ...o, postOp: x })} keywords={POSTOP_KEYWORDS} storeKey="ot_postop" />
              </div>
            )}
            {canDecide && (!statusSaved || changed) && (
              <div className="mt-3 flex justify-end">
                <button disabled={pending} onClick={() => start(async () => {
                  const r = await saveOtOutcome(d.id, o);
                  if (r.error) setError(r.error); else { setError(""); advance(); }
                })} className={btnPrimary}>{pending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save status</button>
              </div>
            )}
            {s1 && <p className="mt-2 text-caption text-[var(--color-ink-500)]">Saved · {eventText(outcome)}</p>}
          </>
        )}

        {step === 2 && (
          <>
            <NowLater value={oc.otNotesChoice} onPick={(v) => choose("otNotesChoice", v)} disabled={pending || !can.notes} />
            {oc.otNotesChoice === "LATER" && <LaterNote what={`the OT notes here in OT, before the discharge and by ${lockText(oc)}`} />}
          </>
        )}
        {/* Both notes stay open behind the other steps, so nothing typed in them is lost */}
        {statusSaved && oc.otNotesChoice === "NOW" && <div hidden={step !== 2} className="mt-3"><OtNotesPanel d={d} oc={oc} draft={draft} canEdit={can.notes} onSaved={advance} unsaved={unsaved} embedded /></div>}

        {step === 3 && (
          <>
            <div className="flex flex-wrap gap-2">
              {(can.shiftWard || can.notes) && <button onClick={onToWard} className={btnPrimary}><BedDouble size={14} /> Shift to ward</button>}
              {can.discharge && <button onClick={onDischarge} disabled={!notesDone} title={notesDone ? undefined : "Complete and save the OT notes first"} className={btnGhost}><LogOut size={14} /> Discharge</button>}
            </div>
            <p className="mt-2 text-caption text-[var(--color-ink-500)]">
              Shift to ward goes on to the post-op notes.{can.discharge ? (notesDone ? "" : " To discharge from here, complete and save the OT notes first.") : " Discharging needs the IPD Discharge permission."}
            </p>
          </>
        )}

        {step === 4 && (
          <>
            <NowLater value={oc.wardNotesChoice} onPick={(v) => choose("wardNotesChoice", v)} disabled={pending || !can.notes} />
            {oc.wardNotesChoice === "LATER" && <LaterNote what="the post-op notes in Doctor's Notes, in the IPD file" />}
          </>
        )}
        {s1 && toWard && oc.wardNotesChoice === "NOW" && <div hidden={step !== 4} className="mt-3"><WardNotes d={d} canEdit={can.notes} onSaved={() => { setPickedStep(4); onRefresh(); }} unsaved={unsaved} /></div>}
        {step === 4 && postOpChosen && onShiftWard && (
          <div className="mt-3 flex justify-end"><button onClick={onShiftWard} className={btnPrimary}><BedDouble size={14} /> Shift to ward now</button></div>
        )}

        <div className="mt-2"><ErrorLine text={error} /></div>
      </div>
    </section>
  );
}

function LaterNote({ what }: { what: string }) {
  return (
    <p className="mt-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/60 px-3 py-2 text-sm text-[var(--color-ink-700)]">
      Later: complete {what}. Next, use <b>Shift to ward</b>.
    </p>
  );
}

/* ── OT notes (one copy in OT, one in the IPD file) ────────────────────── */

/** "midnight of 18 Dec 2026, Fri": the second midnight after the operation. */
const lockText = (oc: OtCaseData) => {
  const at = otNotesLockAt(oc);
  return at ? `midnight of ${fmtDay(new Date(at.getTime() - 60_000).toISOString())}` : "two midnights after the operation";
};

/** The OT notes as saved, else the draft built from the template and the times so far. */
function notesCopyOf(d: FileData, oc: OtCaseData, draft: OtNotesData): OtNotesCopy {
  return oc.otNotes ?? buildOtNotesCopy(draft, {
    outcome: { eventful: oc.eventful, reason: oc.eventReason, step: oc.eventStep, intraOp: oc.intraOp, postOp: oc.postOp },
    times: { shiftedToOt: d.shiftedToOtAt, begun: oc.begunAt, anaesthesia: oc.anaesthesiaAt, ended: oc.endedAt, aborted: oc.abortedAt },
    abort: oc.abortedAt ? { at: oc.abortedAt, step: oc.abortStep ?? "", reason: oc.abortReason ?? "", by: oc.abortedBy ?? "" } : null,
  });
}

/** Shift to ward: asks first, with a preview of the OT notes (draft until saved). */
function ShiftWardDialog({ d, oc, draft, pending, error, onYes, onNo }: { d: FileData; oc: OtCaseData; draft: OtNotesData; pending: boolean; error: string; onYes: () => void; onNo: () => void }) {
  const notes = useMemo(() => notesCopyOf(d, oc, draft), [d, oc, draft]);
  return (
    <Modal title="Move the patient to the ward?" onClose={onNo} wide>
      <p className="text-sm text-[var(--color-ink-600)] mb-3">
        Do you wish to move the patient to the ward? The file goes back to IPD (post-op ward). Only the OT notes stay in this module; they can be edited until the patient is discharged, or {lockText(oc)}, whichever comes first.
      </p>
      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/40">
        <p className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-2 text-xs font-semibold text-[var(--color-ink-600)]">
          <span>OT notes preview</span>
          <span className="font-medium text-[var(--color-ink-400)]">{oc.otNotesSavedAt ? `Saved by ${oc.otNotesSavedBy} · ${fmtFull(oc.otNotesSavedAt)}` : "Draft, not saved yet"}</span>
        </p>
        <div className="max-h-[50vh] overflow-y-auto p-3">
          <OtNotesView value={notes} f={d} template={(d.defaults.otNotes as OtNotesData).steps} />
        </div>
      </div>
      <div className="mt-2"><ErrorLine text={error} /></div>
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={onNo} className={btnGhost}>No</button>
        <button disabled={pending} onClick={onYes} className={btnPrimary}><BedDouble size={14} /> Yes, move to ward</button>
      </div>
    </Modal>
  );
}

function OtNotesPanel({ d, oc, draft, canEdit, onSaved, embedded, unsaved }: { d: FileData; oc: OtCaseData; draft: OtNotesData; canEdit: boolean; onSaved: () => void; embedded?: boolean; unsaved?: Unsaved }) {
  // Until something is typed, the notes follow the status and the times of the operation
  const from = JSON.stringify([oc.eventful, oc.eventReason, oc.eventStep, oc.intraOp, oc.postOp, d.shiftedToOtAt, oc.begunAt, oc.anaesthesiaAt, oc.endedAt, oc.abortedAt]);
  const outcome: OtOutcome = { eventful: oc.eventful, reason: oc.eventReason, step: oc.eventStep, intraOp: oc.intraOp, postOp: oc.postOp };
  const [state, setState] = useState(() => ({ from, outcome, value: notesCopyOf(d, oc, draft), touched: false }));
  // Changed after typing here: only what the status wrote is replaced, what was typed stays
  if (state.from !== from) setState({ from, outcome, touched: state.touched, value: state.touched && !oc.abortedAt ? withOutcome(state.value, state.outcome, outcome) : state.touched ? state.value : notesCopyOf(d, oc, draft) });
  const { value, touched } = state;
  const dirty = touched || !oc.otNotesSavedAt;
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const open = otNotesOpen(oc, d.status === "DISCHARGED");
  const frozen = oc.otNotes?.frozen;
  const editable = canEdit && open && !frozen;
  const [askFreeze, setAskFreeze] = useState(false);
  const act = (fn: () => Promise<{ error?: string }>) => start(async () => {
    const r = await fn();
    if (r.error) { setError(r.error); return; }
    setError("");
    onSaved();
  });
  const saveNow = async () => {
    const r = await saveOtNotes(d.id, value);
    if (r.error) { setError(r.error); return r.error; }
    setError("");
    setState((s) => ({ ...s, touched: false }));
    return undefined;
  };
  const save = () => start(async () => { if (!(await saveNow())) onSaved(); });
  useKeep(unsaved, "otNotesChoice", editable && touched, saveNow);
  useUnsaved({ label: "OT Notes", dirty: () => editable && touched, save: saveNow });
  return (
    <div className={embedded ? "space-y-3" : "ot-flat rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4 space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!embedded && <h2 className="text-sm font-bold text-[var(--color-ink-900)]">OT Notes</h2>}
        <span className="text-caption text-[var(--color-ink-500)]">
          {oc.otNotesSavedAt ? `Saved by ${oc.otNotesSavedBy} · ${fmtFull(oc.otNotesSavedAt)}` : oc.otNotes ? "Filled from the draft, not saved yet" : "Not saved yet"}
          {" · "}{frozen ? `frozen by ${frozen.by} · ${fmtFull(frozen.at)}` : !open ? "locked, not frozen" : `editable until the discharge, or ${lockText(oc)}`} · a copy is kept in the patient file
        </span>
        {oc.otNotes && d.canPrint && (
          <button type="button" disabled={pending || touched} title={touched ? "Save the changes first" : "Print or save as PDF"}
            onClick={() => printInPlace(`/ipd-print/${d.id}/ot-notes`)} className={`${btnGhost} ml-auto`}>
            <Printer size={14} /> Print
          </button>
        )}
        {/* One button at a time: Save while there is something to save, then Freeze */}
        {editable && dirty && (
          <button disabled={pending} onClick={save} className={`${btnPrimary} ${oc.otNotes && d.canPrint ? "" : "ml-auto"}`}>
            {pending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save OT notes
          </button>
        )}
        {canEdit && !frozen && !(editable && dirty) && (oc.otNotes || editable) && (
          <button type="button" disabled={pending} onClick={() => setAskFreeze(true)} className={`${btnGhost} ${oc.otNotes && d.canPrint ? "" : "ml-auto"}`}><Lock size={14} /> Freeze</button>
        )}
        {canEdit && frozen && open && (
          <button type="button" disabled={pending} onClick={() => act(() => unfreezeOtNotes(d.id))} className={btnGhost}><Unlock size={14} /> Unfreeze</button>
        )}
      </div>
      <OtNotesView value={value} f={d} editable={editable} onChange={(v) => setState((s) => ({ ...s, value: v, touched: true }))} onAdopt={(v) => setState((s) => ({ ...s, value: v }))} template={(d.defaults.otNotes as OtNotesData).steps} />
      <ErrorLine text={error} />
      {askFreeze && (
        <ConfirmDialog title="Freeze the OT notes?" message={open ? "They are saved as they are now and can't be edited until someone unfreezes them." : "They can no longer be edited, so they are closed as they are now."}
          confirmLabel="Freeze" onCancel={() => setAskFreeze(false)}
          onConfirm={() => {
            setAskFreeze(false);
            act(async () => {
              const err = editable && dirty ? await saveNow() : undefined;
              return err ? { error: err } : freezeOtNotes(d.id);
            });
          }} />
      )}
    </div>
  );
}

/* ── Post-op notes / discharge summary, completed from OT ──────────────── */

/** Post-op notes: the Doctor's Notes themselves, kept in the same list of the patient file. */
function WardNotes({ d, canEdit, onSaved, unsaved }: { d: FileData; canEdit: boolean; onSaved: () => void; unsaved: Unsaved }) {
  const editing = useRef<(() => boolean) | null>(null);
  // A note is signed by its doctor, never by moving on
  useKeep(unsaved, "wardNotesChoice", canEdit, async () => (editing.current?.() ? "Finalize & Sign the post-op note first, or cancel it." : undefined));
  return <DoctorNotes d={d} can={{ ...READ_ONLY, doctorNotes: canEdit }} openNew={postOpNotesOf(d).length === 0} inOt editing={editing} onRefresh={onSaved} />;
}

/* ── Discharge now (summary signed with OTP) ───────────────────────────── */

function DischargeFromOt({ d, oc, outcome, kept, onKeep, onDone }: { d: FileData; oc: OtCaseData; outcome: OtOutcome; /** Edits left in the summary when it was closed. */ kept: DischargeData | null; onKeep: (v: DischargeData | null) => void; onDone: (udid: string) => void }) {
  const saved = kept ?? d.forms.find((f) => f.key === "discharge")?.data;
  // Created from the file and the operation just done, or opened again as it was left
  const build = (from: unknown): DischargeData => {
    const file = d.defaults.discharge as DischargeData;
    const base = isDischargeData(from) ? reopenDischarge(from, file, d.orders) : file;
    return {
      ...base,
      procedure: {
        ...base.procedure,
        name: base.procedure.name || d.surgery || "",
        eye: base.procedure.eye || d.laterality || "",
        implant: base.procedure.implant || d.implant || "",
        anaesthesia: base.procedure.anaesthesia || d.anaesthesia || "",
        date: base.procedure.date || (oc.endedAt ? istDay(oc.endedAt) : ""),
        events: base.procedure.events || eventText(outcome),
      },
    };
  };
  const [opened] = useState(() => build(saved));
  const { text: typed, setText, saveState, saveError, signWith, canClear, clear, round } = useDischargeDraft({
    opened, fresh: () => build(null), hasSaved: isDischargeData(saved), resumed: !!kept, onKeep, save: (v) => saveOtWardForm(d.id, "discharge", v),
  });
  // What is only read from the file follows it, also when the status or the OT notes change while this tab is open
  const text = build(typed);
  const notes = text.remarks ?? "";
  const setNotes = (v: string) => setText({ ...text, remarks: v });
  const [sentTo, setSentTo] = useState("");
  const [testCode, setTestCode] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const sendOtp = () => start(async () => {
    setError("");
    const r = await requestOtDischargeOtp(d.id);
    if (r.error) setError(r.error); else { setSentTo(r.email ?? "your email"); setTestCode(r.testCode ?? ""); }
  });
  const sign = () => start(async () => {
    let udid = d.udid;
    const err = await signWith(async () => { const r = await dischargeFromOt(d.id, code, text, notes); udid = r.udid ?? udid; return r; });
    if (err) setError(err); else onDone(udid);
  });
  return (
    <div className="space-y-4">
      <DischargeEditor key={round} value={text} onChange={setText} editable ctx={dischargeCtx(d)} onClear={canClear && !pending ? clear : undefined} />
      <div>
        <label className={labelCls}>Additional notes (optional)</label>
        {/* Keyword chips with "+ Custom" and a type-ahead list */}
        <div className="mb-1.5"><ChipRow storeKey={FIELD_OPTIONS.billingRemarks.storeKey} builtIns={FIELD_OPTIONS.billingRemarks.builtIns} prefix="+ " isOn={(x) => notes.includes(x)} onPick={(x) => setNotes(notes.includes(x) ? notes : (notes.trim() ? `${notes.trim()}, ${x}` : x))} onRemove={(x) => setNotes(removeCsv(notes, x))} /></div>
        <SuggestField storeKey={FIELD_OPTIONS.billingRemarks.storeKey} builtIns={FIELD_OPTIONS.billingRemarks.builtIns} value={notes} onChange={setNotes}>
          {(sp) => <textarea {...sp} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="e.g. insurance, billing remarks…" className={inputCls} />}
        </SuggestField>
      </div>
      <div className="border-t border-[var(--color-border)] pt-3 space-y-2">
        <p className="flex items-center gap-3 text-sm font-semibold text-[var(--color-ink-800)]">Sign with OTP <SaveIndicator state={saveState} /></p>
        {sentTo ? (
          <>
            <p className="text-caption text-[var(--color-ink-500)]">A 6-digit code was sent to {sentTo}. It expires in 5 minutes.</p>
            {testCode && <p className="rounded-lg bg-amber-50 px-3 py-2 text-caption font-medium text-amber-800">Test site, no email is sent. Your code is <span className="font-bold tracking-[0.2em] tabular-nums">{testCode}</span></p>}
            <div className="flex flex-wrap gap-2">
              <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="Enter OTP" className={`${inputCls} max-w-[160px] tracking-[0.3em] font-semibold`} />
              <button disabled={pending || code.length !== 6} onClick={sign} className={btnPrimary}><ShieldCheck size={14} /> Sign & Discharge</button>
              <button disabled={pending} onClick={sendOtp} className={btnGhost}>Resend</button>
            </div>
          </>
        ) : (
          <button disabled={pending || !text.diagnosis.trim()} onClick={sendOtp} title={text.diagnosis.trim() ? undefined : "Add the diagnosis first"} className={btnPrimary}>Send OTP to my email</button>
        )}
        <ErrorLine text={error || saveError} />
      </div>
    </div>
  );
}
