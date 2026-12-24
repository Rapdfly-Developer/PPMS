"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { LinkPatientButton } from "@/components/ui/LinkPatientButton";
import { RelatedPatients } from "@/components/ui/RelatedPatients";
import type { RelatedPatient } from "@/lib/relations";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import {
  BedDouble, Check, CheckCircle2, Circle, Lock, Camera, Plus, X, AlertTriangle, Eye, FileText,
  Scissors, LogOut, Loader2, Pencil, History, Stethoscope, ShieldCheck, ChevronRight, Printer, Hash, Phone, Upload, ExternalLink,
} from "lucide-react";
import { ComplaintChips } from "@/components/ui/ComplaintChips";
import { PatientPhoto } from "../../emr/[udid]/PatientPhoto";
import { NoteEditor, type ChartDrug } from "./EmrCopyTabs";
import { ActivityPanel, IPD_ACTIVITY_KINDS } from "@/components/ui/ActivityTimeline";
import { NoteSummary } from "./NoteSummary";
import { LibraryPrompt } from "./LibraryPrompt";
import { useDischargeDraft } from "./useDischargeDraft";
import { LeaveGuard, useLeaveTo, useSaveEdits, useUnsaved } from "./LeaveGuard";
import { isEmrCopy, type EmrCopy } from "@/lib/ipd-emr-copy";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EyePrompt } from "@/components/ui/EyePrompt";
import { setAdmissionEye } from "../../surgery-eye-actions";
import { fileHref } from "@/lib/file-href";
import { printInPlace } from "@/lib/print-in-place";
import {
  ADMISSION_TYPE_LABEL, ALWAYS_TABS, FREEZABLE_KEYS, IPD_FORMS, admissionTypeText, attachOpen, backFromAbort, ipdStatusLabel, canDischargeNow, canGoToOt, formEditable,
  tabChoices, tabsFor, tabColour, isCustomKey, isDischargeData, logsOpen, normalizeDischarge, reopenDischarge, type AdmissionOphthal, type DischargeData, type IpdStatus, type LogEntry, WARD_TYPE_LABEL, wardTypeText } from "@/lib/ipd";
import {
  IMPLANT_VERIFY, isV2, type ChecklistData, type ConsentsData, type EducationData, type FormContext, type ImplantData, type NurseData,
  type OtNotesData, type PostOpData, type TreatmentData,
} from "@/lib/ipd-forms";
import { SaveIndicator, useAutoSave } from "@/lib/useAutoSave";
import { ChipRow, SuggestField, removeCsv } from "./customOptions";
import { FIELD_OPTIONS } from "@/lib/ipd-field-options";
import {
  ChecklistForm, ConsentsForm, DoctorNoteText, EducationForm, ImplantForm, InvestigationsForm, NurseForm,
  OtNotesForm, PostOpForm, TreatmentForm, type EducationPart, type FileInfo, type FormProps, type NewLog,
} from "./IpdForms";
import {
  addCustomForm, getNoteSeed, addFileTabs, addFormAttachment, addFormLog, removeDoseLog,changeAdmissionType, confirmDischarge, createIpdFile,
  freezeForm, unfreezeForm, noteDrugStopped, removeFileTab, requestDischargeOtp, sendToLibrary, setIpdTabColour, saveForm, shiftToOt, updateAdmissionDetails,
} from "../actions";
import { FileTabsDialog, summaryTitle } from "./FileTabsDialog";
export { summaryTitle };
import { CounsellingOverview } from "../../counselling/[visitId]/CounsellingPrintOverview";
import { CounsellingDetail, type CounsellingDetailData } from "../../counselling/[visitId]/CounsellingDetail";
import type { CounsellingImplant } from "@/lib/counselling-sheets";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { ALL_IMPLANTS, ANAESTHESIA_OPTIONS, SURGERY_OPTIONS, type PaymentDoc } from "@/lib/counselling";
import { useVisitSummaryState, VisitSummaryTabBody } from "../../patients/[udid]/VisitSummaryTabs";
import { DischargeEditor, type DischargeContext } from "./DischargeEditor";
import type { LatestVisit } from "./EmrSummaryView";
import type { LastDoctorNote } from "@/lib/ipd";
import { FormPreview } from "./FormPreview";
import { ChromeTabBar, applyOrder, useSavedList, type ChromeTab } from "@/components/ui/ChromeTabBar";
import { DischargeDocument, type DischargeHeader } from "./DischargeDocument";
import { OtNotesView } from "./OtNotesView";
import { isAbortedNotesKey, type OtNotesCopy } from "@/lib/ot";
import { unsignedConsents, unsignedText } from "@/lib/consent-lock-state";
import { sendToOtAgain, unverifyOtForm, verifyOtForm } from "../../ot/actions";

/* ── Types ─────────────────────────────────────────────────────────────── */

interface Attachment { ref: string; name: string; at: string; by: string }
// Form JSON: the shape depends on the form (see the data shapes in lib/ipd)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FormJson = Record<string, any>;
export interface FormRow {
  key: string; title: string; data: FormJson; attachments: Attachment[];
  frozen: boolean; frozenAt: string | null; frozenBy: string | null;
}

export interface FileData {
  id: string;
  visitId: string;
  /** The admitting visit can still be edited in the EMR (not closed, or finalized today). */
  visitOpen: boolean;
  udid: string;
  returnTo: string;
  patient: { name: string; age: number; sex: string; id: string; mobile?: string | null; photoUrl: string | null; related?: RelatedPatient[]; /** Set when the user may link patients to this one: the patient record. */ linkId?: string | null };
  doctor: string;
  hospital: string;
  letterhead: { hospital: string; address: string | null; contact: string | null; logoUrl: string | null; doctor: string; qualifications: string | null; regNo: string | null };
  complaint: string | null;
  diagnoses: { description: string; laterality: string | null }[];
  type: string;
  typeOther: string | null;
  reason: string | null;
  surgery: string | null;
  laterality: string | null;
  implant: string | null;
  anaesthesia: string | null;
  surgeryDate: string | null;
  /** The operation has begun: the surgery, eye, implant and anaesthesia can't change any more. */
  surgeryLocked: boolean;
  /** The Print buttons of the forms: the module's own print permission (IPD, or OT when opened there). */
  canPrint: boolean;
  /** May order investigations, attach their reports, and open the EMR. */
  canOrder: boolean;
  canReport: boolean;
  /** May write the doctor's notes on uploaded reports. */
  canNote: boolean;
  canEmr: boolean;
  /** The last operation was aborted (the patient is back in the ward without it). */
  aborted: boolean;
  admittedOn: string;
  expectedDischarge: string | null;
  ward: string | null;
  wardType: string | null;
  floor: string | null;
  fileNo: string | null;
  status: string;
  /** Tabs chosen for the file (with the two it always has); empty until the file is created. */
  fileTabs: string[];
  /** Colours given to tabs (form key to colour id), shared by everyone in the hospital. */
  tabColours: Record<string, string>;
  fileCreated: boolean;
  /** Date of the admitting visit (the long summary's day). */
  visitDate: string;
  /** The Counselling module's sheet, for the Counselling Sheet tab. */
  counsellingSheet: CounsellingSheet | null;
  /** The admitting counselling visit (its sheet is edited in the Counselling Sheet tab). */
  counsellingVisitId: string | null;
  /** The Counselling module's sheet itself, editable here; set by the page. */
  counsellingDetail?: { data: CounsellingDetailData; canEdit: boolean } | null;
  shiftedToOtAt: string | null;
  returnedFromOtAt: string | null;
  dischargedAt: string | null;
  /** Discharged but still in IPD: when the patient goes to the Patient Library. */
  libraryDue: string | null;
  /** The patient's latest EMR visit (up to the discharge): the discharge summary's EMR summary. */
  latestVisit: LatestVisit | null;
  /** The Ophthal tab at the time of admission: the discharge summary's examination. */
  admissionOphthal: AdmissionOphthal | null;
  dischargedBy: string | null;
  dischargeNotes: string | null;
  payment: { type: string | null; mode: string | null; scheme: string | null; policy: string | null; eligibleBy: string | null; eligibleAt: string | null } | null;
  forms: FormRow[];
  defaults: Record<string, unknown>;
  orders: FileInfo["orders"];
  /** The patient's latest EMR drug allergy (Counselling edits included). */
  drugAllergy: { text: string; nkda: boolean };
  doctorNotes: { id: string; text: string; by: string; at: string; editedAt?: string | null; data?: unknown }[];
  activity: { at: string; by: string; text: string; detail: string; kind: "admission" | "form" | "update" | "ot" | "discharge" | "note" | "dose"; form?: string }[];
  me: string;
  templates: FileInfo["templates"];
  ctx: FormContext;
  emrMeds: FileInfo["emrMeds"];
  /** Post-op medicines from the Patient Education sheet (shown in the notes copy of the EMR). */
  postOpMeds: string[];
  /** When the operation ended (not aborted): doctor's notes from then on are post-op notes. */
  operationEndedAt: string | null;
}

export interface CounsellingSheet {
  surgery: string; laterality: string | null; anaesthesia: string | null; surgeryNotes: string | null;
  implant: string; dateOfSurgery: string; operatedOn: string | null; implantInfo: CounsellingImplant;
  payment: string; payerLabel: string; payer: string; idLabel: string; payerId: string; docs: PaymentDoc[];
  estimate: string; advance: string;
  fit: boolean; fitBy: string | null; fitAt: string | null;
}


export interface Can { edit: boolean; admit: boolean; shiftOt: boolean; discharge: boolean; doctorNotes: boolean; profile: boolean; ot?: boolean }

const SEX_SHORT: Record<string, string> = { MALE: "M", FEMALE: "F", OTHER: "O" };
const fmtDay = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE") : "-");
const fmtTime = (iso: string) => format(new Date(iso), "d MMM yyyy, EEE, h:mm a");
const istInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) : "");

const inputCls = "w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-sunken)] px-2.5 py-1.5 text-sm text-[var(--color-ink-800)] placeholder:text-[var(--color-ink-300)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent disabled:opacity-75 disabled:cursor-not-allowed";
const labelCls = "text-[10.5px] font-bold tracking-wider text-[var(--color-ink-500)] uppercase block mb-1";
const btnPrimary = "inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-[var(--color-primary-600)] text-white hover:bg-[var(--color-primary-700)] disabled:opacity-60 transition-colors";
const btnGhost = "inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium px-3 py-1.5 rounded-lg border border-[var(--color-border)] text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)] disabled:opacity-60 transition-colors";

