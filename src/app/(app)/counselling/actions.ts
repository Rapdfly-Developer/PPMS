"use server";

import { toDateDay } from "@/lib/ist";
import { prisma } from "@/lib/prisma";
import { requireAnyPermission } from "@/lib/rbac";
import { visitRecordScope } from "@/lib/patient-access";
import { revalidatePath } from "next/cache";
import { EYE_NEEDED, isSurgeryEye } from "@/lib/surgery-eye";
import { writeAudit } from "@/lib/audit";
import { istDateTime, istDayRange, istTodayStr } from "@/lib/ist";
import { reportsValidUntil, surgeryLine, SUPERSEDED } from "@/lib/counselling";
import { INV_CATALOG } from "@/lib/investigation-catalog";
import { parseExtraResults } from "@/lib/investigation-extra-results";
import { saveDrugAllergy, syncConsentsToIpd, syncImplantName, syncImplantToIpd, syncSurgeryDate } from "@/lib/care-sync";
import { parseCounsellingImplant } from "@/lib/counselling-sheets";
import { checkOwnPassword, keepLockedConsents, withUnlock } from "@/lib/consent-lock";
import { drName } from "@/lib/doctor-name";

type Result = { error?: string };

/** The counselling visit, scoped to the user's doctor / hospital, with its record. */
async function loadVisit(visitId: string, ...permissions: string[]) {
  const user = await requireAnyPermission(...permissions);
  const scope = await visitRecordScope(user);
  if (!scope) throw new Error("Forbidden");
  const visit = await prisma.visit.findFirst({
    where: { id: visitId, ...scope, surgeryAdvised: true, finalizedAt: { not: null }, advisedSurgeryName: { not: null } },
    include: {
      counsellingRecord: true,
      // Reports replaced by a retake stay in the history but no longer count here
      investigationOrders: { where: { status: { not: SUPERSEDED } }, select: { id: true, testName: true, category: true, laterality: true, notes: true, priority: true, resultRef: true, resultAt: true, updatedAt: true } },
    },
  });
  if (!visit) throw new Error("Counselling record not found");
  return { user, visit, rec: visit.counsellingRecord };
}

function refresh(visitId: string) {
  revalidatePath("/counselling");
  revalidatePath(`/counselling/${visitId}`);
  revalidatePath("/emr/[udid]", "page");
  // Reports, implant and consents are shared with the patient page and IPD
  revalidatePath("/patients/[udid]", "page");
  revalidatePath("/ipd", "layout");
  revalidatePath("/ot", "layout");
}

/** "YYYY-MM-DD" (IST) → start of that IST day; "" → null. */
function dayFromStr(s: string | null | undefined): Date | null {
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error("Invalid date");
  return istDayRange(s).dayStart;
}

/** True when the date falls before today (IST). */
function isPastDay(d: Date): boolean {
  return istTodayStr(d) < istTodayStr();
}

/** Oldest uploaded report on the visit, or null when none are uploaded yet. */
function oldestReportAt(orders: { resultRef: string | null; resultAt: Date | null; updatedAt: Date }[]): Date | null {
  const times = orders.filter((o) => o.resultRef).map((o) => (o.resultAt ?? o.updatedAt).getTime());
  return times.length ? new Date(Math.min(...times)) : null;
}

// ── Signed consent lock ─────────────────────────────────────────────────────

/** Unlock a signed consent: needs the user's own login password; logged. */
export async function unlockCounsellingConsent(visitId: string, consentId: string, password: string): Promise<Result & { unfrozen?: { by: string; at: string } }> {
  const { user, rec } = await loadVisit(visitId, "counselling.edit");
  if (!(await checkOwnPassword(user.id, password))) return { error: "Wrong password." };
  return setConsentLock(user, visitId, rec?.consents ?? null, consentId, { by: user.role === "DOCTOR" ? drName(user.name) : user.name ?? user.username ?? "User", at: new Date().toISOString() });
}

/** Lock a signed consent again (no password needed). */
export async function lockCounsellingConsent(visitId: string, consentId: string): Promise<Result & { unfrozen?: { by: string; at: string } }> {
  const { user, rec } = await loadVisit(visitId, "counselling.edit");
  return setConsentLock(user, visitId, rec?.consents ?? null, consentId, undefined);
}

