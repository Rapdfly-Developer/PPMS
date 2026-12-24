// OT schedule (Phase 2) - shared rules, keywords and the OT notes copy.
// No server-only imports, so the OT screens and the server actions read the same rules.
import { FREEZABLE_KEYS, isCustomKey } from "@/lib/ipd";
import type { OtNotesData } from "@/lib/ipd-forms";

/** Minutes allowed between Begin operation and Anaesthesia administered before a reason is asked. */
export const ANAESTHESIA_DELAY_MIN = 5;
/** Minutes allowed between End operation and Shift to ward before a reason is asked. */
export const SHIFT_DELAY_MIN = 2;

export type VerifyMap = Record<string, { by: string; at: string; /** Unfrozen in OT: a form that starts frozen there. */ open?: boolean; /** The surgery changed: opening the file does not freeze this form, it has to be checked and frozen by hand. */ recheck?: boolean }>;

export interface OtCaseLike {
  verified: string | VerifyMap;
  confirmedAt: Date | string | null;
  begunAt: Date | string | null;
  anaesthesiaAt: Date | string | null;
  endedAt: Date | string | null;
  abortedAt: Date | string | null;
  outcomeSavedAt: Date | string | null;
  shiftedToWardAt: Date | string | null;
}

/** The stops of the timeline under the OT patient banner, and the last one reached: the progress bar of the OT list. */
export const OT_STOPS = 6;
export function otLastStop(shiftedToOtAt: Date | null, c: Pick<OtCaseLike, "confirmedAt" | "begunAt" | "anaesthesiaAt" | "endedAt" | "abortedAt" | "shiftedToWardAt"> | null, dischargedFromOt = false): { n: number; label: string; at: string | null } {
  const stops: [string, Date | string | null | undefined][] = [
    ["Shifted to OT", shiftedToOtAt], ["Verified", c?.confirmedAt], ["Draped", c?.begunAt], ["Anaesthesia", c?.anaesthesiaAt],
    c?.abortedAt ? ["Aborted", c.abortedAt] : ["Ended", c?.endedAt],
    [dischargedFromOt ? "Discharged" : "Shifted to ward", c?.shiftedToWardAt],
  ];
  const i = stops.reduce((n, s, k) => (s[1] ? k : n), 0);
  const at = stops[i][1];
  return { n: at ? i + 1 : 0, label: stops[i][0], at: at ? new Date(at).toISOString() : null };
}

/**
 * Where the OT file stands:
 * VERIFY (forms being verified) → CONFIRM (all verified, final confirmation) → READY (Begin operation)
 * → OPERATING (Anaesthesia administered) → ANAESTHESIA (End operation) → ENDED (decisions, Shift to ward)
 * → DONE (back in the ward / discharged). ABORTED: aborted, still in OT until it is shifted to the ward.
 */
export type OtStage = "VERIFY" | "CONFIRM" | "READY" | "OPERATING" | "ANAESTHESIA" | "ENDED" | "DONE" | "ABORTED";

export function parseVerified(v: string | VerifyMap | null | undefined): VerifyMap {
  if (!v) return {};
  if (typeof v !== "string") return v;
  try { const x = JSON.parse(v); return x && typeof x === "object" ? x : {}; } catch { return {}; }
}

/** Forms without a freeze of their own in the ward: frozen in OT from the start, until unfrozen there (an "open" entry). */
const frozenFromStart = (key: string) => key === "investigations" || key === "consents" || key === "nurse" || isCustomKey(key);

/**
 * The forms frozen in OT. The ones with a freeze in the ward keep that one (FREEZABLE_KEYS);
 * the rest are frozen unless they were unfrozen in OT. The Draft OT Notes are not among them (OT_DRAFT_TABS).
 */
export function otVerified(v: string | VerifyMap | null | undefined, forms: { key: string; frozen: boolean; frozenBy?: string | null; frozenAt?: Date | string | null }[]): VerifyMap {
  const saved = parseVerified(v);
  const done: VerifyMap = {};
  for (const k of FREEZABLE_KEYS) {
    const f = forms.find((x) => x.key === k);
    if (f?.frozen) done[k] = { by: f.frozenBy ?? "", at: f.frozenAt ? new Date(f.frozenAt).toISOString() : "" };
  }
  for (const k of ["investigations", "consents", "nurse", ...forms.map((f) => f.key).filter(isCustomKey)]) {
    if (!saved[k]?.open) done[k] = saved[k] ?? { by: "", at: "" };
  }
  return done;
}

