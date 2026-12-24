"use server";

import { prisma } from "@/lib/prisma";
import { codeForTestSite } from "@/lib/test-site";
import { requireAnyPermission, userCan } from "@/lib/rbac";
import { visitRecordScope } from "@/lib/patient-access";
import { loadAdmissionOphthal, loadDischargeInvestigations, loadLastDoctorNote } from "@/lib/discharge-record";
import { openedByOthers } from "@/lib/patient-viewers";
import { revalidatePath } from "next/cache";
import { EYE_NEEDED, isSurgeryEye } from "@/lib/surgery-eye";
import { writeAudit } from "@/lib/audit";
import { clearOtNotesReminder } from "@/lib/ot-notes-reminder";
import { istEndOfNextDay, istTodayStr } from "@/lib/ist";
import { sendMail } from "@/lib/mailer";
import { consentsOf, returnFileFromOt } from "@/lib/ipd-server";
import { unsignedConsents, unsignedText } from "@/lib/consent-lock-state";
import { ophthalOfNote, withLastNote, FREEZABLE_KEYS, IPD_FORMS, isDischargeData, otRequiredKeys, otTemplateSteps } from "@/lib/ipd";
import { defaultOtNotes, isV2, type OtNotesData } from "@/lib/ipd-forms";
import {
  ANAESTHESIA_DELAY_MIN, SHIFT_DELAY_MIN, abortText, buildOtNotesCopy, freezeOnOpen, isAbortedNotesKey, minutesBetween, otNotesOpen, otVerified, parseVerified, stepName, withOtFreeze, withOutcome,
  type OtNotesCopy, type OtOutcome, type OtStop,
} from "@/lib/ot";

type Result = { error?: string };

/** The admission (scoped to the user's doctor / hospital) with its OT case, created if missing. */
async function loadCase(admissionId: string, ...permissions: string[]) {
  const user = await requireAnyPermission(...permissions);
  const scope = await visitRecordScope(user);
  if (!scope) throw new Error("Forbidden");
  const admission = await prisma.ipdAdmission.findFirst({
    where: { id: admissionId, visit: { ...scope, finalizedAt: { not: null } } },
    include: {
      forms: true,
      otCase: true,
      visit: { select: { patient: { select: { id: true, udid: true, name: true, age: true, sex: true, uhid: true } }, doctor: { select: { name: true } }, hospital: { select: { name: true } } } },
    },
  });
  if (!admission) throw new Error("Admission not found");
  const otCase = admission.otCase ?? (await prisma.otCase.upsert({ where: { admissionId }, create: { admissionId }, update: {} }));
  return { user, scope, admission, otCase };
}

type Loaded = Awaited<ReturnType<typeof loadCase>>;

function refresh(admissionId: string, udid?: string | null) {
  revalidatePath("/ot");
  revalidatePath(`/ot/${admissionId}`);
  revalidatePath("/ipd");
  revalidatePath(`/ipd/${admissionId}`);
  if (udid) revalidatePath(`/patients/${udid}`);
}

/** OT events are logged on the admission, so they show in the IPD file's Activity too. */
function audit(user: { id: string; name: string }, admissionId: string, action: string, detail: string, extra?: Record<string, unknown>) {
  return writeAudit(user.id, "IpdAdmission", admissionId, action, { detail, ...extra }, { moduleName: "OT", userName: user.name });
}