async function setConsentLock(user: { id: string }, visitId: string, before: string | null, consentId: string, unfrozen: { by: string; at: string } | undefined): Promise<Result & { unfrozen?: { by: string; at: string } }> {
  if (!before) return { error: "Save the consents first." };
  const next = withUnlock(before, consentId, unfrozen);
  if (!next.items.some((i) => i.id === consentId)) return { error: "Consent not found." };
  await prisma.counsellingRecord.update({ where: { visitId }, data: { consents: JSON.stringify(next) } });
  await writeAudit(user.id, "CounsellingRecord", visitId, unfrozen ? "CONSENT_UNLOCKED" : "CONSENT_LOCKED", { consentId });
  await syncConsentsToIpd(visitId, before, next);
  refresh(visitId);
  return { unfrozen };
}

/** Implant details as values, so a sheet saved for the first time with nothing entered is not taken as a change. */
const implantValues = (json: string | null) => JSON.stringify(parseCounsellingImplant(json));

// ── Checklist A–D (frozen once Fit for surgery) ─────────────────────────────

export async function saveCounsellingDetails(visitId: string, data: {
  implant?: string;
  dateOfSurgery?: string | null;
  paymentMode?: string | null;
  paymentType?: string | null;
  schemeName?: string;
  policyNumber?: string;
  estimateAmount?: number | null;
  /** Drug allergy: saved into this visit's EMR (General Examination). */
  allergies?: string;
  nkda?: boolean;
  /** Split of the estimate (non-Self types). */
  outOfPocketAmount?: number | null;
  coveredAmount?: number | null;
  /** Sheets (JSON). Implant details freeze at Fit; consents and education stay editable until Eligible. */
  implantDetails?: unknown;
  consents?: unknown;
  education?: unknown;
  /** Insurance / scheme / letter files: [{ ref, name, at }] */
  paymentDocs?: { ref: string; name: string; at: string }[];
}): Promise<Result> {
  const { user, visit, rec } = await loadVisit(visitId, "counselling.edit");
  // Nothing is frozen: every field can be changed at every stage.
  // A past date can't be set; an unchanged earlier date doesn't block saving the other fields.
  const currentDate = rec?.dateOfSurgery ?? visit.advisedSurgeryDate;
  const nextDate = data.dateOfSurgery === undefined ? undefined : dayFromStr(data.dateOfSurgery);
  const dateChanged = nextDate !== undefined && (currentDate ? istTodayStr(currentDate) : null) !== (nextDate ? istTodayStr(nextDate) : null);
  if (nextDate && dateChanged && isPastDay(nextDate)) return { error: "The surgery date can't be in the past." };
  // After Fit the date must stay set and within the reports' 1-month validity.
  if (rec?.fitForSurgery && dateChanged) {
    if (!nextDate) return { error: "The surgery date is required after Proceed for eligibility." };
    if (rec.reportsValidUntil && nextDate > rec.reportsValidUntil) {
      return { error: `The reports are valid only till ${toDateDay(rec.reportsValidUntil, "en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}. Pick a date on or before it, or reopen counselling to redo the reports.` };
    }
  }

  const patch: Record<string, unknown> = {};
  if (data.dateOfSurgery !== undefined) patch.dateOfSurgery = dayFromStr(data.dateOfSurgery);
  if (data.implant !== undefined) patch.implant = data.implant.trim() || null;
  if (data.paymentMode !== undefined) patch.paymentMode = data.paymentMode || null;
  if (data.paymentType !== undefined) patch.paymentType = data.paymentType || null;
  if (data.schemeName !== undefined) patch.schemeName = data.schemeName.trim() || null;
  if (data.policyNumber !== undefined) patch.policyNumber = data.policyNumber.trim() || null;
  if (data.estimateAmount !== undefined) {
    if (data.estimateAmount !== null && !(data.estimateAmount >= 0)) return { error: "Invalid estimate amount." };
    patch.estimateAmount = data.estimateAmount;
  }
  for (const k of ["outOfPocketAmount", "coveredAmount"] as const) {
    const v = data[k];
    if (v === undefined) continue;
    if (v !== null && !(v >= 0)) return { error: "Invalid amount." };
    patch[k] = v;
  }
  const sheet = (x: unknown): string | null => {
    const json = JSON.stringify(x ?? {});
    return json.length > 200_000 ? null : json;
  };
  if (data.implantDetails !== undefined) {
    const s = sheet(data.implantDetails);
    if (s === null) return { error: "The implant details are too large." };
    patch.implantDetails = s;
  }
  if (data.consents !== undefined) {
    // Signed (locked) consents stay as stored until unlocked with a password
    data.consents = keepLockedConsents(rec?.consents ?? null, data.consents);
    const s = sheet(data.consents);
    if (s === null) return { error: "The consents are too large." };
    patch.consents = s;
  }
  if (data.paymentDocs !== undefined) {
    const docs = Array.isArray(data.paymentDocs) ? data.paymentDocs.filter((d) => d && typeof d.ref === "string" && typeof d.name === "string" && typeof d.at === "string").slice(0, 30) : [];
    patch.paymentDocs = JSON.stringify(docs.map((d) => ({ ref: d.ref, name: d.name.slice(0, 200), at: d.at })));
  }
  if (data.education !== undefined) {
    const s = sheet(data.education);
    if (s === null) return { error: "The education & diet sheet is too large." };
    patch.education = s;
  }

  // The signed visit keeps the date the doctor wrote; Counselling's date is
  // stored here and shown beside it as "Rescheduled to …".
  await prisma.counsellingRecord.upsert({
    where: { visitId },
    create: { visitId, status: "PENDING", ...patch },
    update: patch,
  });
  // The sheets are logged as "updated", not copied whole into the audit log
  const logged = Object.fromEntries(Object.entries(patch).map(([k, x]) => [k, ["implantDetails", "consents", "education", "paymentDocs"].includes(k) ? "updated" : x]));
  await writeAudit(user.id, "CounsellingRecord", visitId, "UPDATE", logged);
  if (dateChanged) {
    await writeAudit(user.id, "CounsellingRecord", visitId, "DATE_CHANGED", { from: currentDate, to: nextDate });
    await syncSurgeryDate(visitId, nextDate);
  }
  // Consents changed here are carried into the IPD file made from this counselling
  if (data.consents !== undefined) await syncConsentsToIpd(visitId, rec?.consents ?? null, data.consents);
  // Drug allergy entered in Counselling goes into the EMR allergies of this
  // visit and of the patient's latest visit, so the EMR and IPD show the same
  if (data.allergies !== undefined || data.nkda !== undefined) {
    const scope = await visitRecordScope(user);
    if (scope) {
      await saveDrugAllergy({
        userId: user.id, patientId: visit.patientId, scope, visitIds: [visitId],
        allergies: data.allergies ?? "", nkda: !!data.nkda, action: "ALLERGIES_UPDATED_FROM_COUNSELLING", detail: { counsellingVisitId: visitId },
      });
    }
  }
  // Type of Implant is the EMR's advised implant too, and the IPD file's implant
  if (patch.implant !== undefined && (patch.implant ?? null) !== (rec?.implant ?? null)) {
    await syncImplantName(visitId, (patch.implant as string | null) ?? null, "COUNSELLING");
  }
  // Implant details carried into the IPD Implant form
  if (data.implantDetails !== undefined && implantValues(patch.implantDetails as string) !== implantValues(rec?.implantDetails ?? null)) await syncImplantToIpd(visitId, data.implantDetails);
  refresh(visitId);
  return {};
}