/** Of the forms left open, those to freeze when the file is opened again: not the ones to check again after the surgery changed. */
export const freezeOnOpen = (v: string | VerifyMap | null | undefined, open: string[]): string[] => {
  const saved = parseVerified(v);
  return open.filter((k) => !saved[k]?.recheck);
};

/** The saved map after a form is frozen (verified) or unfrozen in OT. */
export function withOtFreeze(v: string | null, key: string, frozen: boolean, by: string): VerifyMap {
  const next = { ...parseVerified(v) };
  const stamp = { by, at: new Date().toISOString() };
  if (frozen) next[key] = stamp;
  else if (frozenFromStart(key)) next[key] = { ...stamp, open: true };
  else delete next[key];
  return next;
}

export function otStage(c: OtCaseLike | null, required: string[]): OtStage {
  if (!c) return "VERIFY";
  if (c.abortedAt) return "ABORTED";
  if (c.shiftedToWardAt) return "DONE";
  if (c.endedAt) return "ENDED";
  if (c.anaesthesiaAt) return "ANAESTHESIA";
  if (c.begunAt) return "OPERATING";
  if (c.confirmedAt) return "READY";
  const v = parseVerified(c.verified);
  return required.every((k) => v[k]) ? "CONFIRM" : "VERIFY";
}

export const OT_STAGE_LABEL: Record<OtStage, string> = {
  VERIFY: "Verifying forms",
  CONFIRM: "Awaiting confirmation",
  READY: "Ready to begin",
  OPERATING: "Operation begun",
  ANAESTHESIA: "Under anaesthesia",
  ENDED: "Operation ended",
  DONE: "Shifted to ward",
  ABORTED: "Aborted",
};

export const OT_STAGE_PILL: Record<OtStage, string> = {
  VERIFY: "bg-sky-50 text-sky-700 border border-sky-200",
  CONFIRM: "bg-amber-50 text-amber-700 border border-amber-200",
  READY: "bg-amber-50 text-amber-700 border border-amber-200",
  OPERATING: "bg-violet-50 text-violet-700 border border-violet-200",
  ANAESTHESIA: "bg-violet-50 text-violet-700 border border-violet-200",
  ENDED: "bg-emerald-50 text-emerald-700 border border-emerald-200",
  DONE: "bg-slate-100 text-slate-600 border border-slate-200",
  ABORTED: "bg-red-50 text-red-700 border border-red-200",
};

/** The stops of the OT timeline, in order (aborted takes the place of ended). */
export type OtStop = "ot" | "verified" | "draped" | "anaesthesia" | "ended" | "aborted" | "ward";

/** When the operation was really done (not the planned date); null until it is completed. */
export const operatedAt = (c: { begunAt: Date | null; endedAt: Date | null } | null | undefined): Date | null =>
  c?.endedAt ? c.begunAt ?? c.endedAt : null;

/** Minutes between two instants (b - a). */
export const minutesBetween = (a: Date | string, b: Date | string) => (new Date(b).getTime() - new Date(a).getTime()) / 60000;

/** End (exclusive) of the IST calendar day containing the instant. */
export function istDayEnd(d: Date | string): Date {
  const ms = new Date(d).getTime() + 5.5 * 3600 * 1000;
  const dayStartUtc = Math.floor(ms / 86400000) * 86400000;
  return new Date(dayStartUtc + 86400000 - 5.5 * 3600 * 1000);
}

/** The second midnight (IST) after the operation ended or was aborted: the OT notes lock then. */
export function otNotesLockAt(c: Pick<OtCaseLike, "endedAt" | "abortedAt">): Date | null {
  const at = c.endedAt ?? c.abortedAt;
  return at ? new Date(istDayEnd(at).getTime() + 86400000) : null;
}

/** OT notes can be edited until the patient is discharged or two midnights have passed, whichever is first (and not while frozen). */
export function otNotesOpen(c: Pick<OtCaseLike, "endedAt" | "abortedAt">, discharged: boolean, now: Date = new Date()): boolean {
  const lock = otNotesLockAt(c);
  return !!lock && !discharged && now < lock;
}

/** Hours after the operation when the doctor is asked to freeze notes that are still not frozen. */
export const OT_NOTES_REMIND_HOURS = 24;

/** The OT notes of an aborted operation, kept in the file when the patient is sent to OT again. */
export const isAbortedNotesKey = (key: string) => key.startsWith("otAborted");

/* ── Keywords (every text box has keywords with custom add-ons) ─────────── */

