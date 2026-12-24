// Server only: the Manager's Users log and My calendar log. Both read the audit trail and the
// sign-in history, put each entry into words and join the autosaves of one edit into one line.
import type { Prisma } from "@prisma/client";
import { format } from "date-fns";
import { prisma } from "@/lib/prisma";
import { doctorActivityScope } from "@/lib/staff-scope";
import { drName } from "@/lib/doctor-name";
import { istDayRange, istTodayStr, toISTWall } from "@/lib/ist";
import { admissionTypeText, IPD_FORMS } from "@/lib/ipd";
import type { ActivityPatient, ActivityRow, ActivityUser, UsersLog } from "@/lib/activity-log-types";

/** Saves of the same record closer together than this are one edit. */
const SAME_EDIT_MS = 15 * 60_000;

/** EMR parts, as their tabs are named. */
const EMR_PART: Record<string, string> = {
  GeneralExamination: "Complaint and history", VisualAcuity: "Vision", RefractiveCorrection: "Refraction",
  ColourVisionCS: "Colour vision and contrast", IOPReading: "IOP", AnteriorSegment: "Anterior segment",
  PosteriorSegment: "Posterior segment", DiplopiaChart: "Diplopia chart", HessChart: "Hess chart",
  Retinoscopy: "Retinoscopy", TearFilm: "Tear film", LacrimalSac: "Lacrimal sac", Oculoplasty: "Oculoplasty",
  ProvisionalDx: "Provisional diagnosis", Dispense: "Prescription summary", FollowUp: "Follow-up and referral",
  Gonioscopy: "Gonioscopy", AdviseNotes: "Advice", Procedure: "Minor procedure",
};

