"use client";

import { toDateDay } from "@/lib/ist";
import { Fragment, useRef, useState } from "react";
import { layoutOf, type DischargeLayout } from "@/lib/ipd";
import { Activity, AlertTriangle, CalendarClock, ClipboardList, Eye, FileText, FlaskConical, HeartPulse, Pill, Plus, RefreshCw, Scissors, ShieldCheck, Stethoscope, Trash2, X, type LucideIcon } from "lucide-react";
import { InvestigationsForm, type FileInfo } from "./IpdForms";
import { ChipRow, SuggestField, removeLine } from "./customOptions";
import { FIELD_OPTIONS as FO, type FieldOptions } from "@/lib/ipd-field-options";
import { DISCHARGE_TYPES, courseFromFile, durationEnd, invListFromOrders, medsFromDrugs, parseEvents, type DischargeData, type DischargeMed } from "@/lib/ipd";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { CourseTimeline } from "./CourseTimeline";
import { WeekdayHint } from "@/components/ui/WeekdayHint";
import { MedicationEntry } from "@/components/emr/MedicationEntry";
import { ROUTE_OPTIONS } from "@/app/(app)/emr/[udid]/PlanTab";
import { ophthalOfNote, withLastNote, type LastDoctorNote } from "@/lib/ipd";
import { AdmissionOphthalView, DischargeOphthalView } from "./AdmissionOphthalView";
import { DischargePrintButton } from "./DischargePrintPreview";
import type { DischargeHeader } from "./DischargeDocument";
import { drName } from "@/lib/doctor-name";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

/* ── Styling ───────────────────────────────────────────────────────────── */

// "!" on the border colours: globals.css gives every element a grey border colour that wins otherwise
const inputCls = "w-full rounded-lg border !border-transparent bg-[#F6FAFA] transition-colors enabled:hover:!border-[var(--color-border)] focus:bg-white px-2.5 py-1 text-[13px] text-[var(--color-ink-800)] placeholder:text-[var(--color-ink-300)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-300)] focus:!border-[var(--color-primary-400)] disabled:bg-transparent disabled:px-0 disabled:shadow-none disabled:resize-none disabled:appearance-none disabled:opacity-100 disabled:cursor-default disabled:[&::-webkit-calendar-picker-indicator]:hidden";
const tileCls = "px-3";
const tileLbl = "text-[10.5px] font-bold uppercase tracking-wider text-[var(--color-ink-400)]";
const linkBtn = "inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-primary-700)] hover:underline";
const thCls = "px-3 py-1.5 text-left text-[11px] font-semibold text-[var(--color-ink-500)]";

export interface DischargeContext {
  patient: { name: string; age: number; sex: string; id: string };
  fileNo: string | null; ward: string | null; floor: string | null;
  admittedOn: string; typeText: string; surgical: boolean;
  orders: { id: string; testName: string; laterality: string | null; resultRef: string | null; resultAt: string | null; createdAt: string; notes?: string | null; priority?: string | null; doctorNotes?: string | null }[];
  doctorNotes: { text: string; at: string }[];
  drugs: { name: string; dose: string; eye: string; frequency: string; route?: string; instructions?: string }[];
  signed: { by: string; at: string } | null;
  /** The draft built from the file, used to fill a section when it is added. */
  draft: DischargeData;
  canPrint: boolean;
  /** The patient file, for its Investigation Reports. */
  file: FileInfo;
  canNote: boolean;
  /** The last doctor's note before discharge: Condition at discharge, and where medicines, advice and follow-up come from. */
  lastNote: LastDoctorNote | null;
  /** The print's letterhead and patient band, for Print (preview). */
  header: DischargeHeader;
}