export const EVENT_REASON_KEYWORDS = [
  "Posterior capsule rent", "Vitreous loss", "Iris prolapse", "Zonular dialysis", "Nucleus drop",
  "Suprachoroidal haemorrhage", "Hyphaema", "Descemet's detachment", "Wound burn", "Patient movement", "Raised BP",
];
export const INTRAOP_KEYWORDS = [
  "Anterior vitrectomy done", "IOL placed in sulcus", "Scleral-fixated IOL", "Wound sutured", "Viscoelastic tamponade",
  "Iris repositioned", "Procedure converted to MSICS / ECCE", "Physician called", "BP controlled",
];
export const POSTOP_KEYWORDS = [
  "Topical steroids hourly", "Anti-glaucoma drops", "Oral acetazolamide", "Close IOP monitoring", "Retina referral",
  "Review in 6 hours", "Head-end elevation", "Systemic antibiotics",
];
export const ABORT_REASON_KEYWORDS = [
  "Patient uncooperative", "Uncontrolled BP", "Uncontrolled blood sugar", "Anaesthesia complication", "Retrobulbar haemorrhage",
  "Equipment failure", "Implant not available", "Patient withdrew consent", "Cardiac event",
];
export const ANAESTHESIA_DELAY_KEYWORDS = [
  "Waiting for anaesthetist", "Patient anxious", "Repeat block needed", "BP to settle", "Equipment set-up", "Consent re-verified",
];
export const SHIFT_DELAY_KEYWORDS = [
  "Patient observed in OT", "Waiting for trolley / attendant", "Ward bed not ready", "Vitals to settle", "Dressing in progress",
];
export const STEP_KEYWORDS_FALLBACK = [
  "Before incision", "Incision", "Capsulorhexis", "Hydrodissection", "Nucleus removal", "Cortex aspiration", "IOL insertion", "Wound closure",
];