/** "Entity|ACTION" first, then "ACTION" alone. */
const TEXT: Record<string, string> = {
  // Appointments and queue
  "Appointment|CREATE": "Booked an appointment", "Appointment|CONFIRMED": "Confirmed the appointment",
  "Appointment|CANCELLED": "Cancelled the appointment", "Appointment|NO_SHOW": "Marked as no show",
  "Appointment|APPOINTMENT_REQUESTED": "Moved the appointment", "Appointment|APPOINTMENT_CONFIRMED": "Moved the appointment",
  "Appointment|RESCHEDULED": "Rescheduled the appointment",
  AUTO_CANCEL_NO_SHOW: "Marked as no show at the end of the day", CANCELLED_ALL: "Cancelled all appointments of a day",
  DELETE_WALK_IN_VISIT: "Deleted the walk-in visit", PATIENT_UNAVAILABLE: "Marked the patient as not available",
  // Visit and EMR
  VISIT_STARTED: "Started the visit", CONSULTATION_STARTED: "Started the consultation", REFRACTION_STARTED: "Started the refraction",
  PASS_OVER: "Finished the refraction and passed over", CONSULT_CLOCK_RESET: "Reset the consultation clock",
  PARTIAL_DISPENSE: "Moved to Partial Dispense", FINALIZE_CONSULTATION: "Finalized and signed the visit",
  UNDO_DISPENSE: "Undid the dispense", PHARMACY_SENT: "Sent the prescription to the pharmacy", SENT_TO_OPTICALS: "Sent the refraction to opticals",
  SURGICAL_COUNSELLING_SAVE: "Advised surgery", SURGICAL_COUNSELLING_CLEAR: "Cleared the surgery advice",
  ADMIT_SAVE: "Saved the admission", ADMIT_CLEAR: "Cleared the admission",
  "Medication|ADD": "Added a medicine", "Medication|UPDATE": "Changed a medicine", "Medication|REMOVE": "Removed a medicine", "Medication|CLEAR_ALL": "Cleared all medicines",
  "Diagnosis|ADD": "Added a diagnosis", "Diagnosis|REMOVE": "Removed a diagnosis", "Diagnosis|STATUS": "Changed the diagnosis status",
  "Diagnosis|LATERALITY": "Changed the diagnosis eye", "Diagnosis|CONFIRM": "Confirmed a diagnosis", "Diagnosis|PROTOCOL": "Updated the diagnosis protocol",
  "IOPReading|ADD": "Added an IOP reading", "IOPReading|DELETE": "Deleted an IOP reading",
  "InvestigationOrder|ADD": "Ordered an investigation", "InvestigationOrder|DELETE": "Removed an investigation", "InvestigationOrder|STATUS": "Changed the investigation status",
  OT_FORMS_FROZEN_ON_OPEN: "Forms left open were frozen on opening the OT file",
  PATIENT_LINKED: "Linked a related patient", PATIENT_UNLINKED: "Removed a patient link",
  RESULT_ATTACHED: "Uploaded an investigation report", RESULT_ADDED: "Uploaded another investigation report",
  RESULT_REMOVED: "Removed an investigation report", EXTRA_RESULT_REMOVED: "Removed an investigation report",
  "PastExternalVisit|ADD": "Added an outside record", "PastExternalVisit|RENAME": "Renamed an outside record",
  ALLERGIES_UPDATED_FROM_IPD: "Updated the drug allergies", ALLERGIES_UPDATED_FROM_COUNSELLING: "Updated the drug allergies",
  // Follow ups
  RESCHEDULE_FOLLOWUP: "Rescheduled the follow-up", CANCEL_FOLLOWUP: "Cancelled the follow-up", COMPLETE_FOLLOWUP: "Completed the follow-up",
  // Counselling
  FIT_FOR_SURGERY: "Proceed for Eligibility", FIT_REVERTED: "Took back Proceed for Eligibility", ELIGIBLE_FOR_SURGERY: "Proceed for Surgery",
  REOPEN: "Reopened the counselling", RESUME: "Resumed the counselling", POSTPONE: "Postponed the surgery", ADVANCE: "Updated the advance payment",
  DATE_CHANGED: "Changed the surgery date", ADD_INVESTIGATIONS: "Added investigations", SURGERY_EYE_SET: "Set the surgery eye",
  PRE_OP_BOOKED: "Booked the pre-op appointment", PRE_OP_MOVED: "Moved the pre-op appointment", PRE_OP_CANCELLED: "Cancelled the pre-op appointment",
  NO_SHOW_RETAKE: "No show: new surgery date, investigations to be repeated",
  CONSENT_LOCKED: "Signed and locked a consent", CONSENT_UNLOCKED: "Unlocked a consent",
  // IPD
  DETAILS_UPDATED: "Updated the ward, floor or file details", SURGERY_DETAILS_CHANGED: "Changed the surgery details", TYPE_CHANGED: "Changed the type of admission",
  FORM_FROZEN: "Froze a form", FORM_UNFROZEN: "Unfroze a form", FORM_ADDED: "Added a form", FORM_REMOVED: "Removed a tab", FILE_CREATED: "Created the patient file",
  PHOTO_ADDED: "Attached a photo", SHIFTED_TO_OT: "Shifted to OT", DISCHARGED: "Discharged the patient, summary signed with OTP", SENT_TO_LIBRARY: "Sent to the Patient Library",
  ENTRY_ADDED: "Added an entry", DOSE_UNDONE: "Undid a dose", DRUG_STOPPED: "Stopped a medicine", DOCTOR_NOTE_ADDED: "Added a doctor's note", DOCTOR_NOTE_EDITED: "Edited a doctor's note",
  TEMPLATE_SAVED: "Saved a template", TEMPLATE_RENAMED: "Renamed a template", TEMPLATE_UPDATED: "Changed a template", TEMPLATE_DELETED: "Deleted a template",
  // OT
  OT_FORM_VERIFIED: "Verified a form in OT", OT_FORM_UNFROZEN: "Unfroze a form in OT", OT_CONFIRMED: "Confirmed everything in OT", OT_BEGUN: "Operation begun",
  OT_ANAESTHESIA: "Anaesthesia administered", OT_ENDED: "Operation ended", OT_ABORTED: "Operation aborted", OT_OUTCOME: "Recorded the operation status",
  OT_NOTES_SAVED: "Saved the OT notes", OT_NOTES_FROZEN: "Froze the OT notes", OT_NOTES_UNFROZEN: "Unfroze the OT notes", OT_SHIFTED_TO_WARD: "Shifted to the ward from OT", OT_STEP_UNCHECKED: "Unchecked an OT step", OT_SENT_AGAIN: "Sent to OT again", OT_TIME_CORRECTED: "Corrected an OT time", OT_LIST_ARRANGED: "Arranged the OT list",
  // Patients
  "Patient|CREATE": "Registered a new patient", "Patient|UPDATE": "Updated the patient details", "Patient|DELETE": "Deleted the patient", "Patient|TRANSFER": "Transferred the patient",
  // Calendar
  SLOT_ADDED: "Added a weekly session", SLOT_CHANGED: "Changed a weekly session", SLOT_REMOVED: "Removed a weekly session",
  SLOT_ON: "Turned on a weekly session", SLOT_OFF: "Turned off a weekly session",
  MONTH_GENERATED: "Generated the month's calendar", MONTH_COPIED: "Copied a month's calendar",
  DAY_CHANGED: "Changed a day's session", DAY_REMOVED: "Removed a day's session", DAYS_ASSIGNED: "Set sessions in bulk",
  LEAVE_ADDED: "Added leave", LEAVE_RECURRING: "Added recurring leave", LEAVE_REMOVED: "Removed leave",
  EXTRA_OP_ADDED: "Added an extra OP", EXTRA_OP_REMOVED: "Removed an extra OP",
  SESSION_EXTENDED: "Extended the session", SESSION_CLOSED: "Closed the session",
  // Users and settings
  USER_CREATED: "Created a user", USER_UPDATED: "Updated a user", USER_DELETED: "Deleted a user", USER_ON: "Turned on a user", USER_OFF: "Turned off a user",
  PASSWORD_CHANGED: "Changed the password", PASSWORD_RESET_COMPLETED: "Reset the password",
  HOSPITAL_UPDATED: "Updated the hospital details", HOSPITAL_LOGO_CHANGED: "Changed the hospital logo", HOSPITAL_ON: "Turned on a hospital", HOSPITAL_OFF: "Turned off a hospital",
  PROFILE_UPDATED: "Updated the doctor profile", APPOINTMENT_SETTINGS: "Changed the appointment settings", NOTIFICATION_SETTINGS: "Changed the notification settings",
  UPDATE_PERMISSIONS: "Changed the role permissions", "Role|CREATE": "Created a role", "Role|DELETE": "Deleted a role",
};