const clean = (s: unknown, max = 2000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const fmtTime = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

const required = (a: Loaded["admission"]) => otRequiredKeys(a.admissionType, a.forms.map((f) => f.key), a.fileTabs);
const inOt = (a: Loaded["admission"]) => a.status === "IN_OT";

/** The draft OT notes from the IPD file (or the surgery's preset when none was saved). */
function draftNotes(a: Loaded["admission"]): OtNotesData {
  const row = a.forms.find((f) => f.key === "otNotes");
  let saved: unknown = null;
  try { saved = row ? JSON.parse(row.data) : null; } catch { saved = null; }
  const preset = defaultOtNotes(
    {
      patientName: a.visit.patient.name, age: a.visit.patient.age, sex: a.visit.patient.sex, patientId: a.visit.patient.uhid ?? a.visit.patient.udid ?? a.visit.patient.id,
      hospital: a.visit.hospital.name, doctor: a.visit.doctor.name,
      surgery: a.surgery, eye: a.laterality, implant: a.implant, anaesthesia: a.anaesthesia,
      surgeryDate: a.surgeryDate?.toISOString() ?? null, type: a.admissionType,
    },
    otTemplateSteps(a),
  );
  return isV2(saved) ? { ...preset, ...(saved as OtNotesData) } : preset;
}

function outcomeOf(c: Loaded["otCase"]): OtOutcome {
  return { eventful: c.eventful, reason: c.eventReason ?? "", step: c.eventStep ?? "", intraOp: c.intraOpManagement ?? "", postOp: c.postOpManagement ?? "" };
}

function timesOf(a: Loaded["admission"], c: Loaded["otCase"]): OtNotesCopy["times"] {
  return { shiftedToOt: iso(a.shiftedToOtAt), begun: iso(c.begunAt), anaesthesia: iso(c.anaesthesiaAt), ended: iso(c.endedAt), aborted: iso(c.abortedAt) };
}

/** Writes both copies of the OT notes: the OT module's and the one added to the IPD file. `saved` is null when nobody has saved them yet. */
async function writeNotesCopies(admissionId: string, copy: OtNotesCopy, saved: { by: string; at: Date } | null) {
  const json = JSON.stringify(copy);
  const now = saved?.at ?? null;
  const by = saved?.by ?? null;
  await prisma.$transaction([
    prisma.otCase.update({ where: { admissionId }, data: { otNotes: json, otNotesSavedAt: now, otNotesSavedBy: by } }),
    prisma.ipdForm.upsert({
      where: { admissionId_key: { admissionId, key: "otFinal" } },
      create: { admissionId, key: "otFinal", title: "OT Notes", data: json, frozen: true, frozenAt: now, frozenBy: by },
      update: { data: json, frozenAt: now, frozenBy: by },
    }),
  ]);
}

const notesOf = (c: Loaded["otCase"]) => (c.otNotes ? (safeJson(c.otNotes) as OtNotesCopy | null) : null);

const savedOf = (c: Loaded["otCase"]) => (c.otNotesSavedAt ? { by: c.otNotesSavedBy ?? "", at: c.otNotesSavedAt } : null);

/** Make sure the file carries the OT notes when it leaves OT ("later" means they are filled from the draft until someone saves them). */
async function ensureNotes(l: Loaded) {
  // The notes of an abort were written when it was aborted
  if (l.otCase.otNotesSavedAt || (l.otCase.abortedAt && l.otCase.otNotes)) return;
  const copy = buildOtNotesCopy(draftNotes(l.admission), { outcome: outcomeOf(l.otCase), times: timesOf(l.admission, l.otCase) });
  await writeNotesCopies(l.admission.id, copy, null);
}

/* ── Order (Today / Upcoming) ───────────────────────────────────────────── */

/** Custom order: the ids in the order they should go (first, second, third…). */
export async function setOtOrder(admissionIds: string[]): Promise<Result> {
  const user = await requireAnyPermission("ot.arrange");
  const scope = await visitRecordScope(user);
  if (!scope) return { error: "Forbidden" };
  const ids = [...new Set(admissionIds)].slice(0, 300);
  const found = await prisma.ipdAdmission.findMany({ where: { id: { in: ids }, visit: { ...scope, finalizedAt: { not: null } } }, select: { id: true } });
  const ok = new Set(found.map((f) => f.id));
  await prisma.$transaction(
    ids.filter((id) => ok.has(id)).map((id, i) => prisma.otCase.upsert({ where: { admissionId: id }, create: { admissionId: id, sequence: i + 1 }, update: { sequence: i + 1 } })),
  );
  await writeAudit(user.id, "OtList", user.id, "OT_LIST_ARRANGED", {}, { moduleName: "OT", userName: user.name });
  revalidatePath("/ot");
  return {};
}

/* ── Verify forms again, then confirm everything ───────────────────────── */

const titleOf = (a: Loaded["admission"], key: string) =>
  key === "diet" ? "Diet Chart" : IPD_FORMS.find((f) => f.key === key)?.title ?? a.forms.find((f) => f.key === key)?.title ?? key;

/** The forms with their own freeze are only frozen and unfrozen in OT, as in the ward: they can be changed while not frozen. */
async function setOtFreeze({ user, admission: a, otCase: c }: Loaded, key: string, frozen: boolean): Promise<Result> {
  const row = a.forms.find((f) => f.key === key);
  if (!!row?.frozen === frozen) return {};
  const title = titleOf(a, key);
  const data = frozen ? { frozen, frozenAt: new Date(), frozenBy: user.name } : { frozen, frozenAt: null, frozenBy: null };
  await prisma.ipdForm.upsert({
    where: { admissionId_key: { admissionId: a.id, key } },
    create: { admissionId: a.id, key, title, ...data },
    update: data,
  });
  // Checked by hand: nothing left to check again after a change of surgery
  const saved = parseVerified(c.verified);
  if (frozen && saved[key]) {
    delete saved[key];
    await prisma.otCase.update({ where: { admissionId: a.id }, data: { verified: JSON.stringify(saved) } });
  }
  await audit(user, a.id, frozen ? "FORM_FROZEN" : "FORM_UNFROZEN", title, { key, title });
  refresh(a.id);
  return {};
}

export async function verifyOtForm(admissionId: string, key: string): Promise<Result> {
  const l = await loadCase(admissionId, "ot.verify");
  const { admission: a, otCase: c, user } = l;
  if (!inOt(a)) return { error: "The file is not in OT." };
  if (c.confirmedAt) return { error: "Everything is already confirmed." };
  if (!required(a).includes(key)) return { error: "This form is not part of the file." };
  if (FREEZABLE_KEYS.includes(key)) return setOtFreeze(l, key, true);
  if (otVerified(c.verified, a.forms)[key]) return {};
  const v = withOtFreeze(c.verified, key, true, user.name);
  await prisma.otCase.update({ where: { admissionId }, data: { verified: JSON.stringify(v) } });
  const title = titleOf(a, key);
  await audit(user, admissionId, "OT_FORM_VERIFIED", title, { key });
  refresh(admissionId);
  return {};
}

/**
 * The file opens with its forms frozen: the ones left open earlier (`open`, as the file was loaded) are frozen
 * again, under nobody's name. Not while someone else has the file open, as they may be filling one of them.
 */
export async function freezeFormsOnOpen(admissionId: string, open: string[]): Promise<{ frozen: boolean }> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.verify");
  if (!inOt(a) || c.confirmedAt || (await openedByOthers(user.id, `ot:${admissionId}`))) return { frozen: false };
  const now = otVerified(c.verified, a.forms);
  const keys = freezeOnOpen(c.verified, required(a).filter((k) => open.includes(k) && !now[k]));
  if (!keys.length) return { frozen: false };
  const at = new Date();
  let map = c.verified;
  for (const key of keys.filter((k) => !FREEZABLE_KEYS.includes(k))) map = JSON.stringify(withOtFreeze(map, key, true, ""));
  await prisma.$transaction([
    ...keys.filter((k) => FREEZABLE_KEYS.includes(k)).map((key) => prisma.ipdForm.upsert({
      where: { admissionId_key: { admissionId, key } },
      create: { admissionId, key, title: titleOf(a, key), frozen: true, frozenAt: at },
      update: { frozen: true, frozenAt: at, frozenBy: null },
    })),
    prisma.otCase.update({ where: { admissionId }, data: { verified: map } }),
  ]);
  await audit(user, admissionId, "OT_FORMS_FROZEN_ON_OPEN", keys.map((k) => titleOf(a, k)).join(", "), { keys });
  refresh(admissionId);
  return { frozen: true };
}