/** The short name of a procedure step: "Continuous curvilinear capsulorhexis (~5.0 mm)." is "Continuous curvilinear capsulorhexis". */
const shortStep = (s: string) => s
  .replace(/^\d+\.\s*/, "")
  .replace(/_+/g, " ")
  .split(/[:;,(/×]|\.(?!\d)|\s(?:with|into|of|by|in|on|at|from|for|to)\s/i)[0]
  .replace(/\s+/g, " ")
  .trim();

export const stepName = (s: string) => shortStep(s) || s.trim().slice(0, 80);

/** Short step names for "at what step" keywords, from the surgery's template steps. */
export function stepKeywords(steps: string[]): string[] {
  const names = steps
    .map(shortStep)
    .filter((s) => s.length > 2 && s.length <= 45);
  return names.length ? [...new Set(names)] : STEP_KEYWORDS_FALLBACK;
}

/* ── OT notes (the copy kept in OT, and the copy added to the IPD file) ─── */

export interface OtOutcome {
  eventful: boolean;
  reason: string;
  step: string;
  intraOp: string;
  postOp: string;
}

export interface OtNotesCopy extends OtNotesData {
  /** UNEVENTFUL | EVENTFUL | ABORTED */
  result: "UNEVENTFUL" | "EVENTFUL" | "ABORTED";
  times: { shiftedToOt: string | null; begun: string | null; anaesthesia: string | null; ended: string | null; aborted: string | null };
  event?: { reason: string; step: string; intraOp: string; postOp: string };
  abort?: AbortNote;
  /** Set when the notes are frozen; kept with the notes, so both copies say the same. */
  frozen?: { by: string; at: string };
}

/** stepNo is the place (from 0) of the aborted step among the procedure steps; -1 once that step is deleted. */
export interface AbortNote { at: string; step: string; reason: string; by: string; stepNo?: number }

/** Which procedure step the operation was aborted at, or -1 (not aborted, or the step is not in the list). */
export function abortedStep(n: Pick<OtNotesCopy, "steps" | "abort">): number {
  if (!n.abort) return -1;
  const steps = n.steps ?? [];
  if (n.abort.stepNo != null) return n.abort.stepNo < steps.length ? n.abort.stepNo : -1;
  return steps.findIndex((s) => stepName(s) === n.abort!.step);
}

/** Keeps the aborted step marked while the steps are edited, moved, added or deleted. */
export function followStep(before: string[], after: string[], no: number): number {
  if (no < 0 || after[no] === before[no]) return no;
  const i = after.indexOf(before[no]);
  return i >= 0 ? i : after.length === before.length ? no : -1;
}

/** "6. Continuous curvilinear capsulorhexis" */
export const abortStepText = (a: AbortNote, no: number) => (no >= 0 ? `${no + 1}. ${a.step}` : a.step || "-");

export const isOtNotesCopy = (x: unknown): x is OtNotesCopy =>
  !!x && typeof x === "object" && (x as { v?: unknown }).v === 2 && typeof (x as { result?: unknown }).result === "string";

const fmtIst = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** "Eventful: reason (at step). Intra-op: … Post-op: …" for the discharge summary and post-op notes. */
export function eventText(o: Pick<OtOutcome, "eventful" | "reason" | "step" | "intraOp" | "postOp">): string {
  if (!o.eventful) return "Uneventful";
  return [
    `Eventful: ${o.reason.trim() || "-"}${o.step.trim() ? ` (at step: ${o.step.trim()})` : ""}.`,
    o.intraOp.trim() && `Intra-op management: ${o.intraOp.trim()}.`,
    o.postOp.trim() && `Post-op management: ${o.postOp.trim()}.`,
  ].filter(Boolean).join(" ");
}

export function abortText(a: { at: string; step: string; reason: string }): string {
  return `Operation ABORTED at ${fmtIst(a.at)} at step: ${a.step.trim() || "-"}. Reason: ${a.reason.trim() || "-"}.`;
}

const oneLine = (x: string) => x.trim().replace(/\s*\n\s*/g, "; ");

/** An eventful operation in the notes' Events / complications, a line for each detail entered. */
export function eventLines(o: OtOutcome | null): string[] {
  if (!o?.eventful) return [];
  return ([["Reason", o.reason], ["At step", o.step], ["Intra-op management", o.intraOp], ["Post-op management", o.postOp]] as const)
    .filter(([, x]) => x?.trim()).map(([k, x]) => `${k}: ${oneLine(x)}`);
}

/**
 * The notes with the status of the operation written into them. What the earlier status (`before`) wrote is
 * replaced; everything typed by hand stays.
 */
export function withOutcome(n: OtNotesCopy, before: OtOutcome | null, o: OtOutcome | null): OtNotesCopy {
  // The same status saved again: lines corrected by hand since are left alone
  if (before && o && before.eventful === o.eventful && eventLines(before).join("\n") === eventLines(o).join("\n")) return n;
  const intra = (x: OtOutcome | null) => (x?.eventful && x.intraOp.trim() ? [`Intra-op management: ${oneLine(x.intraOp)}`] : []);
  const post = (x: OtOutcome | null) => (x?.eventful && x.postOp.trim() ? [`Post-op management: ${oneLine(x.postOp)}`] : []);
  // Notes saved before each detail had its own line
  const legacy = before?.eventful ? [[before.reason.trim(), before.step.trim() && `at step: ${before.step.trim()}`].filter(Boolean).join(", ")] : [];
  const without = (text: string | undefined, lines: string[]) => (text ?? "").split("\n").filter((l) => l.trim() && !lines.includes(l.trim())).join("\n");
  const join = (...x: string[]) => x.filter((l) => l.trim()).join("\n");
  const own = without(n.complications, [...eventLines(before), ...legacy, "None"]);
  const next: OtNotesCopy = {
    ...n,
    complications: join(...eventLines(o), own) || "None",
    findings: join(without(n.findings, intra(before)), ...intra(o)),
    instructions: join(...post(o), without(n.instructions, post(before))),
    result: o?.eventful ? "EVENTFUL" : "UNEVENTFUL",
  };
  if (o?.eventful) next.event = { reason: o.reason, step: o.step, intraOp: o.intraOp, postOp: o.postOp };
  else delete next.event;
  return next;
}

/**
 * The OT notes from the IPD draft with the eventful / abort details imported:
 * complications, intra-op findings and post-op instructions are filled from them.
 */
export function buildOtNotesCopy(draft: OtNotesData, x: {
  outcome: OtOutcome | null;
  times: OtNotesCopy["times"];
  abort?: AbortNote | null;
}): OtNotesCopy {
  const base: OtNotesData = { ...draft, steps: [...(draft.steps ?? [])] };
  if (x.abort) {
    return {
      ...base,
      complications: abortText(x.abort),
      abortInViewOf: base.abortInViewOf?.trim() || x.abort.reason,
      findings: [base.findings?.trim(), `Operation aborted at step: ${x.abort.step.trim() || "-"}.`].filter(Boolean).join("\n"),
      result: "ABORTED",
      times: x.times,
      abort: x.abort,
    };
  }
  return withOutcome({ ...base, result: "UNEVENTFUL", times: x.times }, null, x.outcome);
}