const SETTINGS = ["User", "Hospital", "Doctor", "Role", "RolePermission", "HospitalIntegration", "IntegrationLog"];
const EMR_ENTITIES = new Set([...Object.keys(EMR_PART), "Visit", "Medication", "Diagnosis", "InvestigationOrder", "PastExternalVisit"]);

function moduleOf(r: Entry): string {
  if (r.action.endsWith("_FOLLOWUP")) return "Follow Ups";
  if (r.action === "UNDO_DISPENSE") return "Patient Library";
  if (r.moduleName === "Appointment") return "Appointments";
  if (r.moduleName === "Auth") return "Settings";
  if (r.moduleName === "Patient" || r.moduleName === "patients") return "Patient Library";
  if (r.moduleName === "PLUGIN" || r.entityType.startsWith("PLUGIN")) return "Plugins";
  if (r.moduleName === "OPD") return "Today's Queue"; // the module's earlier name, still on the saved entries
  if (r.moduleName) return r.moduleName;
  if (r.entityType === "CounsellingRecord") return "Counselling";
  if (r.entityType.startsWith("Ipd")) return "IPD";
  if (r.entityType === "Appointment") return "Today's Queue";
  if (EMR_ENTITIES.has(r.entityType)) return "EMR";
  if (SETTINGS.includes(r.entityType)) return "Settings";
  return "Other";
}

type Entry = {
  id: string; userId: string; entityType: string; entityId: string; action: string; timestamp: Date;
  moduleName: string | null; hospitalId: string | null; userName: string | null;
};
const ENTRY = { id: true, userId: true, entityType: true, entityId: true, action: true, timestamp: true, moduleName: true, hospitalId: true, userName: true } as const;