/** Unfreeze a form in OT, so it can be changed and frozen again (until Confirm). */
export async function unverifyOtForm(admissionId: string, key: string): Promise<Result> {
  const l = await loadCase(admissionId, "ot.verify");
  const { admission: a, otCase: c, user } = l;
  if (!inOt(a)) return { error: "The file is not in OT." };
  if (c.confirmedAt) return { error: "Everything is already confirmed; the forms are locked for the operation." };
  if (FREEZABLE_KEYS.includes(key)) return setOtFreeze(l, key, false);
  if (!required(a).includes(key)) return { error: "This form is not part of the file." };
  if (!otVerified(c.verified, a.forms)[key]) return {};
  const v = withOtFreeze(c.verified, key, false, user.name);
  await prisma.otCase.update({ where: { admissionId }, data: { verified: JSON.stringify(v) } });
  const title = titleOf(a, key);
  await audit(user, admissionId, "OT_FORM_UNFROZEN", title, { key });
  refresh(admissionId);
  return {};
}

export async function confirmOtVerified(admissionId: string): Promise<Result> {
  const l = await loadCase(admissionId, "ot.verify");
  const { admission: a, otCase: c, user } = l;
  if (!inOt(a)) return { error: "The file is not in OT." };
  if (c.confirmedAt) return {};
  if (!isSurgeryEye(a.laterality)) return { error: EYE_NEEDED };
  const v = otVerified(c.verified, a.forms);
  const left = required(a).filter((k) => !v[k]);
  if (left.length) return { error: `Verify every form first (${left.length} left).` };
  await prisma.otCase.update({ where: { admissionId }, data: { confirmedAt: new Date(), confirmedBy: user.name } });
  await audit(user, admissionId, "OT_CONFIRMED", "");
  refresh(admissionId);
  return {};
}

/* ── Operation ─────────────────────────────────────────────────────────── */

export async function beginOperation(admissionId: string): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.operate");
  if (!inOt(a)) return { error: "The file is not in OT." };
  if (!c.confirmedAt) return { error: "Confirm that everything is verified first." };
  if (c.begunAt) return {};
  if (!isSurgeryEye(a.laterality)) return { error: EYE_NEEDED };
  const now = new Date();
  await prisma.otCase.update({ where: { admissionId }, data: { begunAt: now, begunBy: user.name } });
  await audit(user, admissionId, "OT_BEGUN", fmtTime(now));
  refresh(admissionId);
  return {};
}

/** Asks for a reason when more than 5 minutes passed since Begin operation. */
export async function anaesthesiaAdministered(admissionId: string, delayReason?: string): Promise<Result & { needReason?: boolean }> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.operate");
  if (!inOt(a) || !c.begunAt || c.abortedAt) return { error: "Begin the operation first." };
  if (c.anaesthesiaAt) return {};
  const now = new Date();
  const reason = clean(delayReason, 500);
  if (minutesBetween(c.begunAt, now) > ANAESTHESIA_DELAY_MIN && !reason) return { needReason: true };
  await prisma.otCase.update({ where: { admissionId }, data: { anaesthesiaAt: now, anaesthesiaBy: user.name, anaesthesiaDelayReason: reason || null } });
  await audit(user, admissionId, "OT_ANAESTHESIA", [fmtTime(now), reason && `delay: ${reason}`].filter(Boolean).join(" · "));
  refresh(admissionId);
  return {};
}

export async function endOperation(admissionId: string): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.operate");
  if (!inOt(a) || !c.anaesthesiaAt || c.abortedAt) return { error: "Anaesthesia must be administered first." };
  if (c.endedAt) return {};
  const now = new Date();
  const updated = await prisma.otCase.update({ where: { admissionId }, data: { endedAt: now, endedBy: user.name } });
  // Ended again after a stop was unchecked: notes already written carry the new times
  if (c.otNotes) {
    const saved = safeJson(c.otNotes) as OtNotesCopy | null;
    if (saved) await writeNotesCopies(admissionId, { ...saved, times: timesOf(a, updated) }, savedOf(c));
  }
  await audit(user, admissionId, "OT_ENDED", fmtTime(now));
  refresh(admissionId);
  return {};
}

/**
 * Abort at any point of the operation, at one of the procedure steps of the OT notes (`stepNo`, from 0). The OT notes
 * record it. The patient stays in OT, under Aborted, until shifted to the ward or operated again.
 */