// ── E. Fit for surgery ──────────────────────────────────────────────────────

export async function markFitForSurgery(visitId: string): Promise<Result & { validUntil?: string | null }> {
  const { user, visit, rec } = await loadVisit(visitId, "counselling.fit");
  if (rec?.fitForSurgery) return { error: "Already marked to proceed for eligibility." };
  if (!isSurgeryEye(visit.advisedSurgeryEye)) return { error: EYE_NEEDED };
  const dateOfSurgery = rec?.dateOfSurgery ?? visit.advisedSurgeryDate;
  if (!rec || !dateOfSurgery) return { error: "Set the tentative date of surgery first." };
  if (isPastDay(dateOfSurgery)) return { error: "The surgery date is in the past. Set a new tentative date first." };

  const pending = visit.investigationOrders.filter((o) => !o.resultRef);
  if (pending.length > 0) {
    return { error: `Reports pending for: ${pending.map((o) => o.testName).join(", ")}.` };
  }

  const oldest = oldestReportAt(visit.investigationOrders);
  const validUntil = oldest ? reportsValidUntil(oldest) : null;
  if (validUntil && dateOfSurgery > validUntil) {
    return { error: "Surgery date is more than 1 month after the oldest report. Reports would expire; change the date or redo the reports." };
  }

  const now = new Date();
  await prisma.counsellingRecord.update({
    where: { visitId },
    data: {
      fitForSurgery: true,
      status: "PARTIAL",
      doctorDecision: "FIT_FOR_SURGERY",
      dateOfSurgery,
      doctorReviewedAt: now,
      fitByName: user.name,
      reportsValidUntil: validUntil,
      surgeryDeferred: false,
    },
  });
  await writeAudit(user.id, "CounsellingRecord", visitId, "FIT_FOR_SURGERY", { validUntil });
  refresh(visitId);
  return { validUntil: validUntil?.toISOString() ?? null };
}