/** What an autosave belongs to, or null when the entry stands on its own. */
function editOf(r: Entry): string | null {
  if (r.action === "SAVE" && EMR_PART[r.entityType]) return "EMR";
  if (r.action === "SAVE" && r.entityType === "IpdForm") return "IPD";
  if (r.action === "UPDATE" && r.entityType === "CounsellingRecord") return "COUNSELLING";
  if (r.action === "UPDATE_DOCTOR_NOTES" || r.action === "UPDATE_NOTES") return "INVESTIGATION";
  return null;
}

type Group = { first: Entry; last: Entry; saves: number; parts: Entry[]; edit: string | null };

/** Oldest first in, oldest first out. */
function joinEdits(entries: Entry[]): Group[] {
  const out: Group[] = [];
  const open = new Map<string, Group>();
  for (const r of entries) {
    const edit = editOf(r);
    const key = edit && `${r.userId}|${edit}|${r.entityId}`;
    const g = key ? open.get(key) : undefined;
    if (g && r.timestamp.getTime() - g.last.timestamp.getTime() <= SAME_EDIT_MS) {
      g.last = r; g.saves++;
      if (!g.parts.some((p) => p.entityType === r.entityType && r.entityType !== "IpdForm")) g.parts.push(r);
      continue;
    }
    const made: Group = { first: r, last: r, saves: 1, parts: [r], edit };
    out.push(made);
    if (key) open.set(key, made);
  }
  return out;
}

const istTime = (d: unknown, withTime = false) => {
  const t = new Date(String(d));
  return Number.isNaN(t.getTime()) ? "" : format(toISTWall(t), withTime ? "d MMM yyyy, h:mm a" : "d MMM yyyy");
};

/** The useful part of what was saved, in a few words. */
function detailOf(r: Entry, raw: string | undefined): string {
  if (!raw) return "";
  let v: Record<string, unknown>;
  try { v = JSON.parse(raw); } catch { return ""; }
  if (!v || typeof v !== "object") return "";
  const s = (k: string) => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const join = (...x: unknown[]) => x.filter(Boolean).join(" · ");
  switch (r.action) {
    case "CREATE": if (r.entityType === "Appointment") return join(istTime(v.dateTime, true), v.isWalkIn && "Walk-in"); return s("label");
    case "AUTO_CANCEL_NO_SHOW": return "";
    case "SURGICAL_COUNSELLING_SAVE": return join([s("advisedSurgeryEye"), s("advisedSurgeryName")].filter(Boolean).join(" "), s("advisedSurgeryAnaesthesia"));
    case "SURGERY_DETAILS_CHANGED": return join([s("laterality"), s("surgery")].filter(Boolean).join(" "), s("implant"), s("anaesthesia"));
    case "SURGERY_EYE_SET": case "LATERALITY": return s("laterality");
    case "ADMIT_SAVE": return join(admissionTypeText(s("admissionType"), s("admissionTypeOther") || null), istTime(v.admittedOn));
    case "TYPE_CHANGED": return `${admissionTypeText(s("from"))} to ${admissionTypeText(s("to"), s("other") || null)}`;
    case "DATE_CHANGED": return [v.from && istTime(v.from), v.to && istTime(v.to)].filter(Boolean).join(" to ");
    case "NO_SHOW_RETAKE": return v.to ? istTime(v.to) : "";
    case "PRE_OP_BOOKED": case "ELIGIBLE_FOR_SURGERY": return istTime(v.dateTime, true);
    case "PRE_OP_MOVED": return istTime(v.to, true);
    case "POSTPONE": return v.postponedUntil ? `Until ${istTime(v.postponedUntil)}` : "";
    case "RESCHEDULE_FOLLOWUP": return istTime(v.newDate);
    case "ADVANCE": return v.advanceReceived ? "Received" : "Not received";
    case "FIT_FOR_SURGERY": return v.validUntil ? `Reports valid until ${istTime(v.validUntil)}` : "";
    case "ADD_INVESTIGATIONS": return Array.isArray(v.names) ? v.names.join(", ") : "";
    case "FILE_CREATED": return Array.isArray(v.tabs) ? v.tabs.join(", ") : "";
    case "DETAILS_UPDATED": return join(v.ward && `Ward ${v.ward}`, v.floor && `Floor ${v.floor}`, v.fileNo && `File ${v.fileNo}`);
    case "STATUS": return s("status").charAt(0) + s("status").slice(1).toLowerCase().replace(/_/g, " ");
    case "OT_FORM_UNFROZEN": return "";
  }
  if (r.entityType === "Medication") return join(s("drugName"), s("frequency"), s("laterality"));
  if (r.entityType === "Diagnosis") return [s("laterality"), s("description")].filter(Boolean).join(" ");
  if (r.entityType === "InvestigationOrder") return [s("laterality"), s("testName")].filter(Boolean).join(" ");
  if (r.entityType === "IOPReading") return join(v.re != null && `RE ${v.re}`, v.le != null && `LE ${v.le}`, s("method"));
  // Some entries keep the form's key instead of its title
  const form = IPD_FORMS.find((f) => f.key === (s("title") || s("detail") || s("note")));
  if (form) return form.title;
  return join(s("title"), s("detail") || s("note") || s("reason") || (r.entityType === "IpdTemplate" || r.action === "PHOTO_ADDED" ? s("name") : ""));
}