export async function abortOperation(admissionId: string, reason: string, step: string, stepNo: number | null): Promise<Result> {
  const l = await loadCase(admissionId, "ot.operate");
  const { admission: a, otCase: c, user } = l;
  if (!inOt(a) || !c.begunAt) return { error: "The operation has not begun." };
  if (c.endedAt) return { error: "The operation has already ended." };
  if (c.abortedAt) return {};
  const r = clean(reason, 1000), picked = clean(step);
  if (!r) return { error: "Enter the reason for aborting." };
  if (!picked) return { error: "Choose the step at which it was aborted." };
  const draft = draftNotes(a);
  if (stepNo !== null && clean(draft.steps[stepNo]) !== picked) return { error: "The procedure steps were changed. Close this and abort again to see the latest steps." };
  const s = stepName(picked).slice(0, 300);
  const now = new Date();
  const updated = await prisma.otCase.update({
    where: { admissionId },
    data: { abortedAt: now, abortedBy: user.name, abortReason: r, abortStep: s },
  });
  const copy = buildOtNotesCopy(draft, {
    outcome: null,
    times: timesOf(a, updated),
    abort: { at: now.toISOString(), step: s, reason: r, by: user.name, ...(stepNo !== null ? { stepNo } : {}) },
  });
  await writeNotesCopies(admissionId, copy, null);
  await audit(user, admissionId, "OT_ABORTED", `${fmtTime(now)} · at step: ${stepNo !== null ? `${stepNo + 1}. ` : ""}${s} · ${r}`);
  refresh(admissionId, a.visit.patient.udid);
  return {};
}

/* ── After End operation: status and decisions ─────────────────────────── */

export async function saveOtOutcome(admissionId: string, o: OtOutcome & { otNotesChoice?: string | null; wardNotesChoice?: string | null }): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.operate", "ot.notes");
  if (!inOt(a) || !c.endedAt) return { error: "End the operation first." };
  const reason = clean(o.reason), step = clean(o.step, 300), intraOp = clean(o.intraOp), postOp = clean(o.postOp);
  if (o.eventful && !reason) return { error: "Enter the reason (eventful)." };
  if (o.eventful && !step) return { error: "Enter the step (eventful)." };
  const choice = (x?: string | null) => (x === "NOW" || x === "LATER" ? x : null);
  const first = !c.outcomeSavedAt;
  await prisma.otCase.update({
    where: { admissionId },
    data: {
      eventful: !!o.eventful,
      eventReason: o.eventful ? reason : null,
      eventStep: o.eventful ? step : null,
      intraOpManagement: o.eventful ? intraOp || null : null,
      postOpManagement: o.eventful ? postOp || null : null,
      outcomeSavedAt: c.outcomeSavedAt ?? new Date(),
      ...(o.otNotesChoice !== undefined ? { otNotesChoice: choice(o.otNotesChoice) } : {}),
      ...(o.wardNotesChoice !== undefined ? { wardNotesChoice: choice(o.wardNotesChoice) } : {}),
    },
  });
  // OT notes written already follow the new status too, unless they are frozen
  const notes = notesOf(c);
  if (notes && !notes.frozen && !c.abortedAt) {
    await writeNotesCopies(admissionId, withOutcome(notes, outcomeOf(c), { eventful: !!o.eventful, reason, step, intraOp, postOp }), savedOf(c));
  }
  if (first || c.eventful !== !!o.eventful) await audit(user, admissionId, "OT_OUTCOME", o.eventful ? `Eventful: ${reason}` : "Uneventful");
  refresh(admissionId);
  return {};
}

/** OT notes, editable until they are frozen, the patient is discharged, or two midnights after the operation. */
export async function saveOtNotes(admissionId: string, notes: unknown): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.notes");
  if (!c.endedAt && !c.abortedAt) return { error: "OT notes are completed after the operation ends." };
  if (notesOf(c)?.frozen) return { error: "The OT notes are frozen. Unfreeze them first." };
  if (!otNotesOpen(c, a.status === "DISCHARGED")) return { error: "The OT notes are locked: they can be edited until the discharge, or for two midnights after the operation." };
  if (!isV2(notes)) return { error: "The OT notes are incomplete." };
  const n = notes as OtNotesCopy;
  const steps = Array.isArray(n.steps) ? n.steps.map((s) => String(s).slice(0, 2000)).slice(0, 100) : [];
  const stepNo = n.abort?.stepNo;
  const copy: OtNotesCopy = {
    ...n,
    steps,
    result: c.abortedAt ? "ABORTED" : c.eventful ? "EVENTFUL" : "UNEVENTFUL",
    times: timesOf(a, c),
    ...(c.abortedAt ? { abort: { at: c.abortedAt.toISOString(), step: c.abortStep ?? "", reason: c.abortReason ?? "", by: c.abortedBy ?? "", ...(Number.isInteger(stepNo) && stepNo! < steps.length ? { stepNo } : {}) } } : {}),
    ...(!c.abortedAt && c.eventful ? { event: { reason: c.eventReason ?? "", step: c.eventStep ?? "", intraOp: c.intraOpManagement ?? "", postOp: c.postOpManagement ?? "" } } : {}),
  };
  if (!c.eventful) delete copy.event;
  delete copy.frozen;
  const json = JSON.stringify(copy);
  if (json.length > 200_000) return { error: "The OT notes are too large." };
  await writeNotesCopies(admissionId, copy, { by: user.name, at: new Date() });
  await audit(user, admissionId, "OT_NOTES_SAVED", "");
  refresh(admissionId);
  return {};
}