const rows = (s: string, min = 2) => Math.max(min, Math.min(12, s.split("\n").length + 1));
const fmtDay = (iso: string) => toDateDay(new Date(iso), "en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000);
const plusDays = (n: number) => { const d = istToday(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const plusMonths = (n: number) => { const d = istToday(); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

const FOLLOW_PICKS = ["Post-operative review", "IOP check", "Suture removal", "Refraction / glasses"];

/* ── Building blocks ───────────────────────────────────────────────────── */
// Compact cells: a small label above its field, two cells per line on wide
// screens (long ones span both). Keyword chips sit under a field while it is empty.

const cellCls = "min-w-0";
/** A value shown as plain text (not a box) when it can't be edited. */
const Plain = ({ v }: { v: string }) => <p className="whitespace-pre-line py-0.5 text-[13px] text-[var(--color-ink-800)]">{v.trim() ? v : "-"}</p>;
const cellLbl = "mb-1 block text-[11px] font-semibold text-[var(--color-ink-500)]";
const span2 = "lg:col-span-2";

/** A group of cells, with a quiet heading (and an optional action) above. */
const BLOCK_ICONS: Record<string, LucideIcon> = {
  "Complaints and diagnosis": Stethoscope,
  "Examination on admission": Eye,
  "Investigations": FlaskConical,
  "Procedure": Scissors,
  "Course in hospital": Activity,
  "Condition at discharge": HeartPulse,
  "Medicines on discharge": Pill,
  "Advice": ClipboardList,
  "Follow-up": CalendarClock,
  "Sign-off": ShieldCheck,
};

/** One section of the summary: a bordered box with a tinted title bar. `bare` drops the title bar. */
function Block({ title, action, children, bare }: { n?: number; title: string; action?: React.ReactNode; children: React.ReactNode; bare?: boolean }) {
  const Icon = BLOCK_ICONS[title] ?? FileText;
  if (bare) return <section className="grid grid-cols-1 gap-x-5 gap-y-3 lg:grid-cols-2">{children}</section>;
  return (
    <section className="flat-box overflow-hidden rounded-xl border border-[var(--color-border)] bg-white">
      <div className="flat-head flex items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)]/60 px-4 py-2">
        <h3 className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-wider text-[var(--color-ink-800)]">
          <span className="grid h-6 w-6 place-items-center rounded-lg bg-white text-[var(--color-primary-700)] ring-1 ring-[var(--color-border)]"><Icon size={13} /></span>
          {title}
        </h3>
        {action}
      </div>
      <div className="flat-body grid grid-cols-1 gap-x-5 gap-y-3 p-4 lg:grid-cols-2">{children}</div>
    </section>
  );
}

/** A labelled cell for any control. */
function Row({ label, children, wide, plain }: { label: string; children: React.ReactNode; wide?: boolean; /** Read-only: the label and the value share one line. */ plain?: boolean }) {
  if (plain) {
    return (
      <div className={`${cellCls} ${wide ? span2 : ""} flex items-baseline gap-2`}>
        <span className="min-w-[5.5rem] shrink-0 text-[12px] font-semibold text-[var(--color-ink-500)]">{label}</span>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    );
  }
  return (
    <div className={`${cellCls} ${wide ? span2 : ""} sm:flex sm:items-start sm:gap-3`}>
      <label className={`${cellLbl} sm:mb-0 sm:w-36 sm:shrink-0 sm:pt-1.5`}>{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** The history text holds past and family history together ("Family history: ..." on its own line); shown as two rows. */
const splitHistory = (h: string) => {
  const lines = h.split("\n").map((l) => l.trim()).filter(Boolean);
  const isFamily = (l: string) => /^family history\s*:/i.test(l);
  return {
    past: lines.filter((l) => !isFamily(l)).map((l) => l.replace(/^past history\s*:\s*/i, "")).join("\n"),
    family: lines.filter(isFamily).map((l) => l.replace(/^family history\s*:\s*/i, "")).join("\n"),
  };
};

/** Adds a pick as its own line (once). */
const addLine = (value: string, pick: string) =>
  value.split("\n").some((l) => l.trim() === pick) ? value : (value.trim() ? `${value.replace(/\s+$/, "")}\n${pick}` : pick);

function Area({ label, value, onChange, editable, placeholder, min = 2, opts, wide = true }: {
  label?: string; value: string; onChange: (v: string) => void; editable: boolean; placeholder?: string; min?: number;
  /** A type-ahead list, and keyword chips with "+ Custom" while the box is empty. */
  opts?: FieldOptions; wide?: boolean;
}) {
  if (!editable) { const t = <Plain v={value} />; return label ? <Row plain label={label} wide={wide}>{t}</Row> : <div className={`${cellCls} ${span2}`}>{t}</div>; }
  const area = (sp?: object) => (
    <textarea {...sp} value={value} disabled={!editable} onChange={(e) => onChange(e.target.value)} rows={rows(value, min)} placeholder={editable ? placeholder : "-"} className={`${inputCls} resize-y leading-relaxed`} />
  );
  const box = opts ? (
    <div className="min-w-0">
      <SuggestField storeKey={opts.storeKey} builtIns={opts.builtIns} value={value} onChange={onChange} disabled={!editable}>
        {(sp) => area(sp)}
      </SuggestField>
      {editable && !value.trim() && <div className="mt-1.5"><ChipRow storeKey={opts.storeKey} builtIns={opts.builtIns} prefix="+ " isOn={(x) => value.split("\n").some((l) => l.trim() === x)} onPick={(x) => onChange(addLine(value, x))} onRemove={(x) => onChange(removeLine(value, x))} limit={6} /></div>}
    </div>
  ) : area();
  return label ? <Row label={label} wide={wide}>{box}</Row> : <div className={`${cellCls} ${span2}`}>{box}</div>;
}

/** A field with type-ahead suggestions and quick-pick buttons under it; "+ Custom" adds your own. */
function PickField({ label, storeKey, options, value, onChange, editable, placeholder, wide, chips = true }: {
  label: string; storeKey: string; options: string[]; value: string; onChange: (v: string) => void; editable: boolean; placeholder?: string; wide?: boolean;
  /** Quick-pick buttons while the field is empty (the type-ahead list stays either way). */
  chips?: boolean;
}) {
  if (!editable) return <Row plain label={label} wide={wide}><Plain v={value} /></Row>;
  return (
    <Row label={label} wide={wide}>
      <SuggestField storeKey={storeKey} builtIns={options} value={value} onChange={onChange} apply={(_, pick) => pick} disabled={!editable} className="relative min-w-0">
        {(sp) => <input {...sp} value={value} disabled={!editable} onChange={(e) => onChange(e.target.value)} placeholder={editable ? placeholder : "-"} className={`${inputCls} w-full`} />}
      </SuggestField>
      {chips && !value.trim() && <Picks storeKey={storeKey} options={options} value={value} onPick={onChange} editable={editable} />}
    </Row>
  );
}

/** Quick-pick buttons that fill a field; "+ Custom" adds your own. */
function Picks({ storeKey, options, value, onPick, editable }: { storeKey: string; options: string[]; value: string; onPick: (v: string) => void; editable: boolean }) {
  if (!editable) return null;
  return <div className="mt-1.5"><ChipRow storeKey={storeKey} builtIns={options} isOn={(o) => value === o} onPick={onPick} onRemove={() => onPick("")} /></div>;
}

/** Discharge medicine columns that have a type-ahead list. */
const MED_OPTS: Partial<Record<string, FieldOptions>> = { dose: FO.medDose, frequency: FO.medFrequency, duration: FO.medDuration };

/** A multi-line text edited as a list: one row per line; Enter adds a row. */
function LineList({ value, onChange, editable, placeholder, numbered, addLabel }: {
  value: string; onChange: (v: string) => void; editable: boolean; placeholder: string; numbered?: boolean; addLabel: string;
}) {
  const items = value.split("\n").map((l) => l.replace(/^[•\-*]\s*/, ""));
  // Editing: an empty field shows one blank row to type in; read-only: no empty rows
  const list = editable ? items : items.filter((l) => l.trim());
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const save = (next: string[]) => onChange(next.join("\n"));
  const focus = (i: number) => setTimeout(() => refs.current[i]?.focus(), 0);
  const marker = (i: number) => (numbered
    ? <span className="w-5 shrink-0 text-right text-xs font-semibold text-[var(--color-ink-400)] tabular-nums">{i + 1}.</span>
    : <span className="w-5 shrink-0 flex justify-end"><span className="h-1.5 w-1.5 rounded-full bg-[var(--color-ink-300)]" /></span>);

  if (!editable) {
    return list.length === 0 ? <p className="text-sm text-[var(--color-ink-400)]">-</p> : (
      <ul className="space-y-1">{list.map((l, i) => <li key={i} className="flex items-baseline gap-2 text-sm text-[var(--color-ink-800)]">{marker(i)}<span>{l}</span></li>)}</ul>
    );
  }
  return (
    <div className="space-y-1.5">
      {list.map((l, i) => (
        <div key={i} className="flex items-center gap-2 group">
          {marker(i)}
          <input
            ref={(el) => { refs.current[i] = el; }}
            value={l}
            onChange={(e) => save(list.map((x, j) => (j === i ? e.target.value : x)))}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); save([...list.slice(0, i + 1), "", ...list.slice(i + 1)]); focus(i + 1); }
              if (e.key === "Backspace" && !l && list.length > 0) { e.preventDefault(); save(list.filter((_, j) => j !== i)); focus(Math.max(0, i - 1)); }
            }}
            placeholder={placeholder}
            className={inputCls}
          />
          <button type="button" onClick={() => save(list.filter((_, j) => j !== i))} className="p-1 rounded text-[var(--color-ink-300)] opacity-0 group-hover:opacity-100 hover:text-red-600 focus:opacity-100" aria-label="Remove line"><X size={14} /></button>
        </div>
      ))}
      <button type="button" onClick={() => { save([...list, ""]); focus(list.length); }} className={`${linkBtn} ml-7`}><Plus size={12} /> {addLabel}</button>
    </div>
  );
}

/** The course in hospital as a dated list: a date tag on the left, the entry beside it. */
const COURSE_RE = /^([A-Za-z]{3},? \d{1,2} [A-Za-z]{3} \d{4}):\s*(.*)$/;
function CourseList({ value, onChange, editable, opts }: { value: string; onChange: (v: string) => void; editable: boolean; opts: FieldOptions }) {
  const lines = value.split("\n");
  const items = (editable ? lines : lines.filter((l) => l.trim())).map((l) => { const m = l.match(COURSE_RE); return m ? { date: m[1], text: m[2] } : { date: "", text: l }; });
  const save = (next: { date: string; text: string }[]) => onChange(next.map((i) => (i.date ? `${i.date}: ${i.text}` : i.text)).join("\n"));
  const today = toDateDay(new Date(), "en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  if (!editable && items.length === 0) return <p className="text-sm text-[var(--color-ink-400)]">-</p>;
  return (
    <div className="space-y-1.5">
      {items.map((it, i) => (
        <div key={i} className="group grid grid-cols-1 items-start gap-1 sm:grid-cols-[8.75rem_minmax(0,1fr)_auto] sm:gap-2.5">
          {it.date ? <span className="mt-1.5 inline-flex w-fit items-center rounded-md bg-[var(--color-surface-sunken)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-ink-600)]">{it.date}</span> : <span className="hidden sm:block" />}
          {!editable ? <p className="py-0.5 text-[13px] text-[var(--color-ink-800)]">{it.text}</p> : <textarea value={it.text} disabled={!editable} rows={Math.max(1, Math.ceil(it.text.length / 95))}
            onChange={(e) => save(items.map((x, j) => (j === i ? { ...x, text: e.target.value.replace(/\n/g, " ") } : x)))}
            className={`${inputCls} resize-none leading-snug`} />}
          {editable && <button type="button" onClick={() => save(items.filter((_, j) => j !== i))} className="mt-1 rounded p-1 text-[var(--color-ink-300)] opacity-0 hover:text-red-600 focus:opacity-100 group-hover:opacity-100" aria-label="Remove entry"><X size={14} /></button>}
        </div>
      ))}
      {editable && (
        <>
          <button type="button" onClick={() => save([...items.filter((x) => x.date || x.text.trim()), { date: today, text: "" }])} className={linkBtn}><Plus size={12} /> Add entry</button>
          <div className="pt-0.5"><ChipRow storeKey={opts.storeKey} builtIns={opts.builtIns} prefix="+ " isOn={(x) => lines.some((l) => l.trim() === x)} onPick={(x) => onChange(addLine(value, x))} onRemove={(x) => onChange(removeLine(value, x))} limit={6} /></div>
        </>
      )}
    </div>
  );
}

/** How the operation went: Uneventful, or every detail recorded in OT under its own name. */
function OperationEvents({ text }: { text: string }) {
  const { eventful, facts, other } = parseEvents(text);
  if (!eventful) return <span className="mt-2.5 inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-800">Uneventful</span>;
  return (
    <div className="mt-3">
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11.5px] font-semibold text-amber-900"><AlertTriangle size={12} /> Eventful</span>
      <dl className="mt-2 grid grid-cols-1 gap-x-8 gap-y-1.5 text-[13px] sm:grid-cols-2">
        {facts.map((x, i) => (
          <div key={i} className="flex items-baseline gap-2">
            <dt className="shrink-0 text-[var(--color-ink-500)]">{x.label}</dt>
            <dd className="min-w-0 font-semibold text-[var(--color-ink-900)]">{x.value}</dd>
          </div>
        ))}
        {other.length > 0 && (
          <div className="flex items-baseline gap-2 sm:col-span-2">
            <dt className="shrink-0 text-[var(--color-ink-500)]">{facts.length ? "Also" : "Events"}</dt>
            <dd className="min-w-0 whitespace-pre-line font-semibold text-[var(--color-ink-900)]">{other.join("\n")}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/** The plan's advice, one point to a line. */
function PlanLines({ value, empty }: { value: string; empty: string }) {
  const list = value.split("\n").map((l) => l.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean);
  if (list.length === 0) return <p className="text-sm text-[var(--color-ink-400)]">{empty}</p>;
  return <ul className="list-disc space-y-1 pl-4 text-[13px] leading-snug text-[var(--color-ink-900)] marker:text-[var(--color-ink-300)]">{list.map((l, i) => <li key={i}>{l}</li>)}</ul>;
}

/** The plan's medicines, read only: the name, then how to take it on the line below. */
function PlanMeds({ meds, fromNote, dischargeDate }: { meds: DischargeMed[]; fromNote: boolean; dischargeDate: string }) {
  if (meds.length === 0) return <p className="text-sm text-[var(--color-ink-400)]">{fromNote ? "No medicines in the latest doctor's note." : "No medicines prescribed."}</p>;
  return (
    <ol className="space-y-2 text-[13px]">
      {meds.map((m, i) => {
        const until = durationEnd(m.duration, dischargeDate);
        const how = [m.dose, m.frequency, m.route, m.duration && `${m.duration}${until ? ` (${until})` : ""}`].filter(Boolean).join(" · ");
        const extra = (m.instructions ?? "").split("\n").map((l) => l.replace(/^[•\-*]\s*/, "").replace(/\s•\s/g, " ").trim()).filter(Boolean).join("; ");
        return (
          <li key={i} className="flex gap-2.5">
            <span className="w-5 shrink-0 text-right tabular-nums text-[var(--color-ink-400)]">{i + 1}.</span>
            <div className="min-w-0">
              <p className="font-semibold text-[var(--color-ink-900)]">{m.eye && <span className="mr-1.5 text-[var(--color-primary-700)]">{m.eye}</span>}{m.name}</p>
              {how && <p className="text-[var(--color-ink-600)]">{how}</p>}
              {extra && <p className="italic text-[var(--color-ink-500)]">{extra}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ── Editor ────────────────────────────────────────────────────────────── */


/** The discharge date and time, as recorded (not editable). */
const stamp = (v: string) => {
  const d = new Date(v.length === 10 ? `${v}T00:00:00+05:30` : v);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
};

export function DischargeEditor({ value: s, onChange, editable, ctx, onClear }: {
  /** Set when there are edits to clear: starts the summary fresh, after asking. Returns an error, if any. */
  onClear?: () => Promise<string | undefined>;
  value: DischargeData; onChange: (v: DischargeData) => void; editable: boolean; ctx: DischargeContext;
}) {
  const set = <K extends keyof DischargeData>(k: K, v: DischargeData[K]) => onChange({ ...s, [k]: v });
  const setMed = (i: number, f: keyof DischargeMed, v: string) => set("meds", s.meds.map((m, j) => (j === i ? { ...m, [f]: v } : m)));
  const showProcedure = ctx.surgical || !!s.procedure.name;
  const layout = layoutOf(s);
  const setLayout = (l: DischargeLayout) => onChange({ ...s, layout: l });
  const [stepRaw, setStep] = useState(0);
  const [askClear, setAskClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState("");
  const clear = async () => {
    setAskClear(false); setClearing(true); setClearError("");
    const err = await onClear?.();
    setClearing(false); setClearError(err ?? "");
  };
  const step = Math.max(0, Math.min(stepRaw, layout.tabs.length - 1));
  const curTab = layout.tabs[step];

  // The last doctor's note: the condition at discharge, and what it gives medicines, advice and follow-up
  const atDischarge = ophthalOfNote(ctx.lastNote);
  // Medicines, advice and follow-up are that note's plan, read only; without a signed note they are typed here
  const plan = ctx.signed ? s : withLastNote(s, ctx.lastNote);
  const ownPlan = editable && !ctx.lastNote;

  const sections: Record<string, React.ReactNode> = {
    discharge: (
<Block title="Discharge" bare>
              {/* Type of discharge on the first line, then the date and the consultant */}
              <div className={`${span2} ${tileCls} flex flex-wrap items-center gap-x-3 gap-y-1`}>
                <p className={tileLbl}>Type of discharge</p>
                <div className="inline-flex flex-wrap gap-0.5 rounded-lg border border-[var(--color-border)] bg-white p-0.5">
                  {DISCHARGE_TYPES.map((t) => (
                    <button key={t.value} type="button" disabled={!editable} onClick={() => set("dischargeType", t.value)}
                      className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-default ${s.dischargeType === t.value ? "bg-[var(--color-primary-600)] text-white" : "text-[var(--color-ink-600)] enabled:hover:bg-[var(--color-surface-sunken)]"}`}>
                      {t.label}
                    </button>
                  ))}
                </div>
                {s.dischargeType === "REFERRED" && <div className="mt-2 w-full"><PickField storeKey={FO.dcReferredTo.storeKey} options={[...FO.dcReferredTo.builtIns]} label="Referred to" value={s.referredTo} onChange={(v) => set("referredTo", v)} editable={editable} placeholder="Hospital / doctor" wide /></div>}
              </div>
              <div className={`${tileCls} flex flex-wrap items-baseline gap-x-3 gap-y-0.5`}>
                <p className={tileLbl}>Date and time of discharge</p>
                <p className="text-[13px] font-semibold text-[var(--color-ink-800)]">{stamp(s.dischargeDate)}</p>
              </div>
              <div className={`${tileCls} flex flex-wrap items-baseline gap-x-3 gap-y-0.5`}>
                <p className={tileLbl}>Consultant</p>
                <p className="text-[13px] font-semibold text-[var(--color-ink-800)]">{drName(s.consultant) || "-"}</p>
              </div>
            </Block>
    ),
    diagnosis: (
<Block title="Complaints and diagnosis" bare>
              {/* Read from the file, in the same boxes as the date and the consultant; only what has a value */}
              {(() => {
                const { past, family } = splitHistory(s.history);
                // Several entries are numbered, one below the other
                const lines = (v: string) => {
                  const items = v.split("\n").map((l) => l.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean);
                  return items.length > 1 ? items.map((x, i) => `${i + 1}. ${x}`).join("\n") : items[0] ?? "";
                };
                const facts = [
                  { label: "Presenting complaints", v: lines(s.complaints) },
                  { label: "Diagnosis", v: lines(s.diagnosis) },
                  { label: "Allergies", v: s.allergies.trim() },
                  { label: "Past history", v: past.trim() },
                  { label: "Family history", v: family.trim() },
                ].filter((x) => x.v && x.v !== "-");
                if (facts.length === 0) return <p className={`${span2} text-sm text-[var(--color-ink-400)]`}>No complaints or diagnosis recorded in the file.</p>;
                return facts.map((x) => (
                  <div key={x.label} className={`${tileCls} flex items-baseline gap-x-3`}>
                    <p className={`${tileLbl} shrink-0`}>{x.label}</p>
                    <p className="min-w-0 whitespace-pre-line text-[13px] font-semibold text-[var(--color-ink-800)]">{x.v}</p>
                  </div>
                ));
              })()}
            </Block>
    ),
    exam: (
<Block title="Examination on admission">
              <div className={span2}>
                {ctx.header.admissionOphthal ? <AdmissionOphthalView exam={ctx.header.admissionOphthal} /> : <p className="text-sm text-[var(--color-ink-400)]">No eye examination was recorded at the time of admission.</p>}
              </div>
            </Block>
    ),
    investigations: (
<Block title="Investigations">
              {/* The patient file's own Investigation Reports, read only (the doctor's notes stay open) */}
              <div className={span2}>
                <InvestigationsForm f={ctx.file} ordering={false} readOnly canReport={false} canNote={ctx.canNote} preview />
              </div>
              {/* Only in summaries that already have it: the findings are now the doctor's notes on each report */}
              {s.investigations.trim() && <Area label="Key findings" value={s.investigations} onChange={(v) => set("investigations", v)} editable={editable} min={1} />}
            </Block>
    ),
    procedure: (
<Block title="Procedure">
                {/* One line: eye, surgery (+ implant), anaesthesia, surgeon, date */}
                <div className={`${span2}`}>
                  <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-[var(--color-ink-800)]">
                    <SurgeryChip eye={s.procedure.eye} surgery={s.procedure.name} implant={s.procedure.implant} anaesthesia={s.procedure.anaesthesia} />
                    {s.procedure.surgeon && <><span aria-hidden className="text-[var(--color-ink-300)]">·</span><span className="font-semibold">{drName(s.procedure.surgeon)}</span></>}
                    {s.procedure.date && <><span aria-hidden className="text-[var(--color-ink-300)]">·</span><span className="font-semibold">{fmtDay(`${s.procedure.date}T00:00:00+05:30`)}</span></>}
                  </p>
                  {s.procedure.events.trim() && <OperationEvents text={s.procedure.events} />}
                </div>
              </Block>
    ),
    course: (
<Block title="Course in hospital"
              action={editable && ctx.doctorNotes.length > 0 && (
                <button type="button" onClick={() => set("course", courseFromFile({ admittedOn: ctx.admittedOn, doctor: s.consultant, typeText: ctx.typeText, procedure: s.procedure, orders: ctx.orders, doctorNotes: ctx.doctorNotes }))} className={linkBtn}><RefreshCw size={12} /> Fill from doctor&apos;s notes</button>
              )}>
              <div className={span2}>
                <CourseTimeline value={s.course} onChange={(v) => set("course", v)} editable={editable} admittedOn={ctx.admittedOn}
                  chips={!s.course.trim() && <ChipRow storeKey={FO.dcCourse.storeKey} builtIns={FO.dcCourse.builtIns} prefix="+ " isOn={(x) => s.course.split("\n").some((l) => l.trim() === x)} onPick={(x) => set("course", addLine(s.course, x))} onRemove={(x) => set("course", removeLine(s.course, x))} limit={6} />} />
              </div>
            </Block>
    ),
    condition: (
<Block title="Condition at discharge">
              <div className={span2}>
                {atDischarge ? <DischargeOphthalView exam={atDischarge} /> : <p className="text-sm text-[var(--color-ink-400)]">No signed doctor&apos;s note yet.</p>}
              </div>
            </Block>
    ),
    meds: (
<Block title="Medicines on discharge"
              action={ownPlan && ctx.drugs.some((d) => d.name?.trim()) && (
                <button type="button" onClick={() => set("meds", medsFromDrugs(ctx.drugs))} className={linkBtn}><RefreshCw size={12} /> Import from treatment chart</button>
              )}>
              {!ownPlan ? <div className={span2}><PlanMeds meds={plan.meds} fromNote={!!ctx.lastNote} dischargeDate={plan.dischargeDate} /></div> : (
              <div className={`${span2} overflow-x-auto`}>
                <table className="w-full min-w-[600px] text-sm">
                  {s.meds.length > 0 && <thead>
                    <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)]/60">
                      <th className={`${thCls} w-8`}>#</th>
                      {["Eye", "Route", "Medicine", "Dose", "How often", "For"].map((h) => <th key={h} className={thCls}>{h}</th>)}
                      {editable && <th className="w-9" />}
                    </tr>
                  </thead>}
                  <tbody>
                    {s.meds.length === 0 && <tr><td colSpan={8} className="px-3 py-3 text-sm text-[var(--color-ink-400)]">No medicines added.</td></tr>}
                    {s.meds.map((m, i) => (
                      <Fragment key={i}>
                      <tr className={m.instructions || editable ? "" : "border-b border-[var(--color-border)] last:border-0"}>
                        <td className="px-3 py-1 text-xs tabular-nums text-[var(--color-ink-400)]">{i + 1}</td>
                        {(["eye", "route", "name", "dose", "frequency", "duration"] as const).map((f) => (
                          <td key={f} className={`px-1.5 py-1 ${f === "name" ? "w-[30%]" : f === "eye" ? "w-16" : f === "route" ? "w-28" : ""}`}>
                            {f === "route" ? (
                              <select value={m.route ?? ""} disabled={!editable} onChange={(e) => setMed(i, "route", e.target.value)} className={inputCls}>
                                <option value="">-</option>
                                {[...new Set([...(m.route ? [m.route] : []), ...ROUTE_OPTIONS])].map((r) => <option key={r}>{r}</option>)}
                              </select>
                            ) : MED_OPTS[f] ? (
                              <SuggestField storeKey={MED_OPTS[f]!.storeKey} builtIns={MED_OPTS[f]!.builtIns} value={m[f]} onChange={(x) => setMed(i, f, x)} apply={(_, pk) => pk} disabled={!editable}>
                                {(sp) => <input {...sp} value={m[f]} disabled={!editable} onChange={(e) => setMed(i, f, e.target.value)} placeholder={editable && f === "duration" ? "e.g. 2 weeks" : ""} className={inputCls} />}
                              </SuggestField>
                            ) : (
                              <input value={m[f]} disabled={!editable} onChange={(e) => setMed(i, f, e.target.value)} placeholder={editable && f === "duration" ? "e.g. 2 weeks" : ""}
                                className={`${inputCls} ${f === "name" ? "font-semibold" : ""}`} />
                            )}
                            {f === "duration" && durationEnd(m.duration, s.dischargeDate) && (
                              <p className="mt-0.5 px-1 text-[10.5px] font-medium text-[var(--color-ink-500)]">{durationEnd(m.duration, s.dischargeDate)}</p>
                            )}
                          </td>
                        ))}
                        {editable && (
                          <td className="px-1"><button type="button" onClick={() => set("meds", s.meds.filter((_, j) => j !== i))} className="rounded-lg p-1.5 text-[var(--color-ink-300)] hover:bg-red-50 hover:text-red-600" aria-label="Remove medicine"><Trash2 size={14} /></button></td>
                        )}
                      </tr>
                      {(m.instructions || editable) && (
                        <tr className="border-b border-[var(--color-border)] last:border-0">
                          <td />
                          <td colSpan={editable ? 6 : 5} className="px-1.5 pb-2">
                            <input value={m.instructions ?? ""} disabled={!editable} onChange={(e) => setMed(i, "instructions", e.target.value)}
                              placeholder="Instructions / tapering, e.g. Tapering: 1 drop · QID × 7 days → TID × 7 days" className={`${inputCls} italic`} />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
                {editable && (
                  <div className="pt-3">
                    {/* The same "Add medication" row as the EMR plan, with the tapering dose levels */}
                    <MedicationEntry addLabel="Add medicine" defaultEye={["RE", "LE", "OU"].includes(s.procedure.eye) ? s.procedure.eye : "OU"}
                      onAdd={(m) => set("meds", [...s.meds, { name: m.name, dose: m.dose, eye: m.eye, frequency: m.frequency, duration: m.duration, route: m.route, instructions: m.instructions }])} />
                  </div>
                )}
              </div>
              )}
            </Block>
    ),
    advice: (
<Block title="Advice">
              <Row label="Care, activity & diet">
                {ownPlan ? <LineList value={s.advice} onChange={(v) => set("advice", v)} editable placeholder="Advice point" addLabel="Add advice" />
                  : <PlanLines value={plan.advice} empty={ctx.lastNote ? "No advice in the latest doctor's note." : "-"} />}
              </Row>
              <Row label="Come back immediately if">
                <LineList value={s.warning.split("\n").filter((l) => !/^return to the hospital/i.test(l.trim())).join("\n")} onChange={(v) => set("warning", v)} editable={editable} placeholder="Warning sign" addLabel="Add warning sign" />
              </Row>
            </Block>
    ),
    followup: (
<Block title="Follow-up">
              {!ownPlan ? (
                <div className={`${span2} flex flex-wrap items-baseline gap-x-8 gap-y-1.5 text-[13px]`}>
                  {!plan.followUpDate && !plan.followUpNote && <p className="text-sm text-[var(--color-ink-400)]">{ctx.lastNote ? "No follow-up in the latest doctor's note." : "-"}</p>}
                  {plan.followUpDate && <p><span className="text-[var(--color-ink-500)]">Review on</span> <b className="ml-1 font-semibold text-[var(--color-ink-900)]">{fmtDay(plan.followUpDate)}</b></p>}
                  {plan.followUpNote && <p><span className="text-[var(--color-ink-500)]">In view of</span> <b className="ml-1 font-semibold text-[var(--color-ink-900)]">{plan.followUpNote}</b></p>}
                </div>
              ) : (<>
              <Row label="Review on">
                <div className="flex flex-wrap items-center gap-2">
                  <input type="date" value={s.followUpDate} disabled={!editable} onChange={(e) => set("followUpDate", e.target.value)} className={`${inputCls} !w-36 flex-none`} />
                  <WeekdayHint value={s.followUpDate} />
                </div>
                {editable && (
                  <div className="mt-1.5 flex gap-1.5">
                    {([["+1 wk", plusDays(7)], ["+2 wk", plusDays(14)], ["+1 mo", plusMonths(1)]] as const).map(([l, d]) => (
                      <button key={l} type="button" onClick={() => set("followUpDate", d)} className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${s.followUpDate === d ? "border-[var(--color-primary-600)] bg-[var(--color-primary-600)] text-white" : "border-[var(--color-border)] text-[var(--color-ink-600)] hover:bg-[var(--color-primary-50)]"}`}>{l}</button>
                    ))}
                  </div>
                )}
              </Row>
              <PickField label="In view of" storeKey="dc_follow" options={FOLLOW_PICKS} value={s.followUpNote} onChange={(v) => set("followUpNote", v)} editable={editable} placeholder="Reason for review" />
              </>)}
            </Block>
    ),
    // The OTP step below the summary signs it; this line shows once it is signed
    signoff: ctx.signed ? (
      <p className="flex items-center gap-2 px-3 text-sm text-emerald-800">
        <ShieldCheck size={16} /> Signed electronically by {drName(ctx.signed.by)} · {new Date(ctx.signed.at).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })} · verified by OTP
      </p>
    ) : null,
  };

  return (
    <div className="ot-flat" style={{ boxShadow: "none" }}>
      {/* Tabs: one short page at a time */}
      <div className="flex items-end gap-1 overflow-x-auto overflow-y-hidden border-b border-[var(--color-border)] px-3 pt-2">
        {layout.tabs.map((t, i) => (
          <div key={t.id} className={`flex shrink-0 items-center border-b-2 transition-colors ${step === i ? "!border-[var(--color-primary-600)]" : "!border-transparent"}`}>
            <button type="button" onClick={() => setStep(i)}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold ${step === i ? "text-[var(--color-primary-700)]" : "text-[var(--color-ink-400)] hover:text-[var(--color-ink-700)]"}`}>
              <span className={`grid h-4 w-4 place-items-center rounded-full text-[9px] font-bold ${step === i ? "bg-[var(--color-primary-600)] text-white" : "bg-[var(--color-surface-sunken)] text-[var(--color-ink-500)]"}`}>{i + 1}</span>
              {t.name}
            </button>
          </div>
        ))}
        {/* Print: a preview of the A4 summary as it stands now, with the option to print it */}
        <div className="mb-1 ml-auto flex shrink-0 items-center gap-3 pl-2">
          {clearError && <span className="text-xs text-red-600">{clearError}</span>}
          {onClear && <button type="button" disabled={clearing} onClick={() => setAskClear(true)} className="text-xs font-semibold text-[var(--color-ink-500)] hover:text-red-600 disabled:opacity-60">{clearing ? "Clearing..." : "Clear"}</button>}
          {ctx.canPrint && <DischargePrintButton s={ctx.signed ? s : { ...s, invList: invListFromOrders(ctx.orders) }} h={ctx.header}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-white px-3 py-1 text-xs font-semibold text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)]" />}
        </div>
      </div>

      {askClear && (
        <ConfirmDialog
          title="Do you want to start fresh?"
          message="Everything you typed in this discharge summary, with the additional notes, is removed, and it is filled again from the patient file. This can't be undone."
          confirmLabel="Start fresh"
          onConfirm={() => void clear()}
          onCancel={() => setAskClear(false)}
        />
      )}

      <div className="space-y-4 py-4">
        {(curTab?.sections ?? []).map((id) => {
          const custom = layout.custom.find((c) => "c:" + c.id === id);
          if (id === "procedure" && !showProcedure) return null;
          const node = custom
            ? (
              <Block title={custom.title}>
                <div className={span2}>
                  <Area value={custom.text} onChange={(v) => setLayout({ ...layout, custom: layout.custom.map((c) => (c.id === custom.id ? { ...c, text: v } : c)) })} editable={editable} min={2} placeholder="Write here" />
                </div>
              </Block>
            )
            : sections[id];
          if (!node) return null;
          return <Fragment key={id}>{node}</Fragment>;
        })}

        {(curTab?.sections.length ?? 0) === 0 && <p className="px-4 py-6 text-center text-sm text-[var(--color-ink-400)]">This tab is empty.</p>}
      </div>
    </div>
  );
}
