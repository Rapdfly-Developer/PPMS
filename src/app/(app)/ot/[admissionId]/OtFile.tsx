"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import {
  ArrowLeft, User, FolderOpen, CheckCircle2, Circle, ShieldCheck, Play, Syringe, Square, BedDouble, OctagonX, Lock,
  ChevronDown, ChevronUp, AlertTriangle, Loader2, Save, LogOut, Printer, Hash, FileText, Unlock, Pencil,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { fileHref } from "@/lib/file-href";
import { printInPlace } from "@/lib/print-in-place";
import { normalizeDischarge, isDischargeData, tabColour, wardTypeText, OT_EDITABLE_KEYS, type DischargeData } from "@/lib/ipd";
import { defaultPostOp, isV2, type OtNotesData, type PostOpData } from "@/lib/ipd-forms";
import {
  ABORT_REASON_KEYWORDS, ANAESTHESIA_DELAY_KEYWORDS, ANAESTHESIA_DELAY_MIN, EVENT_REASON_KEYWORDS, INTRAOP_KEYWORDS,
  OT_STAGE_LABEL, POSTOP_KEYWORDS, SHIFT_DELAY_KEYWORDS, SHIFT_DELAY_MIN, buildOtNotesCopy, eventText,
  minutesBetween, otNotesOpen, otStage, stepKeywords, type OtNotesCopy, type OtOutcome, type VerifyMap,
} from "@/lib/ot";
import { ErrorLine, FormPanel, LongSummary, Modal, dischargeCtx, summaryTitle, type Can, type FileData } from "../../ipd/[admissionId]/PatientFile";
import { OtNotesView } from "../../ipd/[admissionId]/OtNotesView";
import { PatientPhoto } from "../../emr/[udid]/PatientPhoto";
import { PostOpForm, Seg, type EducationPart } from "../../ipd/[admissionId]/IpdForms";
import { ChromeTabBar, type ChromeTab } from "@/components/ui/ChromeTabBar";
import { DischargeEditor } from "../../ipd/[admissionId]/DischargeEditor";
import { ChipRow, SuggestField, removeCsv, replaceTail, useCustomOptions } from "../../ipd/[admissionId]/customOptions";
import { FIELD_OPTIONS } from "@/lib/ipd-field-options";
import { useSuggest } from "@/components/ui/Suggest";
import {
  abortOperation, anaesthesiaAdministered, beginOperation, confirmOtVerified, dischargeFromOt, endOperation,
  requestOtDischargeOtp, saveOtNotes, saveOtOutcome, saveOtWardForm, shiftToWard, unverifyOtForm, verifyOtForm,
} from "../actions";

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

interface OtCan { verify: boolean; operate: boolean; notes: boolean; shiftWard: boolean; discharge: boolean; ipd: boolean; profile: boolean }
type Item = { key: string; title: string; display: boolean };

const fmtTime = (iso: string | null) => (iso ? format(new Date(iso), "h:mm a") : "-");
const fmtFull = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE, h:mm a") : "-");
const fmtDay = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE") : "-");
const istDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const uid = () => Math.random().toString(36).slice(2, 10);

const inputCls = "w-full rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-sm text-[var(--color-ink-800)] placeholder:text-[var(--color-ink-300)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent";
const labelCls = "text-[10.5px] font-bold tracking-wider text-[var(--color-ink-500)] uppercase block mb-1";
const btnPrimary = "inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-[var(--color-primary-600)] text-white hover:bg-[var(--color-primary-700)] disabled:opacity-60 transition-colors";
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