/** Freezes the OT notes. Still possible after they lock, so notes left open can be closed by the doctor. */
export async function freezeOtNotes(admissionId: string): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.notes");
  const notes = notesOf(c);
  if ((!c.endedAt && !c.abortedAt) || !notes) return { error: "There are no OT notes to freeze yet." };
  if (notes.frozen) return {};
  if (!c.otNotesSavedAt && otNotesOpen(c, a.status === "DISCHARGED")) return { error: "Save the OT notes first." };
  const now = new Date();
  await writeNotesCopies(admissionId, { ...notes, frozen: { by: user.name, at: now.toISOString() } }, savedOf(c) ?? { by: user.name, at: now });
  await clearOtNotesReminder(admissionId);
  await audit(user, admissionId, "OT_NOTES_FROZEN", "");
  refresh(admissionId);
  return {};
}

/** Takes the freeze off, while the notes can still be edited. */
export async function unfreezeOtNotes(admissionId: string): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ot.notes");
  const notes = notesOf(c);
  if (!notes?.frozen) return {};
  if (!otNotesOpen(c, a.status === "DISCHARGED")) return { error: "The OT notes can no longer be edited, so they stay frozen." };
  const open = { ...notes };
  delete open.frozen;
  await writeNotesCopies(admissionId, open, savedOf(c));
  await audit(user, admissionId, "OT_NOTES_UNFROZEN", "");
  refresh(admissionId);
  return {};
}

/** Post-op notes / discharge summary completed from OT ("now"); saved into the IPD file. */
export async function saveOtWardForm(admissionId: string, key: string, data: unknown): Promise<Result> {
  const { user, admission: a, otCase: c } = await loadCase(admissionId, "ot.notes", ...(key === "discharge" ? ["ipd.discharge"] : []));
  if (!["postOpNotes", "discharge"].includes(key)) return { error: "Unknown form." };
  if (!inOt(a) || !c.endedAt) return { error: "These are completed after the operation ends, while the file is in OT." };
  // Empty: the unsigned summary is cleared, and the next one starts from the file
  const cleared = !!data && typeof data === "object" && Object.keys(data).length === 0;
  if (key === "discharge" && !cleared && !isDischargeData(data)) return { error: "The discharge summary is incomplete." };
  if (key === "postOpNotes" && !isV2(data)) return { error: "The post-op notes are incomplete." };
  const json = JSON.stringify(data);
  if (json.length > 200_000) return { error: "The form is too large." };
  const title = key === "discharge" ? "Draft Discharge Summary" : "Draft Post-op Notes";
  await prisma.ipdForm.upsert({
    where: { admissionId_key: { admissionId, key } },
    create: { admissionId, key, title, data: json },
    update: { data: json },
  });
  // The summary saves itself while it is written: only its first save is logged
  if (key !== "discharge" || !a.forms.some((f) => f.key === key)) await writeAudit(user.id, "IpdForm", admissionId, "SAVE", { title }, { moduleName: "OT", userName: user.name });
  refresh(admissionId);
  return {};
}

/* ── Shift to ward ─────────────────────────────────────────────────────── */

/** Asks for a reason when more than 2 minutes passed since End operation. An aborted patient is shifted at any time. */
export async function shiftToWard(admissionId: string, delayReason?: string): Promise<Result & { needReason?: boolean }> {
  const l = await loadCase(admissionId, "ot.shiftWard");
  const { admission: a, otCase: c, user } = l;
  if (!inOt(a) || (!c.endedAt && !c.abortedAt)) return { error: "End the operation first." };
  if (c.endedAt && !c.outcomeSavedAt) return { error: "Record the status of the operation (uneventful / eventful) first." };
  const now = new Date();
  const reason = clean(delayReason, 500);
  if (c.endedAt && minutesBetween(c.endedAt, now) > SHIFT_DELAY_MIN && !reason) return { needReason: true };
  await ensureNotes(l);
  await prisma.otCase.update({ where: { admissionId }, data: { shiftedToWardAt: now, shiftedToWardBy: user.name, shiftDelayReason: reason || null } });
  await returnFileFromOt(admissionId);
  await audit(user, admissionId, "OT_SHIFTED_TO_WARD", [fmtTime(now), reason && `delay: ${reason}`].filter(Boolean).join(" · "));
  refresh(admissionId, a.visit.patient.udid);
  return {};
}

/* ── Uncheck a stop of the timeline ────────────────────────────────────── */

/**
 * Unchecks a stop and every stop after it, so the patient is at the stop before it again. Needs the permission
 * of each stop taken back. Notes and status already saved are kept, except the notes written for an abort.
 */