const spaced = (t: string) => { const x = t.replace(/_/g, " ").toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1); };

/** The patient and owning doctor behind each record id. */
async function recordsOf(ids: string[]) {
  const map = new Map<string, RecordInfo>();
  if (!ids.length) return map;
  const patient = { select: { name: true, udid: true, uhid: true } } as const;
  const visit = { select: { doctorId: true, hospitalId: true, patient } } as const;
  const where = { id: { in: ids } };
  const [visits, appts, stays, orders, meds, dx, patients, outside] = await Promise.all([
    prisma.visit.findMany({ where, select: { id: true, doctorId: true, hospitalId: true, patient } }),
    prisma.appointment.findMany({ where, select: { id: true, doctorId: true, hospitalId: true, patient } }),
    prisma.ipdAdmission.findMany({ where, select: { id: true, visit } }),
    prisma.investigationOrder.findMany({ where, select: { id: true, visit } }),
    prisma.medication.findMany({ where, select: { id: true, visit } }),
    prisma.diagnosis.findMany({ where, select: { id: true, visit } }),
    prisma.patient.findMany({ where, select: { id: true, doctorId: true, registeredAtId: true, name: true, udid: true, uhid: true } }),
    prisma.pastExternalVisit.findMany({ where, select: { id: true, patient: { select: { doctorId: true, name: true, udid: true, uhid: true } } } }),
  ]);
  for (const x of [...visits, ...appts]) map.set(x.id, { doctorId: x.doctorId, patient: x.patient, hospitalId: x.hospitalId });
  for (const x of [...stays, ...orders, ...meds, ...dx]) if (x.visit) map.set(x.id, { doctorId: x.visit.doctorId, patient: x.visit.patient, hospitalId: x.visit.hospitalId });
  for (const { id, doctorId, registeredAtId, ...p } of patients) map.set(id, { doctorId, patient: p, hospitalId: registeredAtId });
  for (const { id, patient: { doctorId, ...p } } of outside) map.set(id, { doctorId, patient: p, hospitalId: null });
  return map;
}

/** The doctor and everyone on their staff, by role. */
async function practiceUsers(userIds: string[]): Promise<ActivityUser[]> {
  const [users, roles] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, username: true, role: true, active: true, doctor: { select: { name: true } }, hospitalStaff: { select: { name: true } }, refractionist: { select: { name: true } } },
    }),
    prisma.role.findMany({ select: { name: true, label: true } }),
  ]);
  const label = new Map(roles.map((r) => [r.name, r.label]));
  return users
    .map((u) => ({
      id: u.id, active: u.active,
      name: u.doctor ? drName(u.doctor.name) : u.hospitalStaff?.name ?? u.refractionist?.name ?? u.username,
      role: label.get(u.role) ?? spaced(u.role),
    }))
    .sort((a, b) => Number(b.id === userIds[0]) - Number(a.id === userIds[0]) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
}

const SYSTEM = "AUTO_CANCEL_NO_SHOW";

/**
 * Everything done on one day (IST), newest first. `mineOnly` keeps the doctor's own activity.
 * Records of another doctor's patients are left out, also when shared staff worked on them.
 */