/* ── Small pieces ──────────────────────────────────────────────────────── */

export function Modal({ title, children, onClose, wide }: { title: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div className={`relative w-full ${wide ? "max-w-3xl" : "max-w-md"} max-h-[90vh] overflow-y-auto rounded-xl p-5 shadow-2xl bg-white`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <p className="text-base font-bold text-[var(--color-ink-900)]">{title}</p>
          <button onClick={onClose} className="p-1 rounded-lg text-[var(--color-ink-400)] hover:bg-[var(--color-surface-sunken)]" aria-label="Close"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ErrorLine({ text }: { text: string }) {
  if (!text) return null;
  return <p className="text-sm text-red-600 flex items-center gap-1.5"><AlertTriangle size={14} className="shrink-0" /> {text}</p>;
}

/* ── Form bodies ───────────────────────────────────────────────────────── */

export function LongSummary({ visitId, complaint, diagnoses }: { visitId: string; complaint: string | null; diagnoses: FileData["diagnoses"] }) {
  const s = useVisitSummaryState(visitId, { autoGenerateAI: false });
  return (
    <VisitSummaryTabBody
      tab="long" loading={!s.emrData} shortData={s.shortData} emrData={s.emrData}
      aiText={null} aiSource="local" aiNotice={null} aiError={null}
      complaint={complaint} diagnoses={diagnoses} emptyNote="Nothing recorded in the admitting visit."
    />
  );
}

function TextForm({ value, editable, onChange, rows = 18, mono }: { value: string; editable: boolean; onChange: (v: string) => void; rows?: number; mono?: boolean }) {
  return (
    <textarea value={value} disabled={!editable} onChange={(e) => onChange(e.target.value)} rows={rows}
      className={`${inputCls} ${mono ? "font-mono text-[15px] leading-relaxed" : ""} disabled:opacity-100 disabled:text-[var(--color-ink-800)]`} />
  );
}

/* ── Form shell: patient band + form + photos, auto-saved, freeze ──────── */

const STRUCTURED = new Set(["implant", "consents", "checklist", "education", "treatment", "nurse", "otNotes", "postOpNotes"]);

export function FormPanel({ d, keyName, title, display, row, freezeRow, can, onRefresh, part, inOt = false, ot, headTop }: {
  d: FileData; keyName: string; title: string; display?: boolean; row: FormRow | undefined; can: Can; onRefresh: () => void;
  /** The row that holds the freeze state when it is not the form's own (Diet Chart). */
  freezeRow?: FormRow;
  /** Education form: which of its two tabs (Patient Education or Diet Chart) is shown. */
  part?: EducationPart;
  /** Opened from the OT screen: the form follows the OT rules for editing. */
  inOt?: boolean;
  /** In OT, for every form that is not view only: its freeze there, and whether it was changed since it was unfrozen. */
  ot?: { frozen: { by: string; at: string } | null; canToggle: boolean; /** The file is being opened: forms left open are being frozen. */ settling: boolean; /** The Draft OT Notes: edited here, but frozen only as the OT notes after the operation. */ draft: boolean; edited: boolean; setEdited: (edited: boolean) => void; /** Opened for editing now; otherwise the form shows as a preview. */ editing: boolean; setEditing: (editing: boolean) => void };
  /** Set: the heading line stays pinned at this offset while the form scrolls. */
  headTop?: number;
}) {
  const defaults = (d.defaults[keyName] ?? { text: "" }) as FormJson;
  const initial: FormJson = (() => {
    if (!row || !Object.keys(row.data ?? {}).length) return defaults;
    if (keyName === "discharge") return isDischargeData(row.data) ? normalizeDischarge(row.data, d.orders) : defaults;
    if (STRUCTURED.has(keyName)) return isV2(row.data) ? { ...defaults, ...row.data } : { ...defaults, log: row.data.log ?? [] };
    return row.data;
  })();
  const [value, setValue] = useState<FormJson>(initial);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [confirmFreeze, setConfirmFreeze] = useState(false);
  // Investigation Reports in OT: tests ticked in the order form but not ordered yet, found when Freeze is clicked
  const [unordered, setUnordered] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const tickedNotOrdered = () => Number(/(\d+) tests? selected/.exec(bodyRef.current?.textContent ?? "")?.[1] ?? 0);
  const [editSummary, setEditSummary] = useState(false);
  const [emrPrompt, setEmrPrompt] = useState(false);
  // Draft OT Notes in the ward: the Overview button shows them as in OT, and back
  const [overview, setOverview] = useState(false);
  const canOverview = keyName === "otNotes" && !ot;
  // The tab's colour shows beside the form's heading
  const headDot = tabColour(d.tabColours?.[part === "diet" ? "diet" : keyName])?.dot;
  const [ordering, setOrdering] = useState(false);
  const leaveTo = useLeaveTo();
  const saveEdits = useSaveEdits();
  const emrHref = (edit: boolean) => {
    const back = encodeURIComponent(`/${inOt ? "ot" : "ipd"}/${d.id}`);
    return `/emr/${d.udid}?visit=${d.visitId}${edit ? "" : "&source=view-only"}&returnTo=${back}`;
  };
  const [pending, start] = useTransition();
  // The Diet Chart is frozen on its own, apart from Patient Education
  const freezeKey = part === "diet" ? "diet" : keyName;
  const ward = part === "diet" ? freezeRow : row;
  const fr = ot ? { frozenBy: ot.frozen?.by, frozenAt: ot.frozen?.at } : ward;
  const frozen = ot ? !!ot.frozen : !!ward?.frozen;
  // Education and the Diet Chart stay editable after OT, but while in the ward a frozen one is locked
  const lockedByFreeze = keyName === "education" && frozen && d.status === "ADMITTED";
  // In OT a form opens as a preview: frozen, or left unfrozen earlier and not opened again yet
  const preview = !!ot && (frozen || !ot.editing);
  const editable = !preview && can.edit && formEditable(keyName, frozen, d.status, inOt) && !display && !lockedByFreeze;
  const freezable = inOt ? !!ot && !ot.draft : FREEZABLE_KEYS.includes(freezeKey);
  const canFreeze = freezable && !frozen && (ot ? ot.canToggle : (can.edit && d.status === "ADMITTED"));
  const canUnfreeze = freezable && frozen && (ot ? ot.canToggle : (can.edit && d.status === "ADMITTED"));
  const canLog = !preview && can.edit && logsOpen(d.status, keyName, inOt);
  const frozenText = [fr?.frozenBy ? `Frozen by ${fr.frozenBy}` : "Frozen", fr?.frozenAt && fmtTime(fr.frozenAt)].filter(Boolean).join(" · ");

  // Auto-save while editing (no Save button), like the Counselling screen
  const savedValue = useRef<FormJson>(initial);
  const inFlight = useRef<Promise<unknown> | null>(null);
  // The form as it was opened, or as last saved with a button: what Discard goes back to
  const baseline = useRef<FormJson>(initial);
  const discarded = useRef(false);
  const saveState = useAutoSave(value, async (val) => {
    if (discarded.current) return; // Discard was chosen while leaving the file
    const sending = saveForm(d.id, keyName, val, part);
    inFlight.current = sending;
    const r = await sending;
    if (r.error) { setError(r.error); throw new Error(r.error); }
    savedValue.current = val;
    setError("");
  }, 30000, { paused: !editable || !touched, flushOnUnmount: true });

  const put = (v: FormJson) => { setValue(v); setTouched(true); };
  const change = (v: FormJson) => { put(v); ot?.setEdited(true); };
  const saveNow = async (v: FormJson) => {
    const r = await saveForm(d.id, keyName, v, part);
    if (r.error) return r.error;
    savedValue.current = v;
    baseline.current = v;
    onRefresh();
    return undefined;
  };
  // A change that is not the user's own edit (fixed fields following the file, a consent's lock): nothing to ask about
  const adopt = (f: (v: FormJson) => FormJson) => { put(f(value)); baseline.current = f(baseline.current); };
  // The form also saves itself while it is open, so nothing typed is lost; leaving still asks whether to
  // keep what was changed, and Discard puts the form back as it was
  useUnsaved({
    label: title,
    dirty: () => editable && touched && value !== baseline.current && JSON.stringify(value) !== JSON.stringify(baseline.current),
    pending: () => editable && touched && value !== savedValue.current,
    save: () => saveNow(value),
    discard: async () => {
      discarded.current = true; // no more auto-saves
      await inFlight.current?.catch(() => {});
      if (savedValue.current === baseline.current) return undefined;
      const r = await saveForm(d.id, keyName, baseline.current, part).catch(() => ({ error: "Could not discard. Check the connection and try again." }));
      if (r.error) discarded.current = false;
      return r.error;
    },
  });
  // Print opens the saved summary, so the latest edits are saved first
  const printSummary = () => start(async () => {
    if (editable) { const err = await saveNow(value); if (err) { setError(err); return; } }
    printInPlace(`/ipd-print/${d.id}`);
  });
  // The form as it stands now: saving a typed note changes it while Freeze is running
  const latestValue = useRef(value);
  useEffect(() => { latestValue.current = value; });
  const freeze = () => start(async () => {
    setConfirmFreeze(false);
    // What is typed but not saved goes in first: the counselling part of the sheet has its own Save button
    const unsavedError = await saveEdits(ot ? undefined : title);
    if (unsavedError) { setError(unsavedError); return; }
    if (ot) {
      const err = editable && latestValue.current !== savedValue.current ? await saveNow(latestValue.current) : undefined;
      const r = err ? { error: err } : await verifyOtForm(d.id, freezeKey);
      if (r.error) setError(r.error); else { setError(""); if (!preview) setJustFrozen({ row, value: latestValue.current }); setOrdering(false); ot.setEdited(false); ot.setEditing(false); onRefresh(); }
      return;
    }
    const r = await freezeForm(d.id, freezeKey, display ? undefined : value);
    if (r.error) setError(r.error); else onRefresh();
  });
  const unfreeze = () => {
    // Marked for editing first: the preview stays while it is frozen, and the form follows it directly
    if (ot) openForm();
    start(async () => {
      const r = await (ot ? unverifyOtForm(d.id, freezeKey) : unfreezeForm(d.id, freezeKey)).catch(() => ({ error: "Could not unfreeze. Check the connection and try again." }));
      if (r.error) { setError(r.error); ot?.setEditing(false); return; }
      onRefresh();
    });
  };
  // What was just frozen, shown until the refreshed file arrives
  const [justFrozen, setJustFrozen] = useState<{ row: FormRow | undefined; value: FormJson } | null>(null);
  /** Open the form itself, from what is saved now. */
  const openForm = () => {
    savedValue.current = initial; baseline.current = initial; discarded.current = false;
    setValue(initial); setTouched(false); setJustFrozen(null); setError("");
    ot?.setEditing(true);
  };
  /** Done with the draft: save it and go back to its preview. */
  const closeDraft = () => start(async () => {
    const err = latestValue.current !== savedValue.current ? await saveNow(latestValue.current) : undefined;
    if (err) { setError(err); return; }
    setError("");
    setJustFrozen({ row, value: latestValue.current });
    ot?.setEditing(false);
    onRefresh();
  });
  const noteStop = async (label: string) => {
    const r = await noteDrugStopped(d.id, label);
    if (r.error) return r.error;
    onRefresh();
    return undefined;
  };
  const addLog = async (e: NewLog) => {
    const r = await addFormLog(d.id, keyName, e);
    if (r.error) return r.error;
    ot?.setEdited(true);
    onRefresh();
    return undefined;
  };
  const removeDose = async (drugId: string, slot: string, date: string) => {
    const r = await removeDoseLog(d.id, drugId, slot, date);
    if (r.error) return r.error;
    onRefresh();
    return undefined;
  };
  const log: LogEntry[] = Array.isArray(row?.data?.log) ? row!.data.log : [];
  const info: FileInfo = d;
  const props = { value, change, saveNow, editable, canLog, addLog, removeDose, noteStop, log, f: info };

  // The OT notes, and those of an operation that was aborted before, read the same way
  const otKey = keyName === "otFinal" || isAbortedNotesKey(keyName) ? keyName : null;
  let body: React.ReactNode;
  switch (keyName) {
    case otKey: body = <OtNotesView value={row?.data as OtNotesCopy} f={info} />; break;
    case "summary": body = <LongSummary visitId={d.visitId} complaint={d.complaint} diagnoses={d.diagnoses} />; break;
    case "investigations": body = <InvestigationsForm f={info} ordering={ordering && !frozen} readOnly={!!ot && frozen} canReport={d.canReport} canNote={d.canNote} />; break;
    case "counselling": body = <CounsellingSheetForm sheet={d.counsellingSheet} detail={ot && !editable ? null : d.counsellingDetail ?? null} value={value} change={change} editable={editable} me={d.me} />; break;
    case "implant": body = <ImplantForm {...props} value={value as ImplantData} change={change} saveNow={saveNow} />; break;
    case "consents": body = <ConsentsForm {...props} value={value as ConsentsData} change={change} adopt={adopt as unknown as FormProps<ConsentsData>["adopt"]} saveNow={saveNow} />; break;
    case "checklist": body = <ChecklistForm {...props} value={value as ChecklistData} change={change} saveNow={saveNow} />; break;
    case "education": body = <EducationForm {...props} value={value as EducationData} change={change} saveNow={saveNow} part={part} />; break;
    case "treatment": body = <TreatmentForm {...props} doseFirst={(row?.data?.doseFirst ?? {}) as Record<string, string>} value={value as TreatmentData} change={change} saveNow={saveNow} />; break;
    case "nurse": {
      // The treatment and diet charts as they stand (saved data over the defaults), for the doctor's-orders check
      const chart = (key: string) => {
        const data = d.forms.find((x) => x.key === key)?.data;
        const base = (d.defaults[key] ?? {}) as FormJson;
        return data && Object.keys(data).length ? (isV2(data) ? { ...base, ...data } : { ...base, log: data.log ?? [] }) : base;
      };
      body = <NurseForm {...props} value={value as NurseData} change={change} saveNow={saveNow} treatment={chart("treatment") as unknown as TreatmentData} education={chart("education") as unknown as EducationData} onTyping={ot ? () => ot.setEdited(true) : undefined} />;
      break;
    }
    case "otNotes": body = <OtNotesForm {...props} value={value as OtNotesData} change={change} adopt={adopt as unknown as FormProps<OtNotesData>["adopt"]} saveNow={saveNow} template={(d.defaults.otNotes as OtNotesData).steps} />; break;
    case "postOpNotes": body = <PostOpForm {...props} value={value as PostOpData} change={change} saveNow={saveNow} />; break;
    case "discharge":
      // A summary signed before the structured layout keeps its signed text
      body = frozen && typeof row?.data?.text === "string" && !isDischargeData(row.data)
        ? <TextForm value={row.data.text} editable={false} onChange={() => {}} mono rows={22} />
        : isDischargeData(value) && !editSummary
        // The standard discharge summary document, filled from the file; Edit opens the form
        ? (
          <div className="space-y-2">
            <FitPage><DischargeDocument s={value as DischargeData} h={dischargeHeader(d)} /></FitPage>
          </div>
        )
        : (
          <div className="space-y-2">
            <DischargeEditor value={value as DischargeData} onChange={(v) => change(v as unknown as FormJson)} editable={editable} ctx={dischargeCtx(d)} />
          </div>
        );
      break;
    default:
      body = <TextForm value={value.text ?? ""} editable={editable} onChange={(t) => change({ text: t })} rows={12} />;
  }

  if (preview) body = <FormPreview keyName={keyName} part={part} value={justFrozen && justFrozen.row === row ? justFrozen.value : initial} d={d} />;
  else if (canOverview && overview) body = <FormPreview keyName={keyName} value={value} d={d} />;

  return (
    <div className="flex flex-col gap-3">
      <div className={`flex flex-wrap items-center justify-between gap-2 ${headTop != null ? "sticky z-20 bg-[var(--color-surface)] py-1.5" : ""}`} style={headTop != null ? { top: headTop } : undefined}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 text-sm sm:text-base font-bold text-[var(--color-ink-900)]">{headDot && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: headDot }} />}{title}</h2>
          {keyName === "investigations" && d.canOrder && d.status !== "DISCHARGED" && !preview && (
            <button type="button" onClick={() => setOrdering((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-[#B2DEDA] bg-[#EEF8F7] text-[#0F766E] hover:bg-[#DCF3F1] transition-colors whitespace-nowrap">
              {ordering ? <X size={13} /> : <Plus size={13} />}
              {ordering ? "Close" : "Order Investigations"}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {keyName === "checklist" && !preview && (
            <div className="flex items-center gap-2">
              <label className="shrink-0 whitespace-nowrap text-[10.5px] font-bold uppercase tracking-wider text-[var(--color-ink-500)]">Handed over to OT by</label>
              <input value={value.handedOverBy ?? ""} disabled={!editable} onChange={(e) => change({ ...value, handedOverBy: e.target.value })} placeholder={editable ? "Nurse name" : "-"}
                className="w-44 rounded-lg border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-sm text-[var(--color-ink-800)] placeholder:text-[var(--color-ink-300)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent disabled:border-transparent disabled:bg-transparent disabled:px-0 disabled:shadow-none disabled:resize-none disabled:appearance-none disabled:opacity-100 disabled:cursor-default disabled:[&::-webkit-calendar-picker-indicator]:hidden" />
              {editable && !value.handedOverBy && <button type="button" onClick={() => change({ ...value, handedOverBy: d.me })} className={btnGhost}>Me</button>}
            </div>
          )}
          {editable && touched && <SaveIndicator state={saveState} />}
          {canOverview && (
            <button type="button" aria-pressed={overview} onClick={() => setOverview((v) => !v)} className={btnGhost}>
              {overview ? <><FileText size={14} /> Back to notes</> : <><Eye size={14} /> Overview</>}
            </button>
          )}
          {otKey && d.canPrint && (
            <button type="button" onClick={() => printInPlace(`/ipd-print/${d.id}/ot-notes?key=${otKey}`)} className={btnGhost}><Printer size={14} /> Print</button>
          )}
          {keyName === "discharge" && isDischargeData(value) && (editSummary
            ? <button type="button" onClick={() => setEditSummary(false)} className={btnPrimary}><Check size={14} /> Done, view summary</button>
            : editable && <button type="button" onClick={() => setEditSummary(true)} className={btnGhost}><Pencil size={14} /> Edit summary</button>)}
          {keyName === "discharge" && d.canPrint && (
            <button type="button" disabled={pending} onClick={printSummary} className={btnGhost}><Printer size={14} /> Print</button>
          )}
          {keyName === "summary" && !d.canEmr ? null : keyName === "summary" ? (
            // The long summary is the EMR itself: open the visit (an open visit asks edit or view)
            <button type="button" onClick={() => (d.visitOpen ? setEmrPrompt(true) : leaveTo(emrHref(false)))} className={btnPrimary}>
              <ExternalLink size={14} /> Open EMR
            </button>
          ) : otKey ? (
            <span className="inline-flex items-center gap-1.5 text-caption font-semibold px-2.5 py-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
              <Scissors size={12} /> From OT · {row?.frozenAt ? `saved by ${row.frozenBy} · ${fmtTime(row.frozenAt)}` : "not saved yet"}
            </span>
          ) : ot?.draft ? (<>
            <span className="text-caption text-[var(--color-ink-500)]">Can be frozen after the operation ends</span>
            {!can.edit ? null : preview
              ? <button type="button" onClick={openForm} className={btnGhost}><Pencil size={14} /> Edit</button>
              : <button type="button" disabled={pending} onClick={closeDraft} className={btnPrimary}><Check size={14} /> Done</button>}
          </>) : !freezable ? null : ot && preview && !frozen && (ot.settling || pending) ? (
            <Loader2 size={15} className="animate-spin text-[var(--color-ink-400)]" aria-label="Opening the form" />
          ) : canUnfreeze ? (
            <button type="button" disabled={pending} onClick={unfreeze} title="Click to unfreeze"
              className="inline-flex items-center gap-1.5 text-caption font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-60">
              <Lock size={12} /> {frozenText} · Unfreeze
            </button>
          ) : frozen ? (
            <span className="inline-flex items-center gap-1.5 text-caption font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Lock size={12} /> {frozenText}
            </span>
          ) : canFreeze ? (<>
            {preview && <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-caption font-semibold text-amber-800">Not frozen</span>}
            {preview && can.edit && <button type="button" onClick={openForm} className={btnGhost}><Pencil size={14} /> Edit</button>}
            <button disabled={pending} onClick={() => { const n = ot && keyName === "investigations" ? tickedNotOrdered() : 0; if (n) setUnordered(n); else if (ot) freeze(); else setConfirmFreeze(true); }} className={btnPrimary}>
              <Lock size={14} /> {ot ? (ot.edited ? "Verify & freeze" : "Freeze") : display ? "Confirm & Freeze" : "Freeze"}
            </button>
          </>) : preview && can.edit ? (
            <button type="button" onClick={openForm} className={btnGhost}><Pencil size={14} /> Edit</button>
          ) : (
            <span className="text-caption font-semibold text-[var(--color-ink-400)]">Not frozen</span>
          )}
        </div>
      </div>
      {frozen && editable && freezable && (
        <p className="text-caption text-emerald-700">Confirmed · stays editable until discharge.</p>
      )}
      {emrPrompt && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" onClick={() => setEmrPrompt(false)}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
          <div className="relative w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl text-center" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setEmrPrompt(false)} aria-label="Close" className="absolute top-3 right-3 p-1.5 rounded-lg text-[var(--color-ink-400)] hover:bg-[var(--color-surface-sunken)]"><X size={16} /></button>
            <p className="text-base font-bold text-[var(--color-ink-900)]">Open EMR</p>
            <p className="mt-1 text-sm text-[var(--color-ink-500)]">This visit is still open. Open it to edit or only to view?</p>
            <div className="mt-4 flex gap-3">
              <button type="button" onClick={() => { setEmrPrompt(false); leaveTo(emrHref(false)); }}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium border border-[var(--color-border)] text-[var(--color-ink-700)] hover:bg-[var(--color-surface-sunken)]">View Only</button>
              <button type="button" onClick={() => { setEmrPrompt(false); leaveTo(emrHref(true)); }}
                className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[var(--color-primary-700)] text-white hover:bg-[var(--color-primary-800)]">Edit</button>
            </div>
          </div>
        </div>
      )}

      {unordered > 0 && (
        <ConfirmDialog
          title="Tests not ordered yet"
          message={`${unordered} test${unordered === 1 ? " is" : "s are"} ticked but not ordered. Freezing now clears ${unordered === 1 ? "it" : "them"} and nothing is ordered.`}
          warning="To order them, go back and press Place Order before freezing."
          confirmLabel="Freeze without ordering" cancelLabel="Go back"
          onConfirm={() => { setUnordered(0); setOrdering(false); freeze(); }}
          onCancel={() => setUnordered(0)}
        />
      )}

      {/* These two save each change by themselves, so a change is noticed here */}
      {ot && !preview && (keyName === "counselling" || keyName === "investigations")
        ? <div ref={bodyRef} onInputCapture={() => ot.setEdited(true)} onChangeCapture={() => ot.setEdited(true)}
            onClickCapture={(e) => { if ((e.target as Element).closest("button:not([role=tab]):not([aria-expanded])")) ot.setEdited(true); }}>{body}</div>
        : body}

      <ErrorLine text={error} />
      {!otKey && keyName !== "investigations" && <Photos d={d} keyName={keyName} list={row?.attachments ?? []} canAdd={!preview && can.edit && attachOpen(d.status)} onRefresh={onRefresh} />}

      {confirmFreeze && (
        <ConfirmDialog
          title={`Freeze ${title}?`}
          message={IPD_FORMS.some((f) => f.key === keyName && f.postOp)
            ? "Confirm the entries are verified. This form stays editable until discharge (as the document asks), but it now counts as confirmed for Shift to OT."
            : "Confirm the entries are verified and final. A frozen form can't be edited again."}
          confirmLabel="Freeze"
          onConfirm={freeze}
          onCancel={() => setConfirmFreeze(false)}
        />
      )}
    </div>
  );
}

function Photos({ d, keyName, list, canAdd, onRefresh }: { d: FileData; keyName: string; list: Attachment[]; canAdd: boolean; onRefresh: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || json.error) throw new Error(json.error ?? "Upload failed");
      const r = await addFormAttachment(d.id, keyName, json.url, file.name);
      if (r.error) throw new Error(r.error);
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  };
  if (!canAdd && list.length === 0) return null;
  const picker = canAdd && (
    <>
      <input ref={ref} type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
      <button disabled={busy} onClick={() => ref.current?.click()} className="inline-flex items-center gap-1.5 text-caption font-semibold text-[var(--color-primary-700)] hover:underline disabled:opacity-60">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Upload file
      </button>
    </>
  );
  // Nothing attached yet: one slim line instead of an empty box
  if (list.length === 0) {
    return (
      <div className="flex items-center justify-between gap-2 border-t border-dashed border-[var(--color-border)] pt-2.5">
        <span className="text-caption text-[var(--color-ink-400)]">Photos of documents · none</span>
        {picker}
        <ErrorLine text={error} />
      </div>
    );
  }
  return (
    <div className="flat-box flat-pad rounded-xl border border-dashed border-[var(--color-border)] p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className={labelCls + " mb-0"}>Photos of documents</p>
        {picker}
      </div>
      <ErrorLine text={error} />
      <div className="flex flex-wrap gap-2">
        {list.map((a, i) => (
          <a key={i} href={fileHref(a.ref)!} target="_blank" rel="noreferrer" title={`${a.name} · ${a.by} · ${fmtTime(a.at)}`}
            className="inline-flex items-center gap-1.5 max-w-[220px] rounded-lg border border-[var(--color-border)] px-2.5 py-1.5 text-caption text-[var(--color-ink-700)] hover:border-[var(--color-primary-300)] hover:bg-[var(--color-primary-50)]">
            <FileText size={13} className="shrink-0 text-[var(--color-primary-600)]" /><span className="truncate">{a.name}</span>
          </a>
        ))}
      </div>
    </div>
  );
}

/* ── Doctor's notes and activity ───────────────────────────────────────── */

export function DoctorNotes({ d, can, openNew = false, onRefresh, onDischarge, dischargeBlock, inOt = false, editing }: {
  d: FileData; can: Can; openNew?: boolean; onRefresh: () => void; onDischarge?: () => void; dischargeBlock?: string;
  /** The Post-op notes in OT: the same notes, only the ones written since the operation. */
  inOt?: boolean;
  /** Tells whether the open note has something not signed yet. */
  editing?: React.RefObject<(() => boolean) | null>;
}) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [editor, setEditor] = useState<{ noteId: string | null; seed: EmrCopy } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const canAdd = can.doctorNotes && (inOt || logsOpen(d.status));
  const isPostOp = (at: string) => !!d.operationEndedAt && at >= d.operationEndedAt;
  const chart = d.forms.find((f) => f.key === "treatment");
  const chartDrugs = (Array.isArray(chart?.data?.drugs) ? chart!.data.drugs : (d.defaults.treatment as { drugs?: unknown[] } | undefined)?.drugs ?? []) as { id?: string; name: string; dose?: string; route?: string; eye?: string; frequency?: string; instructions?: string; start?: string; stopped?: boolean }[];
  const activeDrugs: ChartDrug[] = chartDrugs
    .map((x, i) => ({ id: x.id ?? `d${i}`, name: x.name, dose: x.dose ?? "", route: x.route ?? "", eye: x.eye ?? "", frequency: x.frequency ?? "", instructions: x.instructions ?? "", start: x.start ?? "", stopped: !!x.stopped }))
    .filter((x) => !x.stopped);

  // Only the signed notes are listed (the EMR-style notes); plain text entries are not shown
  const notes = d.doctorNotes.filter((n) => isEmrCopy(n.data) && (!inOt || isPostOp(n.at)));
  const addNote = () => start(async () => {
    const r = await getNoteSeed(d.id, d.postOpMeds);
    if (r.error || !r.copy) { setError(r.error ?? "Could not start the note."); return; }
    setError("");
    setEditor({ noteId: null, seed: r.copy });
  });
  // Opened from the profile's Open Doctor's Notes: start a new note at once, as if Add Note was clicked
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!openNew || !canAdd || (!d.fileCreated && can.edit) || autoOpened.current) return;
    autoOpened.current = true;
    addNote();
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        {canAdd && !editor && (
          <button type="button" disabled={pending} onClick={addNote} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-primary-600)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--color-primary-700)] disabled:opacity-60">
            {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Add Note
          </button>
        )}
        <h2 className="flex items-center gap-2 text-sm sm:text-base font-bold text-[var(--color-ink-900)]">{tabColour(d.tabColours?.doctorNotes) && <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: tabColour(d.tabColours?.doctorNotes)?.dot }} />}{inOt ? "Post-op Notes" : <>Doctor&apos;s Notes</>}</h2>
      </div>
      <ErrorLine text={error} />

      {editor && (
        <NoteEditor editing={editing} key={editor.noteId ?? "new"} admissionId={d.id} udid={d.udid} patient={{ age: d.patient.age, sex: d.patient.sex }}
          seed={editor.seed} noteId={editor.noteId} drugs={activeDrugs} orders={d.orders as unknown as Record<string, unknown>[]} onDischarge={onDischarge} dischargeBlock={dischargeBlock} onDone={() => { setEditor(null); onRefresh(); }} />
      )}

      {notes.length === 0 ? (
        !editor && <p className="text-sm italic text-[var(--color-ink-400)]">No notes yet.</p>
      ) : (
        <ol className="flat-list space-y-1.5">
          {notes.filter((n) => n.id !== editor?.noteId).map((n) => {
            const copy = isEmrCopy(n.data) ? n.data : null;
            const isOpen = open === n.id;
            const who = n.by.replace(/^Dr\.?\s*/i, "");
            return (
              <li key={n.id} className="flat-row overflow-hidden rounded-xl border border-[var(--color-border)] bg-white">
                <div className="flat-pad flex items-center gap-2 px-3 py-2">
                  <button type="button" onClick={() => setOpen(isOpen ? null : n.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-expanded={isOpen}>
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--color-surface-sunken)] text-[10px] font-bold uppercase text-[var(--color-ink-600)]">{who.split(" ").map((w) => w[0]).slice(0, 2).join("")}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold leading-tight text-[var(--color-ink-900)]">{format(new Date(n.at), "d MMMM yyyy, EEEE")} <span className="font-normal text-[var(--color-ink-400)]">· {format(new Date(n.at), "h:mm a")}</span></span>
                      <span className="block truncate text-[11px] leading-tight text-[var(--color-ink-400)]">Dr. {who}{isPostOp(n.at) ? " · Post-op" : ""}{n.editedAt ? ` · edited ${format(new Date(n.editedAt), "h:mm a")}` : ""}</span>
                    </span>
                    <ChevronRight size={14} className={`ml-auto shrink-0 text-[var(--color-ink-300)] transition-transform ${isOpen ? "rotate-90" : ""}`} />
                  </button>
                  {canAdd && copy && !editor && (
                    <button type="button" onClick={() => setEditor({ noteId: n.id, seed: copy })} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-[var(--color-ink-500)] hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-ink-800)]">
                      <Pencil size={11} /> Edit
                    </button>
                  )}
                </div>
                {isOpen && (
                  <div className="border-t border-[var(--color-border)] px-4 py-3">
                    {copy ? <NoteSummary copy={copy} /> : <DoctorNoteText text={n.text} />}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/* Activity: one line per event; the calendar is a floating window */
/* ── Header dialogs ────────────────────────────────────────────────────── */

const GENDER_WARDS = ["MALE", "FEMALE"];

function DetailsDialog({ d, onClose, onDone }: { d: FileData; onClose: () => void; onDone: () => void }) {
  const [ward, setWard] = useState(d.ward ?? "");
  // Male / Female ward follow the patient's gender; only the other types are picked here
  const genderWard = d.patient.sex === "MALE" ? "MALE" : d.patient.sex === "FEMALE" ? "FEMALE" : "";
  const [wardType, setWardType] = useState(d.wardType && !GENDER_WARDS.includes(d.wardType) ? d.wardType : "");
  const [floor, setFloor] = useState(d.floor ?? "");
  const [fileNo, setFileNo] = useState(d.fileNo ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await updateAdmissionDetails(d.id, { ward, wardType: wardType || genderWard, floor, fileNo, expectedDischarge: istInput(d.expectedDischarge) });
    if (r.error) setError(r.error); else onDone();
  });
  return (
    <Modal title="Ward, floor & file details" onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={labelCls}>Ward No.</label><input value={ward} onChange={(e) => setWard(e.target.value)} className={inputCls} /></div>
        <div><label className={labelCls}>Floor No.</label><input value={floor} onChange={(e) => setFloor(e.target.value)} className={inputCls} /></div>
        <div><label className={labelCls}>File No.</label><input value={fileNo} onChange={(e) => setFileNo(e.target.value)} className={inputCls} /></div>
        <div className="col-span-2">
          <label className={labelCls}>Ward Type</label>
          <div className="flex flex-wrap gap-2">
            {Object.entries(WARD_TYPE_LABEL).filter(([k]) => !GENDER_WARDS.includes(k)).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setWardType(wardType === k ? "" : k)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${wardType === k ? "bg-[var(--color-primary-600)] border-[var(--color-primary-600)] text-white" : "border-[var(--color-border)] text-[var(--color-ink-600)] hover:bg-[var(--color-primary-50)]"}`}>{l}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-4 space-y-3">
        <ErrorLine text={error} />
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className={btnGhost}>Cancel</button>
          <button disabled={pending} onClick={save} className={btnPrimary}>Save</button>
        </div>
      </div>
    </Modal>
  );
}

function TypeDialog({ d, onClose, onDone }: { d: FileData; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState(d.type);
  const [other, setOther] = useState(d.typeOther ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  // Going to Pre-op asks for the surgery and implant details (filled from the counselling sheet or the file, when there is one)
  const toPreOp = type === "PRE_OP" && d.type !== "PRE_OP";
  const cs = d.counsellingSheet;
  const [surgery, setSurgery] = useState(d.surgery ?? cs?.surgery ?? "");
  const [eye, setEye] = useState(d.laterality ?? cs?.laterality ?? "");
  const [anaesthesia, setAnaesthesia] = useState(d.anaesthesia ?? cs?.anaesthesia ?? "");
  const [implant, setImplant] = useState(d.implant ?? cs?.implant ?? "");
  const [date, setDate] = useState(istInput(d.surgeryDate) || (cs?.dateOfSurgery ? istInput(cs.dateOfSurgery) : ""));
  const save = () => start(async () => {
    const r = await changeAdmissionType(d.id, type, other, toPreOp ? { surgery, laterality: eye, anaesthesia, implant, date } : undefined);
    if (r.error) setError(r.error); else onDone();
  });
  const lbl = "mb-1 block text-caption font-medium uppercase tracking-wide text-[var(--color-ink-400)]";
  return (
    <Modal title="Change type of admission" onClose={onClose}>
      <div className="flex flex-wrap gap-2">
        {Object.entries(ADMISSION_TYPE_LABEL).map(([value, label]) => (
          <button key={value} onClick={() => setType(value)}
            className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors ${type === value ? "bg-[var(--color-primary-600)] border-[var(--color-primary-600)] text-white" : "border-[var(--color-border)] text-[var(--color-ink-600)] hover:bg-[var(--color-primary-50)]"}`}>
            {label}
          </button>
        ))}
      </div>
      {type === "OTHERS" && <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Describe…" className={`${inputCls} mt-3`} />}
      {toPreOp && (
        <div className="mt-4 space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]/50 p-3">
          <p className="text-xs font-bold uppercase tracking-wider text-[var(--color-ink-600)]">Surgery and implant details</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={lbl}>Eye and surgery <span className="text-red-500">*</span></label>
              <div className="flex items-center gap-2">
                <div className="flex shrink-0 gap-1.5">{["RE", "LE", "OU"].map((e) => (
                  <button key={e} type="button" onClick={() => setEye(eye === e ? "" : e)} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${eye === e ? "border-[var(--color-primary-600)] bg-[var(--color-primary-600)] text-white" : "border-[var(--color-border)] bg-white text-[var(--color-ink-700)]"}`}>{e}</button>
                ))}</div>
                <input list="pre-surgery" value={surgery} onChange={(e) => setSurgery(e.target.value)} placeholder="e.g. Phacoemulsification" className={`${inputCls} min-w-0 flex-1`} />
                <datalist id="pre-surgery">{SURGERY_OPTIONS.map((x) => <option key={x} value={x} />)}</datalist>
              </div>
            </div>
            <div><label className={lbl}>Date of surgery</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} /></div>
            <div><label className={lbl}>Anaesthesia</label>
              <input list="pre-anaesthesia" value={anaesthesia} onChange={(e) => setAnaesthesia(e.target.value)} className={inputCls} />
              <datalist id="pre-anaesthesia">{ANAESTHESIA_OPTIONS.map((x) => <option key={x} value={x} />)}</datalist></div>
            <div><label className={lbl}>Implant</label>
              <input list="pre-implant" value={implant} onChange={(e) => setImplant(e.target.value)} placeholder="None, or the implant" className={inputCls} />
              <datalist id="pre-implant">{ALL_IMPLANTS.map((x) => <option key={x} value={x} />)}</datalist></div>
          </div>
          {/* The surgery name as the file banner will show it */}
          {surgery.trim() && (
            <div className="rounded-lg bg-white px-3 py-2 ring-1 ring-[var(--color-border)]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--color-ink-400)]">Will show as</p>
              <p className="mt-1"><SurgeryChip eye={eye} surgery={surgery.trim()} implant={implant} anaesthesia={anaesthesia.trim()} /></p>
            </div>
          )}
        </div>
      )}
      <p className="mt-3 text-caption text-[var(--color-ink-400)]">Switching to Pre-op adds the counselling sheet to this file. If the patient has none yet, a counselling form is created for them in the Counselling module. Forms that apply only to Pre-op are shown or hidden accordingly.</p>
      <div className="mt-4 space-y-3">
        <ErrorLine text={error} />
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className={btnGhost}>Cancel</button>
          <button disabled={pending || (toPreOp && (!surgery.trim() || !eye)) || type === d.type && (type !== "OTHERS" || other === (d.typeOther ?? ""))} onClick={save} className={btnPrimary}>Change</button>
        </div>
      </div>
    </Modal>
  );
}

/** The discharge summary as a tab of the file: review it, then sign with the OTP. */
function DischargeSheet({ d, summary, resumed, onKeep, onDone }: { d: FileData; summary: DischargeData; resumed: boolean; onKeep: (v: DischargeData | null) => void; onDone: () => void }) {
  const { text: typed, setText, saveState, saveError, signWith, canClear, clear, round } = useDischargeDraft({
    opened: summary, fresh: () => d.defaults.discharge as DischargeData, hasSaved: isDischargeData(d.forms.find((f) => f.key === "discharge")?.data), resumed, onKeep, save: (v) => saveForm(d.id, "discharge", v),
  });
  // What is only read from the file follows it, also when it changes while this tab is open
  const text = reopenDischarge(typed, d.defaults.discharge as DischargeData, d.orders);
  const notes = text.remarks ?? "";
  const setNotes = (v: string) => setText({ ...text, remarks: v });
  const [otpSentTo, setOtpSentTo] = useState("");
  const [testCode, setTestCode] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const sendOtp = () => start(async () => {
    setError("");
    const r = await requestDischargeOtp(d.id);
    if (r.error) setError(r.error); else { setOtpSentTo(r.email ?? "your email"); setTestCode(r.testCode ?? ""); }
  });
  const sign = () => start(async () => {
    const err = await signWith(() => confirmDischarge(d.id, code, text, notes));
    if (err) setError(err); else onDone();
  });
  return (
    <div className="space-y-4">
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
          {otpSentTo ? (
            <>
              <p className="text-caption text-[var(--color-ink-500)]">A 6-digit code was sent to {otpSentTo}. It expires in 5 minutes.</p>
              {testCode && <p className="rounded-lg bg-amber-50 px-3 py-2 text-caption font-medium text-amber-800">Test site, no email is sent. Your code is <span className="font-bold tracking-[0.2em] tabular-nums">{testCode}</span></p>}
              <div className="flex gap-2">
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
    </div>
  );
}

/** What the discharge editor shows besides the summary itself. */
/** An A4 sheet that shrinks to fit narrow screens (never wider than the space it has). */
export function FitPage({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setZoom(Math.max(0.3, Math.min(1, (el.clientWidth - 40) / 794)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="rounded-2xl border border-[var(--color-border)] bg-gray-100 p-3 sm:p-5">
      <div className="mx-auto w-fit bg-white shadow-md" style={{ zoom }}>{children}</div>
    </div>
  );
}

/** The last signed doctor's note (the notes come newest first). */
function lastDoctorNote(d: FileData): LastDoctorNote | null {
  const n = d.doctorNotes.find((x) => isEmrCopy(x.data));
  return n && isEmrCopy(n.data) ? { at: n.at, by: n.by, copy: n.data } : null;
}

export function dischargeHeader(d: FileData): DischargeHeader {
  const discharge = d.forms.find((f) => f.key === "discharge");
  return {
    ...d.letterhead, specialty: null, email: null,
    latestVisit: d.latestVisit,
    admissionOphthal: d.admissionOphthal,
    lastNote: lastDoctorNote(d),
    patient: d.patient,
    fileNo: d.fileNo, ward: d.ward, wardType: d.wardType, floor: d.floor,
    type: d.type, typeOther: d.typeOther,
    admittedOn: d.admittedOn,
    signed: d.status === "DISCHARGED" && d.dischargedBy && d.dischargedAt ? { by: d.dischargedBy, at: discharge?.frozenAt ?? d.dischargedAt } : null,
  };
}

export function dischargeCtx(d: FileData): DischargeContext {
  const t = d.forms.find((f) => f.key === "treatment")?.data;
  const discharge = d.forms.find((f) => f.key === "discharge");
  return {
    patient: d.patient,
    fileNo: d.fileNo, ward: d.ward, floor: d.floor,
    admittedOn: d.admittedOn,
    typeText: admissionTypeText(d.type, d.typeOther),
    surgical: d.type === "PRE_OP" || !!d.surgery,
    orders: d.orders,
    doctorNotes: d.doctorNotes.map((n) => ({ text: n.text, at: n.at })),
    drugs: Array.isArray(t?.drugs) ? t.drugs.filter((dr: { stopped?: boolean }) => !dr.stopped) : [],
    signed: d.status === "DISCHARGED" && d.dischargedBy && d.dischargedAt ? { by: d.dischargedBy, at: discharge?.frozenAt ?? d.dischargedAt } : null,
    draft: d.defaults.discharge as DischargeData,
    canPrint: d.canPrint,
    file: d,
    canNote: d.canNote,
    lastNote: lastDoctorNote(d),
    header: dischargeHeader(d),
  };
}

/* ── Counselling Sheet: the Counselling module's sheet + implant verification ── */

type VerifyKey = (typeof IMPLANT_VERIFY)[number]["key"];

function CounsellingSheetForm({ sheet, detail, value, change, editable, me }: {
  sheet: CounsellingSheet | null; detail: { data: CounsellingDetailData; canEdit: boolean } | null;
  value: FormJson; change: (v: FormJson) => void; editable: boolean; me: string;
}) {
  if (!sheet) return <p className="text-sm text-[var(--color-ink-500)]">No counselling record for this admission.</p>;
  const verify = (value.verify ?? {}) as Record<VerifyKey, { by: string; at: string } | null>;
  const done = IMPLANT_VERIFY.filter((i) => verify[i.key]).length;
  return (
    <div className="space-y-4">
      {detail
        ? <CounsellingDetail data={detail.data} embed canEdit={detail.canEdit && editable} canFit={false} canAddInvestigations={false} canUpload={false} canViewProfile={false} />
        : <CounsellingOverview sheet="sheet" {...sheet} orders={[]} consents={[]} education={{} as EducationData} />}
      <div className={`flat-box flat-pad rounded-xl border p-3 sm:p-4 ${done === IMPLANT_VERIFY.length ? "border-emerald-200 bg-emerald-50/40" : "border-[var(--color-border)]"}`}>
        <div className="flex items-center justify-between gap-2 mb-1">
          <p className="text-sm font-bold text-[var(--color-ink-900)]">Implant verification</p>
          <span className="text-caption font-semibold text-[var(--color-ink-500)] tabular-nums">{done} of {IMPLANT_VERIFY.length} checked</span>
        </div>
        <ul className="divide-y divide-[var(--color-border)]">
          {IMPLANT_VERIFY.map((i) => {
            const t = verify[i.key];
            return (
              <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-sm text-[var(--color-ink-800)]">{i.label}</span>
                <span className="flex items-center gap-2">
                  {t && <span className="text-caption text-[var(--color-ink-400)]">{t.by} · {fmtTime(t.at)}</span>}
                  <button type="button" disabled={!editable}
                    onClick={() => change({ ...value, v: 1, verify: { ...verify, [i.key]: t ? null : { by: me, at: new Date().toISOString() } } })}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors disabled:cursor-default ${t ? "bg-emerald-600 border-emerald-600 text-white" : "border-[var(--color-border)] text-[var(--color-ink-600)] enabled:hover:bg-[var(--color-surface-sunken)]"}`}>
                    <CheckCircle2 size={12} /> {t ? "Verified" : "Verify"}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* ── Page ──────────────────────────────────────────────────────────────── */

export function PatientFile({ data: d, can, openNewNote = false }: { data: FileData; can: Can; openNewNote?: boolean }) {
  const router = useRouter();
  const refresh = () => router.refresh();
  // Post-op notes are written as doctor's notes; the old tab shows only when it has entries
  const oldPostOp = ((d.forms.find((f) => f.key === "postOpNotes")?.data as { reviews?: unknown[] } | undefined)?.reviews ?? []).length > 0;
  const fixed = tabsFor(d.type, d.fileTabs).filter((f) => f.key !== "postOpNotes" || oldPostOp);
  const custom = d.forms.filter((f) => isCustomKey(f.key));
  const rowOf = (key: string) => d.forms.find((f) => f.key === key);
  // The discharge summary opens as a tab once Discharge is confirmed
  const [dischargeTab, setDischargeTab] = useState(false);
  const [askLibrary, setAskLibrary] = useState(false);
  // Patient education and diet are two tabs (as in Counselling) over the one education form
  type Item = { key: string; form: string; title: string; display: boolean; preOp: boolean; part?: EducationPart };
  const baseItems = useMemo<Item[]>(() => [
    ...fixed.flatMap((f): Item[] => f.key === "education"
      ? [{ key: "education", form: "education", title: "Patient Education", display: false, preOp: !!f.preOpOnly, part: "education" },
         { key: "diet", form: "education", title: "Diet Chart", display: false, preOp: !!f.preOpOnly, part: "diet" }]
      : [{ key: f.key, form: f.key, title: f.key === "summary" ? summaryTitle(d.visitDate) : f.title, display: !!f.display, preOp: !!f.preOpOnly }]),
    ...custom.map((f) => ({ key: f.key, form: f.key, title: f.title, display: false, preOp: false })),
    // The discharge summary exists only once Discharge was clicked and it was signed
    ...((d.status === "DISCHARGED" && rowOf("discharge")) || dischargeTab ? [{ key: "discharge", form: "discharge", title: "Discharge Summary", display: false, preOp: false }] : []),
  ], [fixed, custom, d.visitDate, d.status, d.forms, dischargeTab]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tabs can be dragged into any order; the order is kept in this browser for this file
  const [savedOrder, setSavedOrder] = useSavedList(`ppms:ipd-tabs:${d.id}`);
  const items = useMemo(() => applyOrder(baseItems.map((i) => ({ ...i, id: i.key })), savedOrder), [baseItems, savedOrder]);
  const freezeKeyOf = (i: { form: string; part?: EducationPart }) => (i.part === "diet" ? "diet" : i.form);
  const required = [...new Set(items.map(freezeKeyOf))].filter((k) => FREEZABLE_KEYS.includes(k) && k !== "discharge");
  const frozenCount = required.filter((k) => rowOf(k)?.frozen).length;
  const allFrozen = frozenCount === required.length;

  const [picked, setSel] = useState<string>(openNewNote ? "doctorNotes" : items[0]?.key ?? "summary");
  // A form hidden by a type change falls back to the first form
  const otNotes = d.forms.filter((f) => f.key === "otFinal" || isAbortedNotesKey(f.key)).sort((a, b) => a.key.localeCompare(b.key));
  const sel = items.some((i) => i.key === picked) || picked === "doctorNotes" || otNotes.some((f) => f.key === picked) ? picked : (items[0]?.key ?? "summary");
  const seen = useRef(new Set<string>());
  seen.current.add(sel);
  const [dialog, setDialog] = useState<null | "details" | "type" | "eye" | "ot" | "discharge" | "addForm">(null);
  const [removing, setRemoving] = useState<{ key: string; title: string } | null>(null);
  const [activityOpen, setActivityOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const status = d.status as IpdStatus;
  const showOt = canGoToOt(d.type) && status === "ADMITTED" && can.shiftOt;
  const showDischarge = can.discharge && canDischargeNow(d.type, status);
  const savedSummary = rowOf("discharge")?.data;
  // Edits left in the summary when its tab was closed; it opens again with them
  const [keptSummary, setKeptSummary] = useState<DischargeData | null>(null);
  const fileSummary = d.defaults.discharge as DischargeData;
  const earlier = keptSummary ?? savedSummary;
  const summaryNow = isDischargeData(earlier) ? reopenDischarge(earlier, fileSummary, d.orders) : fileSummary;

  // Aborted in OT and back in the ward: the same button sends the patient to OT again
  const showAgain = d.aborted && status === "POST_OP" && can.shiftOt;
  const otWarning = [
    unsignedText(unsignedConsents(rowOf("consents")?.data ?? d.defaults.consents)),
    !showAgain && required.length === 0 && "This file has no forms to freeze, so nothing was confirmed in the ward",
  ].filter(Boolean).join(". ");
  const doShift = () => start(async () => {
    setDialog(null);
    const r = await (showAgain ? sendToOtAgain(d.id) : shiftToOt(d.id));
    if (r.error) setError(r.error); else refresh();
  });
  const doSendLibrary = () => start(async () => {
    const r = await sendToLibrary(d.id);
    if (r.error) setError(r.error); else refresh();
  });
  // Tabs: picked when the file is created, added or removed later
  const choices = tabChoices(d.type, !!d.counsellingSheet).map((f) => ({ key: f.key as string, title: f.title, preOp: !!f.preOpOnly, dot: tabColour(d.tabColours?.[f.key as string])?.dot }));
  const always = ALWAYS_TABS.map((k) => ({ key: k, title: k === "summary" ? summaryTitle(d.visitDate) : IPD_FORMS.find((f) => f.key === k)?.title ?? k }));
  const tabsOpen = can.edit && (status === "ADMITTED" || status === "POST_OP");
  const createFile = async (tabs: string[]) => {
    const r = await createIpdFile(d.id, tabs);
    if (r.error) return r.error;
    refresh();
  };
  const addTabs = async (tabs: string[], name: string) => {
    if (tabs.length) { const r = await addFileTabs(d.id, tabs); if (r.error) return r.error; }
    let key: string | undefined;
    if (name) {
      if (status !== "ADMITTED") return "Custom forms can only be added before OT.";
      const r = await addCustomForm(d.id, name);
      if (r.error) return r.error;
      key = r.key;
    }
    setDialog(null);
    setSel(key ?? tabs[0] ?? sel);
    refresh();
  };
  const doRemove = () => start(async () => {
    if (!removing) return;
    const r = await removeFileTab(d.id, removing.key);
    setRemoving(null);
    if (r.error) setError(r.error); else { setSel(items[0]?.key ?? "summary"); refresh(); }
  });

  const barTabs: ChromeTab[] = applyOrder([
    ...items.map((i): ChromeTab => {
      const r = rowOf(i.form);
      const fz = rowOf(freezeKeyOf(i));
      return {
        id: i.key, title: i.title,
        label: <>{i.title}{i.preOp && <span className="ml-1.5 text-micro font-bold rounded px-1 py-px bg-amber-50 text-amber-700 border border-amber-200">Pre-op</span>}</>,
        icon: i.key === "summary" || !FREEZABLE_KEYS.includes(freezeKeyOf(i)) ? <FileText size={14} className="shrink-0 text-[var(--color-ink-400)]" />
          : fz?.frozen ? <CheckCircle2 size={14} className="shrink-0 text-emerald-600" /> : <Circle size={14} className="shrink-0 text-[var(--color-ink-300)]" />,
        extra: (r?.attachments?.length ?? 0) > 0 ? <Camera size={12} className="shrink-0 text-[var(--color-ink-400)]" /> : undefined,
        closable: i.key === "discharge" ? d.status !== "DISCHARGED" : tabsOpen && !ALWAYS_TABS.includes(i.key) && !fz?.frozen,
      };
    }),
    ...otNotes.map((f, i) => ({ id: f.key, separatorBefore: i === 0, title: f.title, label: f.title, icon: <Scissors size={14} className="shrink-0 text-violet-600" />, extra: <span className="text-micro font-bold rounded px-1 py-px bg-violet-50 text-violet-700 border border-violet-200">OT</span> }) as ChromeTab),
    { id: "doctorNotes", separatorBefore: !otNotes.length, title: "Doctor's Notes", label: "Doctor's Notes", icon: <Stethoscope size={14} className="shrink-0 text-[var(--color-primary-600)]" />,
      extra: d.doctorNotes.some((n) => isEmrCopy(n.data)) ? <span className="text-micro font-bold rounded-full px-1.5 bg-[var(--color-surface-sunken)] text-[var(--color-ink-500)]">{d.doctorNotes.filter((n) => isEmrCopy(n.data)).length}</span> : undefined },
  ], savedOrder).map((t) => ({ ...t, colour: tabColour(d.tabColours?.[t.id]), colourable: can.edit }));
  const colourTab = (id: string, colour: string | null) => start(async () => {
    const r = await setIpdTabColour(d.id, id, colour);
    if (r.error) setError(r.error); else refresh();
  });

  const selItem = items.find((i) => i.key === sel);
  // The surgery shows only for Pre-op admissions; other types show the diagnosis
  const showSurgery = d.type === "PRE_OP" && !!d.surgery;

  return (
    <LeaveGuard exitHref={d.returnTo}>
    <div className="fade-in pb-24">
      {/* Patient banner (same style as the Counselling and EMR banners) */}
      <section
        className="relative rounded-2xl overflow-hidden mb-3"
        style={{
          background: "linear-gradient(135deg, #0E8282 0%, #0C7676 55%, #0A6C6C 100%)",
          boxShadow: "0 8px 32px rgba(0,0,0,0.22), 0 2px 8px rgba(0,0,0,0.14), inset 0 1px 0 rgba(255,255,255,0.10)",
          border: "1px solid rgba(255,255,255,0.10)",
        }}
      >
        <svg aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none" style={{ opacity: 0.055 }} xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="ipd-dots" x="0" y="0" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#38BDF8" />
            </pattern>
            <pattern id="ipd-cross" x="4" y="4" width="64" height="64" patternUnits="userSpaceOnUse">
              <rect x="29" y="22" width="6" height="20" rx="1" fill="#2DD4BF" />
              <rect x="22" y="29" width="20" height="6" rx="1" fill="#2DD4BF" />
            </pattern>
            <pattern id="ipd-ecg" x="0" y="0" width="160" height="48" patternUnits="userSpaceOnUse">
              <polyline points="0,24 20,24 28,8 36,40 44,16 52,32 60,24 80,24 88,8 96,40 104,16 112,32 120,24 160,24"
                fill="none" stroke="#38BDF8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#ipd-dots)" />
          <rect x="60%" width="40%" height="100%" fill="url(#ipd-cross)" />
          <rect y="60%" width="100%" height="40%" fill="url(#ipd-ecg)" />
        </svg>

        <div className="relative z-10 p-3 sm:p-4">
          <div className="flex flex-col lg:flex-row lg:items-stretch gap-3 lg:gap-5">
            {/* Left: photo + patient details */}
            <div className="flex gap-3 flex-1 min-w-0">
              <div className="shrink-0">
                <PatientPhoto src={d.patient.photoUrl ? fileHref(d.patient.photoUrl)! : null} alt={d.patient.name} statusDot={null} />
              </div>
              <div className="flex-1 min-w-0 flex flex-col justify-center">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 className="text-base sm:text-lg font-bold text-white leading-tight tracking-tight">{d.patient.name}</h2>
                  <span className="text-xs font-medium text-white/60">{d.patient.age}y · {SEX_SHORT[d.patient.sex] ?? d.patient.sex}</span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 ring-1 ring-white/20 px-2 py-0.5 text-micro font-semibold text-white">
                    <span className={`w-1.5 h-1.5 rounded-full ${status === "IN_OT" ? "bg-violet-300" : backFromAbort({ status, aborted: d.aborted }) ? "bg-red-300" : status === "POST_OP" ? "bg-emerald-300" : status === "DISCHARGED" ? "bg-slate-300" : "bg-sky-300"}`} />
                    {ipdStatusLabel({ status, aborted: d.aborted })}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-white/65">
                  <span className="inline-flex items-center gap-1 text-teal-100 font-mono font-semibold tracking-wide">
                    <Hash size={10} />{d.patient.id}
                  </span>
                  {d.patient.mobile && (
                    <span className="inline-flex items-center gap-1"><Phone size={10} />{d.patient.mobile}</span>
                  )}
                  {/* Drug allergy, as in the EMR banner */}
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

            {/* Right: surgery (or admission) | dates, in one glass panel */}
            <div className="lg:w-[52%] shrink-0 rounded-2xl bg-white/[0.08] ring-1 ring-white/15 backdrop-blur-sm grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0 px-4 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/50">{showSurgery ? "Surgery" : d.diagnoses.length > 0 ? "Diagnosis" : "Admission"}</p>
                <p className="mt-1 text-base sm:text-lg font-bold text-white leading-snug">
                  {showSurgery ? (
                    <SurgeryChip tone="dark" size="lg" eye={d.laterality} surgery={d.surgery} implant={d.implant} anaesthesia={d.anaesthesia} />
                  ) : d.diagnoses.length > 0 ? (
                    <span className="flex flex-wrap gap-1.5">
                      {d.diagnoses.map((x, i) => (
                        <span key={i} className="clinical-diagnosis-chip-dark inline-flex items-center gap-1 text-caption font-normal px-2.5 py-0.5 rounded-full border">
                          {x.laterality && <span className="clinical-laterality">{x.laterality}</span>}{x.description}
                        </span>
                      ))}
                    </span>
                  ) : admissionTypeText(d.type, d.typeOther)}
                </p>
              </div>
              {/* Soft separator: a line that fades out at both ends */}
              <div className="relative px-4 py-3 flex flex-col justify-center gap-0.5 sm:min-w-[11rem] text-caption text-white/60 before:absolute before:pointer-events-none before:top-0 before:left-4 before:right-4 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/40 before:to-transparent sm:before:left-0 sm:before:right-auto sm:before:top-3 sm:before:bottom-3 sm:before:h-auto sm:before:w-px sm:before:bg-gradient-to-b">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/50 mb-0.5">Dates</p>
                <span className="whitespace-nowrap"><span className="inline-block w-10 font-semibold">DOA</span><b className="text-white">{fmtDay(d.admittedOn)}</b></span>
                {d.type === "PRE_OP" && <span className="whitespace-nowrap"><span className="inline-block w-10 font-semibold">DOS</span><b className="text-white">{fmtDay(d.surgeryDate)}</b></span>}
                {d.dischargedAt && <span className="whitespace-nowrap"><span className="inline-block w-10 font-semibold">DOD</span><b className="text-white">{fmtDay(d.dischargedAt)}</b></span>}
              </div>
            </div>
          </div>

          {/* Ward / file / floor, forms frozen, and the actions */}
          <div className="mt-3 pt-3 border-t border-white/15 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-white/65">
            <span><BedDouble size={12} className="inline -mt-0.5 mr-1 text-teal-200" />Ward <b className="text-white">{d.ward || "-"}</b>{d.wardType ? ` (${wardTypeText(d.wardType)})` : ""}</span>
            <span>File <b className="text-white">{d.fileNo || "-"}</b></span>
            <span>Floor <b className="text-white">{d.floor || "-"}</b></span>
            {can.admit && status === "ADMITTED" && (
              <span><b className="text-white">{admissionTypeText(d.type, d.typeOther)}</b>
                <button onClick={() => setDialog("type")} className="ml-1.5 font-semibold text-teal-100 underline-offset-2 hover:underline">Change</button>
              </span>
            )}
            {can.edit && status !== "DISCHARGED" && (
              <button onClick={() => setDialog("details")} className="inline-flex items-center gap-1 font-semibold text-teal-100 hover:underline"><Pencil size={11} /> Edit</button>
            )}
            {status === "DISCHARGED" && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 px-2.5 py-0.5 font-semibold text-emerald-100"><Lock size={11} /> File frozen after discharge</span>}
            <span className="tabular-nums">Forms frozen <b className="text-white">{frozenCount}/{required.length}</b></span>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {d.patient.linkId && <LinkPatientButton patientId={d.patient.linkId} name={d.patient.name} people={d.patient.related} />}
              {showOt && (
                <button
                  disabled={!allFrozen || pending}
                  onClick={() => setDialog(d.laterality ? "ot" : "eye")}
                  title={allFrozen ? "Shift the file to OT" : "Freeze every form to unlock"}
                  className={`inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg transition-colors ${allFrozen ? "bg-emerald-500 text-white hover:bg-emerald-600" : "bg-white/10 text-white/50 ring-1 ring-white/15 cursor-not-allowed"}`}
                >
                  {allFrozen ? <Scissors size={14} /> : <Lock size={14} />} Shift to OT
                </button>
              )}
              {showAgain && (
                <button disabled={pending} onClick={() => setDialog(d.laterality ? "ot" : "eye")}
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-emerald-500 text-white hover:bg-emerald-600 transition-colors">
                  <Scissors size={14} /> Send to OT again
                </button>
              )}
              {showDischarge && (
                <button onClick={() => setDialog("discharge")} className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-3 py-1.5 rounded-lg bg-white text-[#0A6C6C] hover:bg-teal-50">
                  <LogOut size={14} /> Discharge
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {status === "IN_OT" && (
        <div className="mb-3 rounded-lg border border-dashed border-[var(--color-border)] bg-[var(--color-surface-sunken)]/60 px-3 py-2 text-sm text-[var(--color-ink-700)]">
          In OT since {d.shiftedToOtAt ? fmtTime(d.shiftedToOtAt) : "-"}. {d.aborted && "The operation was aborted and the patient is still in OT. "}The file returns to the post-op ward from the OT module.
          {can.ot && <Link href={`/ot/${d.id}`} className="ml-2 font-semibold underline">Open in OT</Link>}
        </div>
      )}
      {status === "DISCHARGED" && (
        <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Discharged by {d.dischargedBy} on {d.dischargedAt ? fmtTime(d.dischargedAt) : "-"} · summary signed with OTP. The file is read-only.
          {d.dischargeNotes && <span className="block mt-1 text-slate-600">Notes: {d.dischargeNotes}</span>}
          {d.libraryDue && (
            <span className="mt-1.5 flex flex-wrap items-center gap-2">
              Moves to the Patient Library at the end of {format(new Date(new Date(d.libraryDue).getTime() - 60_000), "d MMM yyyy, EEE")}.
              {can.discharge && <button type="button" disabled={pending} onClick={doSendLibrary} className={btnGhost}>Send now</button>}
            </span>
          )}
        </div>
      )}
      {error && <div className="mb-3"><ErrorLine text={error} /></div>}

      {/* Forms as tabs | selected form */}
      <div>
        <ChromeTabBar
          label="Patient file forms"
          activeId={sel}
          onSelect={setSel}
          tabs={barTabs}
          onReorder={setSavedOrder}
          onColour={can.edit ? colourTab : undefined}
          onClose={(id) => { if (id === "discharge") { setDischargeTab(false); setSel(items[0]?.key ?? "summary"); return; } const i = items.find((x) => x.key === id); if (i) setRemoving({ key: i.form, title: i.part ? "Patient Education & Diet Chart" : i.title }); }}
          onAdd={tabsOpen && d.fileCreated ? () => { setDialog("addForm"); setError(""); } : undefined}
          trailing={
            <button type="button" onClick={() => setActivityOpen(true)} title="Activity" aria-label="Open the activity timeline"
              className="shrink-0 mb-1 grid h-8 w-8 place-items-center rounded-full text-[var(--color-ink-500)] hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-primary-700)]">
              <History size={16} />
            </button>
          }
        />
        {activityOpen && (
          <ActivityPanel kicker="Activity" title={d.patient.name} onClose={() => setActivityOpen(false)} kinds={IPD_ACTIVITY_KINDS}
            events={d.activity.map((e) => ({ at: e.at, title: e.text, detail: e.detail, by: e.by, kind: e.kind, tab: tabColour(d.tabColours?.[e.form ?? ""])?.dot ?? null }))} />
        )}

        <section className={`ot-flat rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4 min-w-0 ${sel === items[0]?.key ? "rounded-tl-none" : ""}`}>
          {/* Every tab opened so far stays mounted (just hidden), so what was typed in one is still there when you come back */}
          {[...seen.current].map((k) => {
            const visible = k === sel;
            const it = items.find((i) => i.key === k);
            if (k === "doctorNotes") {
              return (
                <div key="doctorNotes" hidden={!visible}>
                  <DoctorNotes d={d} can={can} openNew={openNewNote} onRefresh={refresh} onDischarge={showDischarge ? () => setDialog("discharge") : undefined}
            dischargeBlock={showDischarge ? undefined : !can.discharge ? "You do not have the IPD Discharge permission." : status === "DISCHARGED" ? "This patient is already discharged." : status === "IN_OT" ? "The patient is in OT. Discharge is possible after the operation, from the post-op ward." : "This patient is Pre-op. Shift to OT first; after surgery the file returns to the post-op ward and the patient can be discharged from there."} />
                </div>
              );
            }
            const ot = otNotes.find((f) => f.key === k);
            if (ot) return <div key={k} hidden={!visible}><FormPanel d={d} keyName={k} title={ot.title} row={ot} can={can} onRefresh={refresh} /></div>;
            if (!it) return null;
            if (k === "discharge" && d.status !== "DISCHARGED") return <div key="discharge" hidden={!visible}><DischargeSheet d={d} summary={summaryNow} resumed={!!keptSummary} onKeep={setKeptSummary} onDone={() => { setDischargeTab(false); setAskLibrary(true); refresh(); }} /></div>;
            return (
              <div key={`${it.key}-${rowOf(freezeKeyOf(it))?.frozen ? "f" : "o"}-${d.status}${it.key === "treatment" ? `-${d.doctorNotes.map((n) => n.editedAt ?? n.at).join(",")}` : ""}`} hidden={!visible}>
                <FormPanel d={d} keyName={it.form} title={it.title} display={it.display} row={rowOf(it.form)} freezeRow={rowOf(freezeKeyOf(it))} can={can} onRefresh={refresh} part={it.part} />
              </div>
            );
          })}
        </section>
      </div>

      {dialog === "details" && <DetailsDialog d={d} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
      {dialog === "type" && <TypeDialog d={d} onClose={() => setDialog(null)} onDone={() => { setDialog(null); refresh(); }} />}
      {dialog === "eye" && <EyePrompt surgery={d.surgery} save={(eye) => setAdmissionEye(d.id, eye)} onSaved={() => { setDialog("ot"); refresh(); }} onCancel={() => setDialog(null)} />}
      {dialog === "ot" && (
        <ConfirmDialog
          title={showAgain ? "Send to OT again?" : "Shift the file to OT?"}
          message={showAgain
            ? "The notes of the aborted operation stay in this file. In OT the Draft OT Notes are verified again and the steps start over."
            : "The file moves to the OT module. The frozen forms are locked permanently and can't be changed in IPD. It comes back to the post-op ward after the operation."}
          warning={otWarning || undefined}
          confirmLabel={showAgain ? "Send to OT" : "Shift to OT"}
          onConfirm={doShift}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog === "discharge" && (
        <ConfirmDialog
          title="Create the discharge summary?"
          message="Discharging creates the full discharge summary from this file in its own tab for a final review. After you sign it with the OTP, the patient is discharged and the file becomes read-only."
          confirmLabel="Yes, create summary"
          onConfirm={() => { setDialog(null); setDischargeTab(true); setSel("discharge"); }}
          onCancel={() => setDialog(null)}
        />
      )}
      {askLibrary && <LibraryPrompt admissionId={d.id} name={d.patient.name} onDone={() => { setAskLibrary(false); refresh(); }} />}
      {dialog === "addForm" && (
        <FileTabsDialog
          title="Add tabs"
          sub="Tick the tabs to add. They are filled with the details already recorded."
          always={[]}
          choices={choices.filter((c) => !d.fileTabs.includes(c.key))}
          initial={[]}
          confirmLabel="Add"
          custom={status === "ADMITTED"}
          onConfirm={addTabs}
          onClose={() => setDialog(null)}
        />
      )}
      {/* First time: create the file with the chosen tabs */}
      {!d.fileCreated && can.edit && (
        <FileTabsDialog
          title="Create Patient File"
          sub="Choose the tabs for this file. They are filled with the details already recorded. Tabs can be added or removed later."
          always={always}
          choices={choices}
          initial={choices.map((c) => c.key)}
          confirmLabel="Create file"
          onConfirm={(tabs) => createFile(tabs)}
          onClose={() => router.push(d.returnTo)}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.title}?`}
          message={isCustomKey(removing.key)
            ? "The tab and what is written in it are removed."
            : "The tab is removed from the file. What was entered is kept and comes back if the tab is added again."}
          confirmLabel="Remove"
          onConfirm={doRemove}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
    </LeaveGuard>
  );
}