export async function uncheckOtStop(admissionId: string, stop: OtStop): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ipd.shiftOt", "ot.verify", "ot.operate", "ot.shiftWard");
  if (c.dischargedFromOt || a.status === "DISCHARGED") return { error: "The patient is discharged; the steps can't be unchecked." };
  const line: { key: OtStop; label: string; at: Date | null; permission: string }[] = [
    { key: "ot", label: "Shifted to OT", at: a.shiftedToOtAt, permission: "ipd.shiftOt" },
    { key: "verified", label: "Verified", at: c.confirmedAt, permission: "ot.verify" },
    { key: "draped", label: "Draped", at: c.begunAt, permission: "ot.operate" },
    { key: "anaesthesia", label: "Anaesthesia", at: c.anaesthesiaAt, permission: "ot.operate" },
    c.abortedAt
      ? { key: "aborted", label: "Aborted", at: c.abortedAt, permission: "ot.operate" }
      : { key: "ended", label: "Ended", at: c.endedAt, permission: "ot.operate" },
    { key: "ward", label: "Shifted to ward", at: c.shiftedToWardAt, permission: "ot.shiftWard" },
  ];
  const from = line.findIndex((s) => s.key === stop);
  if (from < 0) return { error: "Unknown step." };
  if (!line[from].at) return {};
  const back = line.slice(from).filter((s) => s.at);
  const denied = back.find((s) => !userCan(user, s.permission));
  if (denied) return { error: `You do not have permission to uncheck ${denied.label}.` };

  // Taking back a shift to the ward returns the patient to OT: not when they have since been admitted again
  if (!inOt(a)) {
    const other = await prisma.ipdAdmission.findFirst({ where: { patientId: a.patientId, id: { not: admissionId }, status: { not: "DISCHARGED" } }, select: { id: true } });
    if (other) return { error: "This patient has another open admission, so this operation can't be taken back to OT." };
  }

  const gone = new Set(back.map((s) => s.key));
  // The operation is open again: its notes are no longer frozen
  const notes = notesOf(c);
  const thaw = gone.has("ended") && notes?.frozen ? JSON.stringify({ ...notes, frozen: undefined }) : null;
  await prisma.$transaction([
    prisma.otCase.update({
      where: { admissionId },
      data: {
        ...(gone.has("ot") ? { verified: "{}" } : {}),
        ...(gone.has("verified") ? { confirmedAt: null, confirmedBy: null } : {}),
        ...(gone.has("draped") ? { begunAt: null, begunBy: null } : {}),
        ...(gone.has("anaesthesia") ? { anaesthesiaAt: null, anaesthesiaBy: null, anaesthesiaDelayReason: null } : {}),
        ...(gone.has("ended") ? { endedAt: null, endedBy: null } : {}),
        ...(thaw ? { otNotes: thaw } : {}),
        ...(gone.has("aborted") ? { abortedAt: null, abortedBy: null, abortReason: null, abortStep: null, otNotes: null, otNotesSavedAt: null, otNotesSavedBy: null } : {}),
        ...(gone.has("ward") || gone.has("aborted") ? { shiftedToWardAt: null, shiftedToWardBy: null, shiftDelayReason: null } : {}),
      },
    }),
    ...(gone.has("aborted") ? [prisma.ipdForm.deleteMany({ where: { admissionId, key: "otFinal" } })] : []),
    ...(thaw ? [prisma.ipdForm.updateMany({ where: { admissionId, key: "otFinal" }, data: { data: thaw } })] : []),
    // Before OT the file is in the ward; after any other stop it is in OT
    prisma.ipdAdmission.update({
      where: { id: admissionId },
      data: gone.has("ot")
        ? { status: "ADMITTED", shiftedToOtAt: null, shiftedToOtBy: null, returnedFromOtAt: null }
        : { status: "IN_OT", returnedFromOtAt: null },
    }),
  ]);
  await audit(user, admissionId, "OT_STEP_UNCHECKED", back.map((s) => `${s.label} ${fmtTime(s.at!)}`).join(" · "));
  refresh(admissionId, a.visit.patient.udid);
  return {};
}

/* ── Correct a time ────────────────────────────────────────────────────── */

const toMinute = (d: Date) => Math.floor(d.getTime() / 60000);

/**
 * Corrects the time of a checked stop; the stops after it stay checked. The time stays between the stops before and
 * after it, and is never in the future. A delay this makes longer than allowed asks for its reason.
 */