/** Reports expired before surgery — unfreeze so the process can be redone. */
export async function reopenCounselling(visitId: string): Promise<Result> {
  const { user, rec } = await loadVisit(visitId, "counselling.fit");
  if (!rec?.fitForSurgery || rec.eligibleForSurgery) return { error: "Nothing to reopen." };
  await prisma.counsellingRecord.update({
    where: { visitId },
    data: { fitForSurgery: false, status: "PENDING", doctorDecision: null, reportsValidUntil: null, fitByName: null, doctorReviewedAt: null },
  });
  await writeAudit(user.id, "CounsellingRecord", visitId, "REOPEN", {});
  refresh(visitId);
  return {};
}

/**
 * Undo Fit for Surgery: back to Pending, reports validity cleared, an upcoming
 * pre-op appointment cancelled. The advance stays recorded. Not allowed once
 * the patient has been admitted to IPD from this counselling.
 */
export async function revertFitForSurgery(visitId: string): Promise<Result> {
  const { user, rec } = await loadVisit(visitId, "counselling.fit");
  if (!rec?.fitForSurgery && !rec?.eligibleForSurgery) return { error: "Not marked to proceed for eligibility." };
  const admitted = await prisma.ipdAdmission.findFirst({ where: { counsellingVisitId: visitId }, select: { id: true } });
  if (admitted) return { error: "The patient is already admitted to IPD from this counselling, so Proceed for eligibility can't be reverted." };

  await prisma.counsellingRecord.update({
    where: { visitId },
    data: {
      fitForSurgery: false, eligibleForSurgery: false, status: "PENDING", doctorDecision: null,
      reportsValidUntil: null, fitByName: null, doctorReviewedAt: null,
    },
  });
  await writeAudit(user.id, "CounsellingRecord", visitId, "FIT_REVERTED", {});
  // Not ready any more: drop an upcoming pre-op appointment
  const r = await savePreOp(visitId, rec.preOpTime ?? "");
  if (r.error) return r;
  refresh(visitId);
  return {};
}

// ── F. Doctor not satisfied: add investigations / postpone ──────────────────

/** EMR investigation category for a test, from the catalog group it belongs to (custom tests → Pre-op & Lab). */
function emrCategory(testName: string): string {
  const group = Object.entries(INV_CATALOG).find(([, items]) => items.some((i) => i.name.toLowerCase() === testName.toLowerCase()))?.[0];
  return !group || group === "Pre-op Labs" || group === "Microbiology" ? "Pre-op & Lab" : "Imaging & Functional Tests";
}

export async function addCounsellingInvestigations(visitId: string, tests: string[], inViewOf: string): Promise<Result> {
  const { user, visit, rec } = await loadVisit(visitId, "counselling.addInvestigations");
  if (rec?.fitForSurgery || rec?.eligibleForSurgery) return { error: "Already marked to proceed for eligibility." };

  const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
  const existing = new Set(visit.investigationOrders.map((o) => norm(o.testName)));
  const names = [...new Set(tests.map((t) => t.trim()).filter(Boolean))].filter((t) => !existing.has(norm(t)));
  if (names.length === 0) return { error: "Enter at least one new investigation." };

  const note = inViewOf.trim() || null;
  await prisma.$transaction([
    prisma.investigationOrder.createMany({
      data: names.map((testName) => ({ visitId, category: emrCategory(testName), testName, priority: "ROUTINE", notes: note })),
    }),
    prisma.counsellingRecord.upsert({
      where: { visitId },
      create: { visitId, status: "PENDING", additionalInvestigations: true, investigationDetails: note, doctorDecision: "INVESTIGATIONS_REQUIRED", doctorDecisionNotes: note },
      update: { additionalInvestigations: true, investigationDetails: note, doctorDecision: "INVESTIGATIONS_REQUIRED", doctorDecisionNotes: note },
    }),
  ]);
  await writeAudit(user.id, "CounsellingRecord", visitId, "ADD_INVESTIGATIONS", { names, inViewOf: note });
  refresh(visitId);
  return {};
}