export async function loadUsersLog(doctorId: string, doctorUserId: string, dateStr: string, mineOnly = false): Promise<UsersLog> {
  const { userIds } = mineOnly ? { userIds: [doctorUserId] } : await doctorActivityScope(doctorId, doctorUserId);
  return readDay(dateStr, {
    userIds, mineOnly, hospitals: { doctorLinks: { some: { doctorId } } },
    keep: (_, rec) => !rec?.doctorId || rec.doctorId === doctorId,
    signIns: () => true,
  });
}

/**
 * The same log for a staff member given the Users log permission: their own hospital only. The doctors of the hospital
 * are in it with what they did there; what they did elsewhere, or for no hospital in particular, is left out.
 */
export async function loadHospitalLog(hospitalId: string, dateStr: string): Promise<UsersLog> {
  const people = await prisma.user.findMany({
    where: { OR: [
      { hospitalStaff: { hospitalId } }, { refractionist: { hospitalId } },
      { doctor: { hospitalLinks: { some: { hospitalId, active: true } } } },
    ] },
    select: { id: true, role: true },
  });
  const doctors = new Set(people.filter((u) => u.role === "DOCTOR").map((u) => u.id));
  return readDay(dateStr, {
    userIds: [...doctors, ...people.filter((u) => !doctors.has(u.id)).map((u) => u.id)], hospitals: { id: hospitalId },
    keep: (e, rec) => { const at = rec?.hospitalId ?? e.hospitalId; return at ? at === hospitalId : !doctors.has(e.userId); },
    signIns: (userId) => !doctors.has(userId),
  });
}

type RecordInfo = { doctorId: string | null; patient: ActivityPatient | null; hospitalId: string | null };

async function readDay(dateStr: string, scope: {
  userIds: string[]; mineOnly?: boolean; hospitals: Prisma.HospitalWhereInput;
  /** False for an entry the reader may not see. */
  keep: (e: Entry, rec: RecordInfo | undefined) => boolean;
  /** Whose sign ins are listed. */
  signIns: (userId: string) => boolean;
}): Promise<UsersLog> {
  const { dayStart, dayEnd } = istDayRange(dateStr);
  const { mineOnly } = scope;
  const day = { gte: dayStart, lte: dayEnd };
  const [users, entries, signIns, hospitals] = await Promise.all([
    practiceUsers(scope.userIds),
    prisma.auditLog.findMany({
      where: {
        timestamp: day, userId: { in: scope.userIds },
        ...(mineOnly ? { action: { not: SYSTEM } } : {}),
      },
      orderBy: { timestamp: "asc" }, select: ENTRY,
    }),
    prisma.userLoginHistory.findMany({
      where: { userId: { in: scope.userIds }, OR: [{ loginAt: day }, { logoutAt: day }] },
      select: { id: true, userId: true, loginAt: true, logoutAt: true, status: true },
    }),
    prisma.hospital.findMany({ where: scope.hospitals, select: { id: true, name: true } }),
  ]);
  const groups = joinEdits(entries);
  const wanted = groups.flatMap((g) => (g.edit && g.edit !== "IPD" ? [] : g.parts.map((p) => p.id)));
  const [values, records] = await Promise.all([
    wanted.length ? prisma.auditLog.findMany({ where: { id: { in: wanted } }, select: { id: true, newValue: true } }) : [],
    recordsOf([...new Set(entries.map((e) => e.entityId))]),
  ]);
  const value = new Map(values.map((v) => [v.id, v.newValue ?? undefined]));
  const who = new Map(users.map((u) => [u.id, u]));
  const hospital = new Map(hospitals.map((h) => [h.id, h.name]));

  const rows: ActivityRow[] = [];
  for (const g of groups) {
    const r = g.first;
    const rec = records.get(r.entityId);
    if (!scope.keep(r, rec)) continue;
    const u = who.get(r.userId);
    const auto = r.action === SYSTEM;
    const raw = value.get(r.id);
    let text = TEXT[`${r.entityType}|${r.action}`] ?? TEXT[r.action] ?? `${spaced(r.action)}`;
    let detail = detailOf(r, raw);
    if (g.edit === "EMR") { text = "Edited the EMR"; detail = [...new Set(g.parts.map((p) => EMR_PART[p.entityType]))].join(", "); }
    if (g.edit === "IPD") { text = "Edited the patient file"; detail = [...new Set(g.parts.map((p) => detailOf(p, value.get(p.id))))].filter(Boolean).join(", "); }
    if (g.edit === "COUNSELLING") { text = "Edited the counselling sheet"; detail = ""; }
    if (g.edit === "INVESTIGATION") { text = "Edited the investigation notes"; detail = ""; }
    let patient = rec?.patient ?? null;
    if (!patient && raw && ["Appointment", "Patient"].includes(r.entityType)) {
      // The record is gone (deleted): the name kept in the log
      try { const v = JSON.parse(raw); const name = v.patient ?? v.name; if (typeof name === "string") patient = { name, udid: typeof v.udid === "string" ? v.udid : null, uhid: null }; } catch { /* no name */ }
    }
    rows.push({
      id: r.id, at: r.timestamp.toISOString(), until: g.saves > 1 ? g.last.timestamp.toISOString() : null, saves: g.saves,
      userId: r.userId, by: auto ? "System" : u?.name ?? "", role: auto ? "Automatic" : u?.role ?? "",
      module: moduleOf(r), text, detail, patient, hospital: hospital.get(r.hospitalId ?? rec?.hospitalId ?? "") ?? null,
    });
  }
  const signOuts = new Set<string>();
  for (const s of signIns) {
    if (!scope.signIns(s.userId)) continue;
    const u = who.get(s.userId);
    const base = { until: null, saves: 1, userId: s.userId, by: u?.name ?? "", role: u?.role ?? "", module: "Sign in", detail: "", patient: null, hospital: null };
    if (s.loginAt >= dayStart && s.loginAt <= dayEnd) rows.push({ ...base, id: `${s.id}-in`, at: s.loginAt.toISOString(), text: s.status === "SUCCESS" ? "Signed in" : "Failed sign in, wrong password" });
    if (s.logoutAt && s.logoutAt >= dayStart && s.logoutAt <= dayEnd) {
      // One sign out closes every open session of that user
      const key = `${s.userId}|${Math.floor(s.logoutAt.getTime() / 1000)}`;
      if (!signOuts.has(key)) { signOuts.add(key); rows.push({ ...base, id: `${s.id}-out`, at: s.logoutAt.toISOString(), text: "Signed out" }); }
    }
  }
  rows.sort((a, b) => (b.until ?? b.at).localeCompare(a.until ?? a.at));
  return { rows, users };
}