export async function correctOtTime(admissionId: string, stop: OtStop, at: string, delayReason?: string): Promise<Result & { needReason?: boolean }> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ipd.shiftOt", "ot.verify", "ot.operate", "ot.shiftWard");
  if (c.dischargedFromOt || a.status === "DISCHARGED") return { error: "The patient is discharged; the times can't be changed." };
  const line: { key: OtStop; label: string; at: Date | null; permission: string }[] = [
    { key: "ot", label: "Shifted to OT", at: a.shiftedToOtAt, permission: "ipd.shiftOt" },
    { key: "verified", label: "Verified", at: c.confirmedAt, permission: "ot.verify" },
    { key: "draped", label: "Draped", at: c.begunAt, permission: "ot.operate" },
    { key: "anaesthesia", label: "Anaesthesia", at: c.anaesthesiaAt, permission: "ot.operate" },
    c.abortedAt
      ? { key: "aborted", label: "Aborted", at: c.abortedAt, permission: "ot.operate" }
      : { key: "ended", label: "Ended", at: c.endedAt, permission: "ot.operate" },
    { key: "ward", label: "Shifted to ward", at: c.shiftedToWardAt, permission: "ot.shiftWard" },
  ];
  const i = line.findIndex((s) => s.key === stop);
  const was = line[i]?.at;
  if (!was) return { error: "This step is not checked." };
  if (!userCan(user, line[i].permission)) return { error: `You do not have permission to change the time of ${line[i].label}.` };
  let next = new Date(at);
  if (Number.isNaN(next.getTime())) return { error: "Enter the date and time." };
  if (toMinute(next) === toMinute(was)) return {};
  const now = new Date();
  if (next > now) return { error: "The time can't be in the future." };
  const before = line.slice(0, i).reverse().find((s) => s.at), after = line.slice(i + 1).find((s) => s.at);
  if (before?.at && toMinute(next) < toMinute(before.at)) return { error: `It can't be before ${before.label} (${fmtTime(before.at)}).` };
  if (after?.at && toMinute(next) > toMinute(after.at)) return { error: `It can't be after ${after.label} (${fmtTime(after.at)}).` };
  if (stop === "ot" && next < a.admittedOn) return { error: "It can't be before the day of admission." };
  // The same minute as the stop before it: the seconds must not put it first
  if (before?.at && next < before.at) next = before.at;

  const timeOf = (k: OtStop) => (k === stop ? next : line.find((s) => s.key === k)?.at ?? null);
  const reason = clean(delayReason, 500);
  const late = (from: Date | null, to: Date | null, limit: number) => !!from && !!to && minutesBetween(from, to) > limit;
  const anaesthesiaLate = late(timeOf("draped"), timeOf("anaesthesia"), ANAESTHESIA_DELAY_MIN);
  const shiftLate = late(timeOf("ended"), timeOf("ward"), SHIFT_DELAY_MIN);
  const asks = (anaesthesiaLate && !c.anaesthesiaDelayReason && (stop === "draped" || stop === "anaesthesia"))
    || (shiftLate && !c.shiftDelayReason && (stop === "ended" || stop === "ward"));
  if (asks && !reason) return { needReason: true };

  const field = { ot: null, verified: "confirmedAt", draped: "begunAt", anaesthesia: "anaesthesiaAt", ended: "endedAt", aborted: "abortedAt", ward: "shiftedToWardAt" }[stop];
  const [updated] = await prisma.$transaction([
    prisma.otCase.update({
      where: { admissionId },
      data: {
        ...(field ? { [field]: next } : {}),
        ...(stop === "draped" || stop === "anaesthesia" ? { anaesthesiaDelayReason: anaesthesiaLate ? c.anaesthesiaDelayReason ?? reason : null } : {}),
        ...(stop === "ended" || stop === "ward" ? { shiftDelayReason: shiftLate ? c.shiftDelayReason ?? reason : null } : {}),
      },
    }),
    prisma.ipdAdmission.update({
      where: { id: admissionId },
      data: stop === "ot" ? { shiftedToOtAt: next } : stop === "ward" ? { returnedFromOtAt: next } : {},
    }),
  ]);
  // Notes already written carry the corrected time
  const notes = c.otNotes ? (safeJson(c.otNotes) as OtNotesCopy | null) : null;
  if (notes) {
    const abort = notes.abort && stop === "aborted" ? { ...notes.abort, at: next.toISOString() } : notes.abort;
    await writeNotesCopies(admissionId, {
      ...notes,
      times: timesOf({ ...a, shiftedToOtAt: stop === "ot" ? next : a.shiftedToOtAt }, updated),
      ...(abort && notes.abort ? { abort, complications: (notes.complications ?? "").replace(abortText(notes.abort), abortText(abort)) } : {}),
    }, savedOf(c));
  }
  await audit(user, admissionId, "OT_TIME_CORRECTED", [`${line[i].label} ${fmtTime(was)} to ${fmtTime(next)}`, asks && `delay: ${reason}`].filter(Boolean).join(" · "));
  refresh(admissionId, a.visit.patient.udid);
  return {};
}

/* ── After an abort: to OT again ───────────────────────────────────────── */

/**
 * An aborted patient goes to OT again, from the ward or without leaving OT. The notes of the abort stay in the file
 * under their own tab, and OT starts over: the Draft OT Notes are verified again and the steps are empty.
 */
export async function sendToOtAgain(admissionId: string): Promise<Result> {
  const { admission: a, otCase: c, user } = await loadCase(admissionId, "ipd.shiftOt");
  if ((a.status !== "POST_OP" && !inOt(a)) || !c.abortedAt) return { error: "Only a patient whose operation was aborted is sent to OT again." };
  if (!isSurgeryEye(a.laterality)) return { error: EYE_NEEDED };
  const other = await prisma.ipdAdmission.findFirst({ where: { patientId: a.patientId, id: { not: admissionId }, status: "IN_OT" }, select: { id: true } });
  if (other) return { error: "This patient is already in OT under another admission." };
  const now = new Date();
  const notes = a.forms.find((f) => f.key === "otFinal");
  const n = a.forms.filter((f) => isAbortedNotesKey(f.key)).length + 1;
  const day = c.abortedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  await prisma.$transaction([
    ...(notes ? [prisma.ipdForm.update({ where: { id: notes.id }, data: { key: `otAborted${n}`, title: `OT Notes, aborted ${day}` } })] : []),
    prisma.otCase.update({
      where: { admissionId },
      data: {
        sequence: 0, verified: "{}", confirmedAt: null, confirmedBy: null, begunAt: null, begunBy: null,
        anaesthesiaAt: null, anaesthesiaBy: null, anaesthesiaDelayReason: null, endedAt: null, endedBy: null,
        abortedAt: null, abortedBy: null, abortReason: null, abortStep: null,
        outcomeSavedAt: null, eventful: false, eventReason: null, eventStep: null, intraOpManagement: null, postOpManagement: null,
        otNotesChoice: null, wardNotesChoice: null, otNotes: null, otNotesSavedAt: null, otNotesSavedBy: null,
        shiftedToWardAt: null, shiftedToWardBy: null, shiftDelayReason: null,
      },
    }),
    prisma.ipdAdmission.update({ where: { id: admissionId }, data: inOt(a) ? {} : { status: "IN_OT", shiftedToOtAt: now, shiftedToOtBy: user.name, returnedFromOtAt: null } }),
  ]);
  await audit(user, admissionId, "OT_SENT_AGAIN", [fmtTime(now), unsignedText(unsignedConsents(await consentsOf(admissionId)))].filter(Boolean).join(" · "));
  refresh(admissionId, a.visit.patient.udid);
  return {};
}