export async function postponeSurgery(visitId: string, data: { until: string | null; indefinitely: boolean; reason: string }): Promise<Result> {
  const { user, rec } = await loadVisit(visitId, "counselling.fit");
  if (rec?.eligibleForSurgery) return { error: "Counselling is already complete." };
  // Per the requirements this is the doctor's option at review, before Fit for surgery.
  if (rec?.fitForSurgery) return { error: "Date not confirmed is chosen at the doctor's review, before Proceed for eligibility." };
  if (!data.indefinitely && !data.until) return { error: "Pick an expected date or choose Not decided yet." };
  if (!data.indefinitely && data.until && isPastDay(dayFromStr(data.until)!)) return { error: "The expected date can't be in the past." };
  if (!data.reason.trim()) return { error: "Enter the reason the date is not confirmed." };

  const patch = {
    surgeryDeferred: true,
    status: "POSTPONED",
    doctorDecision: "DEFERRED",
    postponedIndefinitely: data.indefinitely,
    postponedUntil: data.indefinitely ? null : dayFromStr(data.until),
    deferralNotes: data.reason.trim(),
    postponedAt: new Date(),
  };
  await prisma.counsellingRecord.upsert({ where: { visitId }, create: { visitId, ...patch }, update: patch });
  await writeAudit(user.id, "CounsellingRecord", visitId, "POSTPONE", patch);
  refresh(visitId);
  return {};
}

export async function resumeCounselling(visitId: string): Promise<Result> {
  const { user, rec } = await loadVisit(visitId, "counselling.fit");
  if (!rec?.surgeryDeferred) return { error: "The surgery date is already confirmed." };
  await prisma.counsellingRecord.update({
    where: { visitId },
    data: { surgeryDeferred: false, status: rec.fitForSurgery ? "PARTIAL" : "PENDING", doctorDecision: rec.fitForSurgery ? "FIT_FOR_SURGERY" : null },
  });
  await writeAudit(user.id, "CounsellingRecord", visitId, "RESUME", {});
  refresh(visitId);
  return {};
}

// ── G. Advance payment (after Fit for surgery) ──────────────────────────────

export async function saveAdvance(visitId: string, data: { advancePaid: number | null; advanceReceived: boolean; plannedAdmitDate?: string | null; plannedAdmitTime?: string | null }): Promise<Result> {
  const { user, rec } = await loadVisit(visitId, "counselling.edit");
  if (!rec?.fitForSurgery) return { error: "Advance is recorded after Proceed for eligibility." };
  if (rec.reportsValidUntil && rec.reportsValidUntil < new Date()) return { error: "Reports have expired. Reopen counselling first." };
  if (data.advancePaid !== null && !(data.advancePaid >= 0)) return { error: "Invalid advance amount." };

  // The admission date and time are only noted here (the IPD workflow never reads them)
  const date = data.plannedAdmitDate ?? null;
  const time = data.plannedAdmitTime ?? null;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Invalid admission date." };
  if (time && !/^\d{2}:\d{2}$/.test(time)) return { error: "Invalid admission time." };
  const patch = { advancePaid: data.advancePaid, advanceReceived: data.advanceReceived, plannedAdmitDate: date || null, plannedAdmitTime: time || null };
  await prisma.counsellingRecord.update({ where: { visitId }, data: patch });
  await writeAudit(user.id, "CounsellingRecord", visitId, "ADVANCE", patch);
  refresh(visitId);
  return {};
}

// ── Pre-op appointment: booked by Save once the patient is Fit with the advance ──

const MOVABLE = ["REQUESTED", "CONFIRMED"];