/** The OT time stamps as in the EMR banner: label and time in pairs, durations in green (counting while running). */
type TsCell = { label: string; value: string; live?: boolean; bad?: boolean } | null;
function OtTimeStamps({ title, tone, pairs, footer }: { title: string; tone: "live" | "done" | "bad"; pairs: [TsCell, TsCell][]; footer?: string | null }) {
  const lbl = "text-caption uppercase tracking-wide text-white/45 whitespace-nowrap";
  const val = (c: TsCell) => `text-caption tabular-nums whitespace-nowrap ${c?.live ? "font-semibold text-emerald-300" : c?.bad ? "font-semibold text-red-200" : "text-white/75"}`;
  const head = tone === "live" ? "text-emerald-400" : tone === "bad" ? "text-red-300" : "text-white/50";
  const dot = tone === "live" ? "bg-emerald-400" : tone === "bad" ? "bg-red-400" : "bg-slate-400";
  return (
    <div className="rounded-xl border border-white/12 bg-white/8 p-2 h-full">
      <div className="flex items-center gap-2 mb-1">
        <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
        <span className={`text-xs font-bold uppercase tracking-wide ${head}`}>{title}</span>
      </div>
      <div className="gap-y-0.5" style={{ display: "grid", gridTemplateColumns: "auto auto auto auto", columnGap: "6px" }}>
        {pairs.map(([l, r], i) => (!l && !r ? null : (
          <Fragment key={i}>
            <span className={lbl}>{l?.label ?? ""}</span>
            <span className={val(l)} suppressHydrationWarning>{l?.value ?? ""}</span>
            <span className={`${lbl} pl-2`}>{r?.label ?? ""}</span>
            <span className={val(r)} suppressHydrationWarning>{r?.value ?? ""}</span>
          </Fragment>
        )))}
      </div>
      {footer && (
        <div className={`flex items-center gap-1 text-caption pt-1 border-t border-white/10 mt-1.5 ${tone === "bad" ? "text-red-200" : "text-emerald-300/80"}`}>
          {tone === "bad" ? <OctagonX size={10} className="shrink-0" /> : <CheckCircle2 size={10} className="shrink-0" />}
          {footer}
        </div>
      )}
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

/** From a time to another (or to now while still running), as "45m" or "1h 20m". */
const span = (from: string, to: string | null, now: number) => {
  const m = Math.max(0, Math.floor(((to ? new Date(to).getTime() : now) - new Date(from).getTime()) / 60000));
  const h = Math.floor(m / 60);
  return h > 0 ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m`;
};


/* ── Page ──────────────────────────────────────────────────────────────── */

export function OtFile({ d, oc, items: given, draft, can }: { d: FileData; oc: OtCaseData; items: Item[]; draft: OtNotesData; can: OtCan }) {
  // The long summary shows its day and date (or Today's)
  const items = given.map((i) => (i.key === "summary" ? { ...i, title: summaryTitle(d.visitDate) } : i));
  const router = useRouter();
  const refresh = () => router.refresh();
  const required = items.map((i) => i.key);
  const stage = otStage(oc, required);
  const operating = stage === "OPERATING" || stage === "ANAESTHESIA";
  // Ticks while the patient is in OT (the In OT and Surgery times count live)
  const now = useNow(stage !== "DONE" && stage !== "ABORTED");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<null | "confirm" | "begin" | "anaesthesia" | "anaesthesiaReason" | "end" | "abort" | "shift" | "shiftReason" | "dischargeAsk" | "discharge">(null);
  const [showSummary, setShowSummary] = useState(true);
  const [picked, setPicked] = useState(items[0]?.key ?? "summary");
  // Forms other than Nurse / Draft OT / Draft Post-op notes open for editing only after the warning
  const [unlocked, setUnlocked] = useState<Set<string>>(() => new Set());
  const [editAsk, setEditAsk] = useState<string | null>(null);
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
  const verifiedCount = required.filter((k) => oc.verified[k]).length;
  const rowOf = (key: string) => d.forms.find((f) => f.key === key);
  const steps = useMemo(() => stepKeywords(draft.steps ?? []), [draft.steps]);
  const leftOt = stage === "DONE" || stage === "ABORTED";
  const verifying = stage === "VERIFY" || stage === "CONFIRM";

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

  /* Header: patient demographics, surgery and implant large and bold */
  // The same dark teal patient banner as IPD and the patient profile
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

      {/* Laid out like the EMR banner: patient on the left, the OT status panel on the right */}
      <div className="relative z-10 p-2.5 sm:p-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="flex gap-2 flex-1 min-w-0">
            <div className="shrink-0">
              <PatientPhoto src={d.patient.photoUrl ? fileHref(d.patient.photoUrl)! : null} alt={d.patient.name} statusDot={leftOt ? "closed" : "active"} />
            </div>
            <div className="flex-1 min-w-0">
              {/* Name row, with the surgery as a chip (as the EMR shows the diagnosis) */}
              <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                <h2 className="text-base sm:text-lg font-bold text-white leading-tight">{d.patient.name}</h2>
                <span className="text-xs text-white/55">{d.patient.age}y · {(d.patient.sex || "").charAt(0).toUpperCase()}</span>
                <span className="clinical-diagnosis-chip-dark text-micro px-2 py-0.5 rounded-full border">
                  {d.laterality && <span className="clinical-laterality">{d.laterality} </span>}
                  {d.surgery || "Surgery not recorded"}{hasImplant ? ` + ${d.implant}` : ""}
                  {d.anaesthesia && <span className="opacity-80"> · {d.anaesthesia}</span>}
                </span>
              </div>
              {/* Identity line */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-white/65">
                <span className="inline-flex items-center gap-1.5 text-teal-100 font-mono font-semibold tracking-wide"><Hash size={10} />{d.patient.id}</span>
                <span className="inline-flex items-center gap-1.5"><BedDouble size={10} />Ward {d.ward || "-"}{d.wardType ? ` (${wardTypeText(d.wardType)})` : ""}</span>
                <span>File {d.fileNo || "-"}</span>
                <span>Floor {d.floor || "-"}</span>
                <span>DOS {fmtDay(d.surgeryDate)}</span>
                <span>Surgeon {d.doctor}</span>
              </div>
              {(oc.anaesthesiaDelayReason || oc.shiftDelayReason) && (
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-caption text-amber-200">
                  {oc.anaesthesiaDelayReason && <span><AlertTriangle size={10} className="inline mr-1" />Anaesthesia delay: {oc.anaesthesiaDelayReason}</span>}
                  {oc.shiftDelayReason && <span><AlertTriangle size={10} className="inline mr-1" />Shift delay: {oc.shiftDelayReason}</span>}
                </div>
              )}
            </div>
          </div>

          {/* Right: OT status panel with the time stamps, as in the EMR banner */}
          <div className="shrink-0 sm:w-fit">
            <OtTimeStamps
              title={stage === "DONE" && oc.dischargedFromOt ? "Discharged" : OT_STAGE_LABEL[stage]}
              tone={stage === "ABORTED" ? "bad" : leftOt ? "done" : "live"}
              pairs={[
                [d.shiftedToOtAt ? { label: "In OT", value: fmtTime(d.shiftedToOtAt) } : null, oc.confirmedAt ? { label: "Verified", value: fmtTime(oc.confirmedAt) } : null],
                [oc.begunAt ? { label: "Draped", value: fmtTime(oc.begunAt) } : null, oc.anaesthesiaAt ? { label: "Anaesthesia", value: fmtTime(oc.anaesthesiaAt) } : null],
                [
                  oc.abortedAt ? { label: "Aborted", value: fmtTime(oc.abortedAt), bad: true } : oc.endedAt ? { label: "Ended", value: fmtTime(oc.endedAt) } : null,
                  oc.shiftedToWardAt ? { label: oc.dischargedFromOt ? "Discharged" : "To ward", value: fmtTime(oc.shiftedToWardAt) } : null,
                ],
                [
                  oc.begunAt ? { label: "Surgery", value: span(oc.begunAt, oc.endedAt ?? oc.abortedAt, now), live: !oc.endedAt && !oc.abortedAt } : null,
                  d.shiftedToOtAt ? { label: "In OT for", value: span(d.shiftedToOtAt, oc.shiftedToWardAt, now), live: !leftOt } : null,
                ],
              ]}
              footer={oc.shiftedToWardAt
                ? `${oc.dischargedFromOt ? "Discharged" : "Shifted to ward"} ${fmtTime(oc.shiftedToWardAt)}${oc.shiftedToWardBy ? ` · ${oc.shiftedToWardBy}` : ""}`
                : oc.abortedAt ? `Aborted ${fmtTime(oc.abortedAt)}${oc.abortedBy ? ` · ${oc.abortedBy}` : ""}` : null}
            />
          </div>
        </div>
      </div>
    </section>
  );

  const topBar = (
    <div className="flex items-center justify-between gap-3 mb-3">
      <Link href="/ot" className="inline-flex items-center gap-1.5 text-label sm:text-sm font-medium text-[var(--color-ink-500)] hover:text-[var(--color-ink-800)]"><ArrowLeft size={15} /> OT Schedule</Link>
      <div className="flex flex-wrap justify-end gap-2">
        {can.ipd && <Link href={`/ipd/${d.id}?returnTo=${encodeURIComponent(`/ot/${d.id}`)}`} className={btnGhost}><FolderOpen size={14} /> Patient File</Link>}
        {can.profile && <Link href={`/patients/${d.udid}?source=ot&returnTo=${encodeURIComponent(`/ot/${d.id}`)}`} className={btnGhost}><User size={14} /> Patient Profile</Link>}
      </div>
    </div>
  );

  /* After the file is shifted to the ward: only the OT notes stay here */
  if (leftOt) {
    return (
      <div className="fade-in pb-24">
        {topBar}
        <div className="mb-3">{header}</div>
        <div className={`rounded-lg px-3.5 py-2 mb-3 text-sm ${stage === "ABORTED" ? "border border-red-200 bg-red-50 text-red-800" : "border border-slate-200 bg-slate-50 text-slate-700"}`}>
          {stage === "ABORTED"
            ? <>Operation aborted at {fmtFull(oc.abortedAt)} at step <b>{oc.abortStep}</b>. Reason: {oc.abortReason}. The file was shifted back to IPD.</>
            : oc.dischargedFromOt
              ? <>Discharged from OT by {oc.shiftedToWardBy} on {fmtFull(oc.shiftedToWardAt)}. The file is in the Patient Library.</>
              : <>Shifted to ward by {oc.shiftedToWardBy} on {fmtFull(oc.shiftedToWardAt)}. The file is in IPD; only the OT notes stay in this module.</>}
        </div>
        <OtNotesPanel d={d} oc={oc} draft={draft} canEdit={can.notes} onSaved={refresh} />
      </div>
    );
  }

  /* Action bar: the next step only */
  const outcome: OtOutcome = { eventful: oc.eventful, reason: oc.eventReason, step: oc.eventStep, intraOp: oc.intraOp, postOp: oc.postOp };
  const anaesthesiaLate = !!oc.begunAt && minutesBetween(oc.begunAt, new Date(now)) > ANAESTHESIA_DELAY_MIN;
  const shiftLate = !!oc.endedAt && minutesBetween(oc.endedAt, new Date(now)) > SHIFT_DELAY_MIN;
  const later = oc.otNotesChoice === "LATER" || oc.wardNotesChoice === "LATER";

  const msg = "text-sm text-[var(--color-ink-700)]";
  const actionBar = (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2.5 mt-2 mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        {stage === "VERIFY" && <p className={msg}>Verify and freeze each form again in OT · <b className="tabular-nums">{verifiedCount}/{required.length}</b></p>}
        {stage === "CONFIRM" && <p className={msg}>Every form is verified. Confirm once again to unlock Begin operation.</p>}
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
          <button disabled={pending} onClick={() => setDialog("confirm")} className={btnPrimary}><ShieldCheck size={14} /> Confirm everything</button>
        )}
        {stage === "READY" && can.operate && (
          <button disabled={pending} onClick={() => setDialog("begin")} className={btnPrimary}><Play size={14} /> Begin operation</button>
        )}
        {stage === "OPERATING" && can.operate && (
          <button disabled={pending} onClick={() => setDialog(anaesthesiaLate ? "anaesthesiaReason" : "anaesthesia")} className={btnPrimary}><Syringe size={14} /> Anaesthesia administered</button>
        )}
        {stage === "ANAESTHESIA" && can.operate && (
          <button disabled={pending} onClick={() => setDialog("end")} className={btnPrimary}><Square size={14} /> End operation</button>
        )}
        {stage === "ENDED" && can.shiftWard && (
          <button disabled={pending || !oc.outcomeSavedAt} title={oc.outcomeSavedAt ? undefined : "Record the status first"}
            onClick={() => setDialog("shift")}
            className={`${btnPrimary} ${later && oc.outcomeSavedAt ? "ring-2 ring-offset-1 ring-[var(--color-primary-300)]" : ""}`}>
            <BedDouble size={14} /> Shift to ward
          </button>
        )}
      </div>
      {error && <div className="w-full"><ErrorLine text={error} /></div>}
    </div>
  );

  const twoCol = stage === "ENDED";
  const summaryCard = (
    <div className={`rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden ${twoCol ? "lg:sticky lg:flex lg:flex-col" : ""}`}
      style={twoCol ? { top: pinH + 8, maxHeight: `calc(100dvh - var(--rf-header-h, 56px) - ${pinH + 24}px)` } : undefined}>
      <button onClick={() => setShowSummary((v) => !v)} className="w-full flex items-center justify-between gap-2 px-4 py-2 text-left hover:bg-[var(--color-surface-sunken)]/60 shrink-0">
        <span className="text-sm font-bold text-[var(--color-ink-900)]">Patient Long Summary</span>
        {showSummary ? <ChevronUp size={16} className="text-[var(--color-ink-400)]" /> : <ChevronDown size={16} className="text-[var(--color-ink-400)]" />}
      </button>
      {showSummary && <div className={`px-4 pb-3 overflow-y-auto ${twoCol ? "max-h-[380px] lg:max-h-none lg:flex-1 lg:min-h-0" : ""}`}><LongSummary visitId={d.visitId} complaint={d.complaint} diagnoses={d.diagnoses} /></div>}
    </div>
  );

  // Verify & next: verify this form, then open the next one still to verify
  const nextToVerify = (after: string) => {
    const i = tabs.findIndex((x) => x.key === after);
    const rest = [...tabs.slice(i + 1), ...tabs.slice(0, i)];
    return rest.find((x) => !oc.verified[x.form])?.key ?? after;
  };
  const barTabs: ChromeTab[] = tabs.map((t) => ({
    id: t.key, title: t.title, label: t.title,
    icon: t.key === "summary" ? <FileText size={14} className="shrink-0 text-[var(--color-ink-400)]" />
      : oc.verified[t.form] ? <CheckCircle2 size={14} className="shrink-0 text-emerald-600" /> : <Circle size={14} className="shrink-0 text-[var(--color-ink-300)]" />,
    colour: tabColour(d.tabColours?.[t.key]),
  }));

  return (
    <div className="fade-in pb-24">
      {topBar}
      {/* Patient header and the next action stay pinned while the page scrolls */}
      <div ref={pinRef} className="sticky top-0 z-30 bg-[var(--color-bg)] pt-1 -mt-1">
        {header}
        {actionBar}
      </div>

      {/* While verifying: only the forms (Today's Long Summary is the first one). After Confirm: the summary; after End: summary | decisions side by side */}
      {stage === "ENDED" ? (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 items-start">
          {summaryCard}
          <Decisions d={d} oc={oc} draft={draft} can={can} steps={steps} outcome={outcome}
            onRefresh={refresh}
            onDischarge={() => setDialog("dischargeAsk")}
            onShiftWard={can.shiftWard && oc.outcomeSavedAt ? () => setDialog("shift") : undefined} />
        </div>
      ) : !verifying ? summaryCard : (
        <div>
          <ChromeTabBar label="Forms to verify" activeId={sel?.key ?? ""} onSelect={setPicked} tabs={barTabs} dragDisabled />
          <section className={`rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4 min-w-0 space-y-3 ${sel?.key === tabs[0]?.key ? "rounded-tl-none" : ""}`}>
            {sel && (
              <>
                <div className="sticky z-20 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-sunken)] px-3 py-1.5" style={{ top: pinH + 4 }}>
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-ink-500)]">Verify in OT · <span className="tabular-nums">{verifiedCount}/{required.length}</span></span>
                  {oc.verified[sel.form] ? (
                    <span className="inline-flex flex-wrap items-center gap-2 text-caption font-semibold text-[var(--color-ink-600)]">
                      <span className="inline-flex items-center gap-1.5"><Lock size={12} /> Verified and frozen by {oc.verified[sel.form].by} · {fmtFull(oc.verified[sel.form].at)}</span>
                      {can.verify && !oc.confirmedAt && (
                        <button type="button" disabled={pending} onClick={() => run(() => unverifyOtForm(d.id, sel.form))} className={btnGhost}><Unlock size={13} /> Unfreeze</button>
                      )}
                      {verifiedCount < required.length && (
                        <button type="button" onClick={() => setPicked(nextToVerify(sel.key))} className={btnGhost}>Next form</button>
                      )}
                    </span>
                  ) : can.verify && !oc.confirmedAt ? (
                    <span className="inline-flex flex-wrap items-center gap-2">
                    {can.notes && !OT_EDITABLE_KEYS.includes(sel.form) && !unlocked.has(sel.form) && (
                      <button type="button" onClick={() => setEditAsk(sel.form)} className={btnGhost}><Pencil size={13} /> Edit</button>
                    )}
                    <button disabled={pending} onClick={() => run(() => verifyOtForm(d.id, sel.form), undefined, () => setPicked(nextToVerify(sel.key)))} className={btnPrimary}>
                      {pending ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} {verifiedCount + 1 < required.length ? "Verify & next" : "Verify & freeze"}
                    </button>
                    </span>
                  ) : <span className="text-caption font-semibold text-[var(--color-ink-400)]">Not verified</span>}
                </div>
                <FormPanel key={sel.key} d={d} keyName={sel.form} title={sel.title} display={sel.display} row={rowOf(sel.form)}
                  freezeRow={sel.part === "diet" ? rowOf("diet") : undefined} part={sel.part}
                  can={(OT_EDITABLE_KEYS.includes(sel.form) || unlocked.has(sel.form)) && !oc.verified[sel.form] ? { ...READ_ONLY, edit: can.notes } : READ_ONLY}
                  inOt onRefresh={refresh} />
                {editAsk && (
                  <Modal title="Edit this form in OT?" onClose={() => setEditAsk(null)}>
                    <p className="flex items-start gap-2 text-sm text-[var(--color-ink-700)]">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                      <span>This form was completed in the ward. In OT normally only the Nurse Notes, Draft OT Notes and Draft Post-op Notes are changed. Any change you make here is saved to the patient&apos;s file.</span>
                    </p>
                    <div className="mt-4 flex justify-end gap-2">
                      <button type="button" onClick={() => setEditAsk(null)} className={btnGhost}>Cancel</button>
                      <button type="button" onClick={() => { setUnlocked((s) => new Set(s).add(editAsk)); setEditAsk(null); }} className={btnPrimary}><Pencil size={14} /> Yes, edit</button>
                    </div>
                  </Modal>
                )}
              </>
            )}
          </section>
        </div>
      )}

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
      {dialog === "abort" && <AbortDialog d={d} steps={steps} pending={pending} error={error} onClose={() => setDialog(null)} onAbort={(reason, step) => run(() => abortOperation(d.id, reason, step))} />}
      {dialog === "shift" && (
        <ShiftWardDialog d={d} oc={oc} draft={draft} pending={pending} onNo={() => setDialog(null)}
          onYes={() => (shiftLate ? setDialog("shiftReason") : run(() => shiftToWard(d.id), () => setDialog("shiftReason")))} />
      )}
      {dialog === "shiftReason" && (
        <ReasonDialog title="Reason for the delay" storeKey="ot_shift_delay" keywords={SHIFT_DELAY_KEYWORDS}
          message={`More than ${SHIFT_DELAY_MIN} minutes passed between End operation and Shift to ward.`}
          confirmLabel="Shift to ward" pending={pending} error={error}
          onConfirm={(r) => run(() => shiftToWard(d.id, r))} onClose={() => setDialog(null)} />
      )}
      {dialog === "dischargeAsk" && (
        <ConfirmDialog title="Create the discharge summary?"
          message="Discharging creates the full discharge summary from this file and opens it for a final review. It is signed with an OTP; the patient is then discharged and the file goes to the Patient Library."
          confirmLabel="Yes, create summary" onConfirm={() => setDialog("discharge")} onCancel={() => setDialog(null)} />
      )}
      {dialog === "discharge" && <DischargeFromOt d={d} oc={oc} outcome={outcome} onClose={() => setDialog(null)} onDone={(udid) => router.push(`/patients/${udid}`)} />}
    </div>
  );
}

/* ── Abort ─────────────────────────────────────────────────────────────── */

function AbortDialog({ d, steps, pending, error, onClose, onAbort }: {
  d: FileData; steps: string[]; pending: boolean; error: string; onClose: () => void; onAbort: (reason: string, step: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [step, setStep] = useState("");
  const [sure, setSure] = useState(false);
  return (
    <Modal title="Abort operation" onClose={onClose} wide>
      <p className="text-sm text-[var(--color-ink-600)] mb-3">The time of abortion is recorded now. The OT notes will say the operation was aborted, with the time and the step, and the file goes back to IPD.</p>
      <div className="space-y-3">
        <KeywordBox label="Reason" value={reason} onChange={setReason} keywords={ABORT_REASON_KEYWORDS} storeKey="ot_abort_reason" rows={2} />
        <KeywordBox label="At what step" value={step} onChange={setStep} keywords={steps} storeKey={`ot_steps_${(d.surgery ?? "").toLowerCase().slice(0, 30)}`} single inline placeholder="e.g. Capsulorhexis" />
      </div>
      <div className="mt-4 space-y-3">
        <ErrorLine text={error} />
        {sure ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-red-800">Abort the operation now? This can&apos;t be undone.</span>
            <div className="flex gap-2">
              <button onClick={() => setSure(false)} className={btnGhost}>Back</button>
              <button disabled={pending} onClick={() => onAbort(reason, step)} className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-60"><OctagonX size={14} /> Abort now</button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className={btnGhost}>Cancel</button>
            <button disabled={!reason.trim() || !step.trim()} onClick={() => setSure(true)} className={btnDanger}><OctagonX size={14} /> Abort operation</button>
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

function Decisions({ d, oc, draft, can, steps, outcome, onRefresh, onDischarge, onShiftWard }: {
  d: FileData; oc: OtCaseData; draft: OtNotesData; can: OtCan; steps: string[]; outcome: OtOutcome;
  onRefresh: () => void; onDischarge: () => void;
  onShiftWard?: () => void;
}) {
  const [o, setO] = useState<OtOutcome>(outcome);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const canDecide = can.operate || can.notes;
  const statusSaved = !!oc.outcomeSavedAt;
  const changed = JSON.stringify(o) !== JSON.stringify(outcome);

  const choose = (kind: "otNotesChoice" | "wardNotesChoice", v: "NOW" | "LATER") => start(async () => {
    const r = await saveOtOutcome(d.id, { ...outcome, [kind]: v });
    if (r.error) setError(r.error); else { setError(""); setPickedStep(null); onRefresh(); }
  });

  const notesDone = oc.otNotesChoice === "NOW" && !!oc.otNotes;
  const wardDone = oc.wardNotesChoice === "NOW" && d.forms.some((f) => f.key === "postOpNotes");
  const allNow = notesDone && wardDone;
  const s1 = statusSaved && !changed;

  // Steps in a row; only the current one is open. Saving moves on to the next.
  const STEPS = [
    { n: 1, label: "Status", open: true, done: s1 },
    { n: 2, label: "OT notes", open: s1, done: notesDone || oc.otNotesChoice === "LATER" },
    { n: 3, label: "Post-op notes", open: s1, done: wardDone || oc.wardNotesChoice === "LATER" },
    { n: 4, label: "Ward or discharge?", open: allNow, done: false },
  ];
  const current = STEPS.find((x) => x.open && !x.done)?.n ?? [...STEPS].reverse().find((x) => x.open)?.n ?? 1;
  const [pickedStep, setPickedStep] = useState<number | null>(null);
  const step = pickedStep && STEPS[pickedStep - 1].open ? pickedStep : current;
  const advance = () => { setPickedStep(null); onRefresh(); };

  const title = ["Status of the operation", "Complete OT notes now or later?", "Complete post-op notes now or later?", "Move the patient to the ward, or discharge?"][step - 1];

  return (
    <section className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] min-w-0">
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
            {oc.otNotesChoice === "LATER" && <LaterNote what="the OT notes (until the end of today, here in OT)" />}
            {oc.otNotesChoice === "NOW" && <div className="mt-3"><OtNotesPanel d={d} oc={oc} draft={draft} canEdit={can.notes} onSaved={advance} embedded /></div>}
          </>
        )}

        {step === 3 && (
          <>
            <NowLater value={oc.wardNotesChoice} onPick={(v) => choose("wardNotesChoice", v)} disabled={pending || !can.notes} />
            {oc.wardNotesChoice === "LATER" && <LaterNote what="the post-op notes from the IPD file" />}
            {oc.wardNotesChoice === "NOW" && <div className="mt-3"><WardNotes d={d} oc={oc} outcome={outcome} canEdit={can.notes} onSaved={advance} /></div>}
          </>
        )}

        {step === 4 && (
          <>
            <div className="flex flex-wrap gap-2">
              {onShiftWard && <button onClick={onShiftWard} className={btnPrimary}><BedDouble size={14} /> Shift to ward</button>}
              {can.discharge && <button onClick={onDischarge} className={btnGhost}><LogOut size={14} /> Discharge</button>}
            </div>
            {!can.discharge && <p className="mt-2 text-caption text-[var(--color-ink-400)]">Discharging needs the IPD Discharge permission.</p>}
          </>
        )}

        <div className="mt-2"><ErrorLine text={error} /></div>
      </div>
    </section>
  );
}

function LaterNote({ what }: { what: string }) {
  return (
    <p className="mt-2.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/60 px-3 py-2 text-sm text-[var(--color-ink-700)]">
      Later: complete {what}. Next, use <b>Shift to ward</b> at the top.
    </p>
  );
}

/* ── OT notes (one copy in OT, one in the IPD file) ────────────────────── */

/** The OT notes as saved, else the draft built from the template and the times so far. */
function notesCopyOf(d: FileData, oc: OtCaseData, draft: OtNotesData): OtNotesCopy {
  return oc.otNotes ?? buildOtNotesCopy(draft, {
    outcome: { eventful: oc.eventful, reason: oc.eventReason, step: oc.eventStep, intraOp: oc.intraOp, postOp: oc.postOp },
    times: { shiftedToOt: d.shiftedToOtAt, begun: oc.begunAt, anaesthesia: oc.anaesthesiaAt, ended: oc.endedAt, aborted: oc.abortedAt },
    abort: oc.abortedAt ? { at: oc.abortedAt, step: oc.abortStep ?? "", reason: oc.abortReason ?? "", by: oc.abortedBy ?? "" } : null,
  });
}

/** Shift to ward: asks first, with a preview of the OT notes (draft until saved). */
function ShiftWardDialog({ d, oc, draft, pending, onYes, onNo }: { d: FileData; oc: OtCaseData; draft: OtNotesData; pending: boolean; onYes: () => void; onNo: () => void }) {
  const notes = useMemo(() => notesCopyOf(d, oc, draft), [d, oc, draft]);
  return (
    <Modal title="Move the patient to the ward?" onClose={onNo} wide>
      <p className="text-sm text-[var(--color-ink-600)] mb-3">
        Do you wish to move the patient to the ward? The file goes back to IPD (post-op ward). Only the OT notes stay in this module; they can be edited until the end of today.
      </p>
      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/40">
        <p className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-2 text-xs font-semibold text-[var(--color-ink-600)]">
          <span>OT notes preview</span>
          <span className="font-medium text-[var(--color-ink-400)]">{oc.otNotes ? `Saved by ${oc.otNotesSavedBy} · ${fmtFull(oc.otNotesSavedAt)}` : "Draft, not saved yet"}</span>
        </p>
        <div className="max-h-[50vh] overflow-y-auto p-3">
          <OtNotesView value={notes} f={d} template={(d.defaults.otNotes as OtNotesData).steps} />
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button onClick={onNo} className={btnGhost}>No</button>
        <button disabled={pending} onClick={onYes} className={btnPrimary}><BedDouble size={14} /> Yes, move to ward</button>
      </div>
    </Modal>
  );
}

function OtNotesPanel({ d, oc, draft, canEdit, onSaved, embedded }: { d: FileData; oc: OtCaseData; draft: OtNotesData; canEdit: boolean; onSaved: () => void; embedded?: boolean }) {
  const initial: OtNotesCopy = notesCopyOf(d, oc, draft);
  const [value, setValue] = useState<OtNotesCopy>(initial);
  const [dirty, setDirty] = useState(!oc.otNotes);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const open = otNotesOpen(oc);
  const editable = canEdit && open;
  const save = () => start(async () => {
    const r = await saveOtNotes(d.id, value);
    if (r.error) setError(r.error); else { setError(""); setDirty(false); onSaved(); }
  });
  return (
    <div className={embedded ? "space-y-3" : "rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4 space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!embedded && <h2 className="text-sm font-bold text-[var(--color-ink-900)]">OT Notes</h2>}
        <span className="text-caption text-[var(--color-ink-500)]">
          {oc.otNotes ? `Saved by ${oc.otNotesSavedBy} · ${fmtFull(oc.otNotesSavedAt)}` : "Not saved yet"}
          {" · "}{open ? "editable until the end of today" : "locked (end of the day of surgery)"} · a copy is kept in the patient file
        </span>
        {oc.otNotes && (
          <button type="button" disabled={pending || dirty} title={dirty ? "Save the changes first" : "Print or save as PDF"}
            onClick={() => printInPlace(`/ipd-print/${d.id}/ot-notes`)} className={`${btnGhost} ml-auto`}>
            <Printer size={14} /> Print
          </button>
        )}
        {editable && (
          <button disabled={pending || !dirty} onClick={save} className={`${btnPrimary} ${oc.otNotes ? "" : "ml-auto"}`}>
            {pending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save OT notes
          </button>
        )}
      </div>
      <OtNotesView value={value} f={d} editable={editable} onChange={(v) => { setValue(v); setDirty(true); }} template={(d.defaults.otNotes as OtNotesData).steps} />
      <ErrorLine text={error} />
    </div>
  );
}

/* ── Post-op notes / discharge summary, completed from OT ──────────────── */

function WardNotes({ d, oc, outcome, canEdit, onSaved }: { d: FileData; oc: OtCaseData; outcome: OtOutcome; canEdit: boolean; onSaved: () => void }) {
  const savedPostOp = d.forms.find((f) => f.key === "postOpNotes")?.data;

  // Import the eventful details and the surgery day into the drafts
  const [postOp, setPostOp] = useState<PostOpData>(() => {
    const base = isV2(savedPostOp) ? (savedPostOp as PostOpData) : defaultPostOp();
    if ((base.reviews ?? []).length || !oc.endedAt) return base;
    const date = istDay(oc.endedAt);
    return {
      ...base,
      reviews: [{
        id: uid(), date, pod: "POD 0", vaRe: "", vaLe: "", iopRe: "", iopLe: "",
        lids: "", conjunctiva: "", cornea: "", ac: "", pupil: "", lens: "", fundus: "",
        complaints: "", plan: [outcome.eventful && outcome.postOp ? `Post-op management: ${outcome.postOp}` : "", "Continue post-op treatment as charted"].filter(Boolean).join("\n"),
        by: d.me,
      }],
    };
  });
  const [dirty, setDirty] = useState({ postOp: !isV2(savedPostOp) });
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const save = () => start(async () => {
    const r = await saveOtWardForm(d.id, "postOpNotes", postOp);
    if (r.error) { setError(r.error); return; }
    setError("");
    setDirty({ postOp: false });
    onSaved();
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && (
          <button disabled={pending || !dirty.postOp} onClick={save} className={`${btnPrimary} ml-auto`}>
            {pending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save post-op notes
          </button>
        )}
      </div>
      <p className="text-caption text-[var(--color-ink-400)]">Saved into the patient file. They stay editable in IPD until discharge.</p>
      <PostOpForm value={postOp} change={(v) => { setPostOp(v); setDirty({ postOp: true }); }} saveNow={async () => undefined}
        editable={canEdit} canLog={false} addLog={async () => undefined} log={[]} f={d} />
      <ErrorLine text={error} />
    </div>
  );
}

/* ── Discharge now (summary signed with OTP) ───────────────────────────── */

function DischargeFromOt({ d, oc, outcome, onClose, onDone }: { d: FileData; oc: OtCaseData; outcome: OtOutcome; onClose: () => void; onDone: (udid: string) => void }) {
  const saved = d.forms.find((f) => f.key === "discharge")?.data;
  // The summary is created now, from the file and the operation just done
  const [text, setText] = useState<DischargeData>(() => {
    const base = isDischargeData(saved) ? normalizeDischarge(saved, d.orders) : (d.defaults.discharge as DischargeData);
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
  });
  const [notes, setNotes] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const sendOtp = () => start(async () => {
    setError("");
    const r = await requestOtDischargeOtp(d.id);
    if (r.error) setError(r.error); else setSentTo(r.email ?? "your email");
  });
  const sign = () => start(async () => {
    const r = await dischargeFromOt(d.id, code, text, notes);
    if (r.error) setError(r.error); else onDone(r.udid ?? d.udid);
  });
  return (
    <Modal title="Discharge summary · review & sign" onClose={onClose} sheet>
      <div className="space-y-4">
        <div className="rounded-xl bg-[var(--color-surface-sunken)]/50 p-2">
          <DischargeEditor value={text} onChange={setText} editable ctx={dischargeCtx(d)} />
        </div>
        <div>
          <label className={labelCls}>Additional notes (optional)</label>
          {/* Keyword chips with "+ Custom" and a type-ahead list */}
          <div className="mb-1.5"><ChipRow storeKey={FIELD_OPTIONS.billingRemarks.storeKey} builtIns={FIELD_OPTIONS.billingRemarks.builtIns} prefix="+ " isOn={(x) => notes.includes(x)} onPick={(x) => setNotes(notes.includes(x) ? notes : (notes.trim() ? `${notes.trim()}, ${x}` : x))} onRemove={(x) => setNotes(removeCsv(notes, x))} /></div>
          <SuggestField storeKey={FIELD_OPTIONS.billingRemarks.storeKey} builtIns={FIELD_OPTIONS.billingRemarks.builtIns} value={notes} onChange={setNotes}>
            {(sp) => <textarea {...sp} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="e.g. insurance, billing remarks…" className={inputCls} />}
          </SuggestField>
        </div>
        <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/50 p-3 space-y-2">
          <p className="text-sm font-semibold text-[var(--color-ink-800)]">Sign with OTP</p>
          {sentTo ? (
            <>
              <p className="text-caption text-[var(--color-ink-500)]">A 6-digit code was sent to {sentTo}. It expires in 5 minutes.</p>
              <div className="flex flex-wrap gap-2">
                <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="Enter OTP" className={`${inputCls} max-w-[160px] tracking-[0.3em] font-semibold`} />
                <button disabled={pending || code.length !== 6} onClick={sign} className={btnPrimary}><ShieldCheck size={14} /> Sign & Discharge</button>
                <button disabled={pending} onClick={sendOtp} className={btnGhost}>Resend</button>
              </div>
            </>
          ) : (
            <button disabled={pending || !text.diagnosis.trim()} onClick={sendOtp} title={text.diagnosis.trim() ? undefined : "Add the diagnosis first"} className={btnPrimary}>Send OTP to my email</button>
          )}
          <ErrorLine text={error} />
        </div>
      </div>
    </Modal>
  );
}