/* ── Discharge now (everything completed in OT) ────────────────────────── */

async function loadForDischarge(admissionId: string) {
  const l = await loadCase(admissionId, "ipd.discharge");
  const { admission: a, otCase: c } = l;
  if (!inOt(a) || !c.endedAt || !c.outcomeSavedAt) return { l, error: "End the operation and record its status first." };
  if (c.otNotesChoice !== "NOW" || !c.otNotes || !c.otNotesSavedAt) return { l, error: "Complete the OT notes first." };
  // The discharge summary is created at this click and signed with the OTP. The post-op notes belong to the ward
  return { l, error: "" };
}

const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

export async function requestOtDischargeOtp(admissionId: string): Promise<Result & { email?: string; testCode?: string }> {
  const { l, error } = await loadForDischarge(admissionId);
  if (error) return { error };
  const account = await prisma.user.findUnique({ where: { id: l.user.id }, select: { email: true } });
  if (!account?.email) return { error: "No email address on file for your account. Ask the administrator to add one." };
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await prisma.ipdAdmission.update({ where: { id: admissionId }, data: { dischargeOtp: code, dischargeOtpExpires: new Date(Date.now() + 5 * 60 * 1000) } });
  await sendMail(
    account.email,
    "Your PPMS discharge signing code",
    `<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;">
      <div style="background:#0f766e;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-size:16px;font-weight:700;">PPMS, Discharge OTP</div>
      <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;padding:24px;">
        <p style="margin:0 0 12px;color:#334155;font-size:14px;">Use the code below to sign the discharge summary. It expires in <strong>5 minutes</strong>.</p>
        <div style="text-align:center;letter-spacing:10px;font-size:36px;font-weight:800;color:#0f766e;padding:16px 0;">${code}</div>
        <p style="margin:12px 0 0;color:#94a3b8;font-size:12px;">If you did not request this, ignore this email.</p>
      </div>
    </div>`,
  );
  const masked = account.email.replace(/^(.)(.*)(@.*)$/, (_, x, y, z) => x + "*".repeat(y.length) + z);
  return { email: masked, testCode: codeForTestSite(code) };
}

/** Signs the discharge summary with the OTP and discharges the patient straight from OT; the file goes to the Patient Library at the end of the next day, or when sent. */
export async function dischargeFromOt(admissionId: string, code: string, summary: unknown, notes: string): Promise<Result & { udid?: string }> {
  const { l, error } = await loadForDischarge(admissionId);
  if (error) return { error };
  const { admission: a, user } = l;
  if (!a.dischargeOtp || !a.dischargeOtpExpires || a.dischargeOtpExpires < new Date()) return { error: "OTP expired or not requested. Send a new one." };
  if (a.dischargeOtp !== code.trim()) return { error: "Incorrect OTP. Please try again." };
  if (!isDischargeData(summary)) return { error: "The discharge summary is incomplete." };
  if (!summary.diagnosis.trim()) return { error: "Add the diagnosis to the discharge summary." };
  // Both eye examinations, the investigations and the latest doctor's plan are kept in the summary as they stand at signing
  const scope = await visitRecordScope(user);
  const lastNote = await loadLastDoctorNote(admissionId);
  const [admissionOphthal, invList] = scope
    ? await Promise.all([loadAdmissionOphthal(admissionId, scope), loadDischargeInvestigations(a.patientId, scope)])
    : [null, summary.invList];
  const s = { ...withLastNote(summary, lastNote), remarks: undefined, dischargeDate: new Date().toISOString(), noOphthal: true, admissionOphthal, dischargeOphthal: ophthalOfNote(lastNote), invList };
  const now = new Date();
  await prisma.$transaction([
    prisma.ipdForm.upsert({
      where: { admissionId_key: { admissionId, key: "discharge" } },
      create: { admissionId, key: "discharge", title: "Draft Discharge Summary", data: JSON.stringify(s), frozen: true, frozenAt: now, frozenBy: user.name },
      update: { data: JSON.stringify(s), frozen: true, frozenAt: now, frozenBy: user.name },
    }),
    prisma.otCase.update({ where: { admissionId }, data: { shiftedToWardAt: now, shiftedToWardBy: user.name, dischargedFromOt: true } }),
    prisma.ipdAdmission.update({
      where: { id: admissionId },
      data: {
        status: "DISCHARGED", returnedFromOtAt: now, dischargedAt: now, dischargedBy: user.name, libraryAt: istEndOfNextDay(now),
        dischargeNotes: clean(notes, 2000) || null, dischargeOtp: null, dischargeOtpExpires: null,
      },
    }),
  ]);
  await writeAudit(user.id, "IpdAdmission", admissionId, "DISCHARGED", { at: now.toISOString(), signedWith: "OTP", from: "OT" }, { moduleName: "OT", userName: user.name });
  refresh(admissionId, a.visit.patient.udid);
  return { udid: a.visit.patient.udid ?? a.visit.patient.id };
}