/**
 * Store the pre-op time and keep the pre-op appointment in step: booked on the
 * surgery date at that time once the patient is Fit and the advance is
 * recorded; moved when the date or time changes; cancelled (if still ahead)
 * when the patient is no longer ready.
 */
export async function savePreOp(visitId: string, time: string): Promise<Result> {
  const { user, visit, rec } = await loadVisit(visitId, "counselling.edit");
  if (!rec) return {};
  const t = time.trim();
  if (t && !/^\d{2}:\d{2}$/.test(t)) return { error: "Enter the pre-op time." };
  if ((rec.preOpTime ?? "") !== t) await prisma.counsellingRecord.update({ where: { visitId }, data: { preOpTime: t || null } });

  const existing = rec.preOpAppointmentId
    ? await prisma.appointment.findUnique({ where: { id: rec.preOpAppointmentId }, select: { id: true, dateTime: true, status: true } })
    : null;
  const today = istTodayStr();
  const active = existing && MOVABLE.includes(existing.status) && istTodayStr(existing.dateTime) >= today ? existing : null;

  const advance = rec.advanceReceived || Number(rec.advancePaid ?? 0) > 0;
  const expired = !!rec.reportsValidUntil && rec.reportsValidUntil < new Date();
  const dateStr = rec.dateOfSurgery ? istTodayStr(rec.dateOfSurgery) : "";
  const ready = rec.fitForSurgery && advance && !rec.surgeryDeferred && !expired && !!dateStr && dateStr >= today && !!t;

  if (!ready) {
    // Not ready any more (Fit cleared, advance removed, date pending): drop an upcoming pre-op
    if (active && !(rec.fitForSurgery && advance && !rec.surgeryDeferred && t)) {
      await prisma.$transaction([
        prisma.appointment.update({ where: { id: active.id }, data: { status: "CANCELLED" } }),
        prisma.counsellingRecord.update({ where: { visitId }, data: { preOpAppointmentId: null } }),
      ]);
      await writeAudit(user.id, "CounsellingRecord", visitId, "PRE_OP_CANCELLED", { appointmentId: active.id });
      revalidatePath("/appointments");
    }
    refresh(visitId);
    return {};
  }

  const dateTime = istDateTime(dateStr, t);
  if (active && active.dateTime.getTime() === dateTime.getTime()) return {};

  const clash = await prisma.appointment.findFirst({
    where: {
      doctorId: visit.doctorId, hospitalId: visit.hospitalId, dateTime, status: { notIn: ["CANCELLED", "NO_SHOW"] },
      ...(active ? { id: { not: active.id } } : {}),
    },
    select: { id: true },
  });
  if (clash) return { error: "Saved, but the pre-op time is already booked for the doctor. Pick another time and Save again." };

  // No auto-generated notes: they would show as the chief complaint
  if (active) {
    await prisma.appointment.update({ where: { id: active.id }, data: { dateTime } });
    await writeAudit(user.id, "CounsellingRecord", visitId, "PRE_OP_MOVED", { from: active.dateTime, to: dateTime });
  } else {
    await prisma.$transaction(async (tx) => {
      const appt = await tx.appointment.create({
        data: {
          patientId: visit.patientId, doctorId: visit.doctorId, hospitalId: visit.hospitalId,
          dateTime, visitType: "Pre-op", status: "CONFIRMED", isWalkIn: false,
        },
      });
      await tx.counsellingRecord.update({ where: { visitId }, data: { preOpAppointmentId: appt.id } });
    });
    await writeAudit(user.id, "CounsellingRecord", visitId, "PRE_OP_BOOKED", { dateTime });
  }
  refresh(visitId);
  revalidatePath("/appointments");
  return {};
}

// ── Reports uploaded from the counselling screen ───────────────────────────

const REPORT_PERMS = ["counselling.reports", "emr.edit", "emr.labReports.upload", "emr.labReports.edit", "investigations.edit"];

type OrderRow = NonNullable<Awaited<ReturnType<typeof prisma.investigationOrder.findFirst>>>;

/** Any of this patient's orders (from any visit) whose report can be changed here. */
async function editableOrder(visitId: string, orderId: string): Promise<{ error: string } | { user: { id: string }; order: OrderRow }> {
  const { user, visit } = await loadVisit(visitId, ...REPORT_PERMS);
  const order = await prisma.investigationOrder.findFirst({ where: { id: orderId, visit: { patientId: visit.patientId }, status: { not: SUPERSEDED } } });
  if (!order) return { error: "Order not found." };
  return { user, order };
}