/** Activities of the doctor on each day of a month, "yyyy-MM-dd" to count. Same joining as the day's list. */
export async function loadMyMonth(doctorUserId: string, year: number, month: number): Promise<Record<string, number>> {
  const from = istDayRange(`${year}-${String(month).padStart(2, "0")}-01`).dayStart;
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const to = istDayRange(next).dayStart;
  const when = { gte: from, lt: to };
  const [entries, signIns] = await Promise.all([
    prisma.auditLog.findMany({ where: { userId: doctorUserId, timestamp: when, action: { not: SYSTEM } }, orderBy: { timestamp: "asc" }, select: ENTRY }),
    prisma.userLoginHistory.findMany({ where: { userId: doctorUserId, OR: [{ loginAt: when }, { logoutAt: when }] }, select: { loginAt: true, logoutAt: true } }),
  ]);
  const count: Record<string, number> = {};
  const bump = (d: Date) => { const k = istTodayStr(d); count[k] = (count[k] ?? 0) + 1; };
  const byDay = new Map<string, Entry[]>();
  for (const e of entries) { const k = istTodayStr(e.timestamp); const list = byDay.get(k); if (list) list.push(e); else byDay.set(k, [e]); }
  for (const list of byDay.values()) for (const g of joinEdits(list)) bump(g.first.timestamp);
  const outs = new Set<number>();
  for (const s of signIns) {
    if (s.loginAt >= from && s.loginAt < to) bump(s.loginAt);
    const o = s.logoutAt && Math.floor(s.logoutAt.getTime() / 1000);
    if (o && s.logoutAt! >= from && s.logoutAt! < to && !outs.has(o)) { outs.add(o); bump(s.logoutAt!); }
  }
  return count;
}