/** Upload or re-upload the report (replaces the current file). */
export async function attachCounsellingReport(visitId: string, orderId: string, resultRef: string): Promise<Result> {
  const r = await editableOrder(visitId, orderId);
  if ("error" in r) return { error: r.error };
  await prisma.investigationOrder.update({
    where: { id: orderId },
    data: { resultRef, resultAt: new Date(), status: "RESULT_AVAILABLE" },
  });
  await writeAudit(r.user.id, "InvestigationOrder", orderId, "RESULT_ATTACHED", { resultRef });
  refresh(visitId);
  return {};
}

/** "Add more": attach a further report file. */
export async function addCounsellingExtraReport(visitId: string, orderId: string, resultRef: string): Promise<Result> {
  const r = await editableOrder(visitId, orderId);
  if ("error" in r) return { error: r.error };
  if (!r.order.resultRef) {
    await prisma.investigationOrder.update({ where: { id: orderId }, data: { resultRef, resultAt: new Date(), status: "RESULT_AVAILABLE" } });
    await writeAudit(r.user.id, "InvestigationOrder", orderId, "RESULT_ATTACHED", { resultRef });
  } else {
    const extras = [...parseExtraResults(r.order.extraResultRefs), { ref: resultRef, at: new Date().toISOString() }];
    await prisma.investigationOrder.update({ where: { id: orderId }, data: { extraResultRefs: JSON.stringify(extras) } });
    await writeAudit(r.user.id, "InvestigationOrder", orderId, "RESULT_ADDED", { resultRef });
  }
  refresh(visitId);
  return {};
}

/** Remove the uploaded report; with more files attached, the next one takes its place. */
export async function removeCounsellingReport(visitId: string, orderId: string): Promise<Result> {
  const r = await editableOrder(visitId, orderId);
  if ("error" in r) return { error: r.error };
  const [next, ...rest] = parseExtraResults(r.order.extraResultRefs);
  await prisma.investigationOrder.update({
    where: { id: orderId },
    data: next
      ? { resultRef: next.ref, resultAt: new Date(next.at), extraResultRefs: rest.length ? JSON.stringify(rest) : null }
      : { resultRef: null, resultAt: null, status: "PENDING" },
  });
  await writeAudit(r.user.id, "InvestigationOrder", orderId, "RESULT_REMOVED", {});
  refresh(visitId);
  return {};
}

/** Remove one file that was added with "Add more". */
export async function removeCounsellingExtraReport(visitId: string, orderId: string, resultRef: string): Promise<Result> {
  const r = await editableOrder(visitId, orderId);
  if ("error" in r) return { error: r.error };
  const extras = parseExtraResults(r.order.extraResultRefs).filter((x) => x.ref !== resultRef);
  await prisma.investigationOrder.update({ where: { id: orderId }, data: { extraResultRefs: extras.length ? JSON.stringify(extras) : null } });
  await writeAudit(r.user.id, "InvestigationOrder", orderId, "EXTRA_RESULT_REMOVED", { resultRef });
  refresh(visitId);
  return {};
}

// ── No show: a new tentative date ──────────────────────────────────────────

/**
 * Give a No Show patient (tentative date passed, counselling not complete) a
 * new date. "retake" sends them back to Pending: Fit is cleared and the tests
 * that have reports are ordered again; the old reports stay in the history.
 * Without it they keep their stage (Partial stays Partial while the reports
 * are still valid for the new date).
 */
export async function rescheduleNoShow(visitId: string, date: string, retake: boolean): Promise<Result> {
  const { user, visit, rec } = await loadVisit(visitId, "counselling.edit");
  if (!rec) return { error: "Counselling record not found." };
  if (rec.eligibleForSurgery) return { error: "Counselling is finalized (proceed for surgery)." };
  const next = dayFromStr(date);
  if (!next) return { error: "Pick the new tentative date." };
  if (isPastDay(next)) return { error: "The surgery date can't be in the past." };
  const from = rec.dateOfSurgery ?? visit.advisedSurgeryDate;

  if (!retake) {
    if (rec.fitForSurgery && rec.reportsValidUntil && next > rec.reportsValidUntil) {
      return { error: "The reports are no longer valid for this date. Move the patient to Pending so the investigations are taken again." };
    }
    await prisma.counsellingRecord.update({ where: { visitId }, data: { dateOfSurgery: next } });
    await writeAudit(user.id, "CounsellingRecord", visitId, "DATE_CHANGED", { from, to: next, noShow: true });
    await syncSurgeryDate(visitId, next);
    refresh(visitId);
    return {};
  }

  const reported = visit.investigationOrders.filter((o) => o.resultRef);
  await prisma.$transaction([
    prisma.investigationOrder.updateMany({ where: { id: { in: reported.map((o) => o.id) } }, data: { status: SUPERSEDED } }),
    prisma.investigationOrder.createMany({
      data: reported.map((o) => ({ visitId, category: o.category, testName: o.testName, priority: o.priority, laterality: o.laterality, notes: o.notes })),
    }),
    prisma.counsellingRecord.update({
      where: { visitId },
      data: {
        dateOfSurgery: next,
        fitForSurgery: false, status: "PENDING", doctorDecision: null, reportsValidUntil: null, fitByName: null, doctorReviewedAt: null,
      },
    }),
  ]);
  await syncSurgeryDate(visitId, next);
  await writeAudit(user.id, "CounsellingRecord", visitId, "NO_SHOW_RETAKE", { from, to: next, retaken: reported.map((o) => o.testName) });
  refresh(visitId);
  return {};
}

// ── H. Proceed for eligibility → auto-book Pre-op appointment ──────────────────

export async function markEligibleForSurgery(visitId: string, time: string, notes: string): Promise<Result> {
  const { user, visit, rec } = await loadVisit(visitId, "counselling.eligible");
  if (!rec?.fitForSurgery) return { error: "Mark Proceed for eligibility first." };
  if (rec.eligibleForSurgery) return { error: "Already proceed for surgery." };
  if (!isSurgeryEye(visit.advisedSurgeryEye)) return { error: EYE_NEEDED };
  if (rec.surgeryDeferred) return { error: "Surgery date is not confirmed. Resume counselling first." };
  if (!rec.advanceReceived && !(Number(rec.advancePaid ?? 0) > 0)) return { error: "Record the advance payment first." };
  if (!rec.dateOfSurgery) return { error: "Date of surgery is missing." };
  if (!/^\d{2}:\d{2}$/.test(time)) return { error: "Enter the pre-op appointment time." };

  const dateStr = istTodayStr(rec.dateOfSurgery);
  if (dateStr < istTodayStr()) return { error: "Date of surgery is in the past. Reopen counselling to change it." };
  if (rec.reportsValidUntil && rec.dateOfSurgery > rec.reportsValidUntil) {
    return { error: "Reports have expired for this surgery date. Reopen counselling and redo the reports." };
  }

  const dateTime = istDateTime(dateStr, time);
  const clash = await prisma.appointment.findFirst({
    where: { doctorId: visit.doctorId, hospitalId: visit.hospitalId, dateTime, status: { notIn: ["CANCELLED", "NO_SHOW"] } },
    select: { id: true },
  });
  if (clash) return { error: "That time is already booked. Pick another time." };

  const surgery = surgeryLine(visit);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const appt = await tx.appointment.create({
      data: {
        patientId: visit.patientId,
        doctorId: visit.doctorId,
        hospitalId: visit.hospitalId,
        dateTime,
        visitType: "Pre-op",
        status: "CONFIRMED",
        isWalkIn: false,
        // Only what staff typed; no auto-generated text (it would show as the chief complaint)
        notes: notes.trim() || null,
      },
    });
    await tx.counsellingRecord.update({
      where: { visitId },
      data: {
        eligibleForSurgery: true,
        status: "COMPLETED",
        doctorDecision: "FIT_FOR_SURGERY",
        confirmedAt: now,
        eligibleByName: user.name,
        preOpAppointmentId: appt.id,
      },
    });
  });

  await writeAudit(user.id, "CounsellingRecord", visitId, "ELIGIBLE_FOR_SURGERY", { dateTime, surgery, implant: rec.implant });
  refresh(visitId);
  revalidatePath("/appointments");
  return {};
}
