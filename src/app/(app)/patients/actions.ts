"use server";

import { prisma } from "@/lib/prisma";
import { requireAnyPermission, requireRole, requirePermission, requireUser, userCan, scopeDoctorId } from "@/lib/rbac";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { writeAudit } from "@/lib/audit";
import Anthropic from "@anthropic-ai/sdk";
import { formatComplaintDisplay } from "@/lib/appointment-cc";
import { istTodayRange, istTodayStr } from "@/lib/ist";
import { patientRecordScope, visitRecordScope } from "@/lib/patient-access";
import { getStaffHospitalId } from "@/lib/booking-scope";
import { getNoShowRegistry, noShowScopeFor } from "@/lib/noShowRegistry";
import { isAppointmentSessionClosed, isAppointmentSessionOver } from "@/lib/sessionClose";
import { PRESCRIBABLE_REFRACTION_METHOD } from "@/lib/constants";
import { admissionTypeText } from "@/lib/ipd";
import { getCounsellingActivity } from "@/lib/counselling-activity";
import { withDoctorTitles } from "@/lib/doctor-titles";
import { surgeryLine } from "@/lib/counselling";

// ── Undo Dispense ────────────────────────────────────────────────────────────

export type UndoDispenseResult =
  | { ok: true; visitId: string; udid: string }
  | { ok: false; error: string };

export async function undoDispense(appointmentId: string): Promise<UndoDispenseResult> {
  const user = await requireRole("DOCTOR");
  const doctorId = scopeDoctorId(user);

  const appt = await prisma.appointment.findFirst({
    where: {
      id: appointmentId,
      doctorId,
      status: "DISPENSED",
      consultationStatus: "FINALIZED",
    },
    select: {
      id: true,
      doctorId: true,
      hospitalId: true,
      dateTime: true,
      visit: {
        select: {
          id: true,
          status: true,
          finalizedBy: true,
          patient: { select: { udid: true } },
        },
      },
    },
  });

  if (!appt) return { ok: false, error: "Appointment not found or not a finalized dispense." };
  // The doctor marked this session's remaining patients incomplete: nobody goes back to its queue
  if (await isAppointmentSessionClosed(appt)) {
    return { ok: false, error: "This session was closed (marked incomplete), so the patient can no longer be returned to the queue." };
  }
  if (await isAppointmentSessionOver(appt)) {
    return { ok: false, error: "This session has ended, so the patient can no longer be returned to the queue." };
  }
  const visit = appt.visit;
  if (!visit) return { ok: false, error: "No linked visit found for this appointment." };
  if (visit.status !== "CLOSED") return { ok: false, error: "Visit is not closed." };
  if (visit.finalizedBy?.startsWith("SYSTEM")) {
    return { ok: false, error: "Auto-closed visits cannot be reopened via Undo." };
  }
  const udid = visit.patient?.udid;
  if (!udid) return { ok: false, error: "Patient record not found." };

  await prisma.$transaction([
    prisma.appointment.update({
      where: { id: appointmentId },
      data: {
        status: "CONFIRMED",
        consultationStatus: null,
        completedAt: null,
        completedBy: null,
        partialDispenseReason: null,
        partialDispenseAt: null,
        partialDispenseEndedAt: null,
        partialDispenseEndedBy: null,
      },
    }),
    prisma.visit.update({
      where: { id: visit.id },
      data: {
        status: "IN_PROGRESS",
        finalizedAt: null,
        finalizedBy: null,
      },
    }),
  ]);

  await writeAudit(
    user.id,
    "appointment",
    appointmentId,
    "UNDO_DISPENSE",
    { appointmentStatus: "CONFIRMED", visitStatus: "IN_PROGRESS", visitId: visit.id, timing: "preserved" },
    {
      oldValue: { appointmentStatus: "DISPENSED", visitStatus: visit.status },
      userName: user.name,
      moduleName: "patients",
      actionType: "UPDATE",
    },
  );

  revalidatePath("/patients");
  revalidatePath("/opd");
  revalidatePath("/dashboard");
  revalidatePath("/appointments");
  revalidatePath(`/patients/${udid}`);
  revalidatePath(`/emr/${udid}`);

  return { ok: true, visitId: visit.id, udid };
}

// ── Patient History Timeline ─────────────────────────────────────────────────

export type TimelineEventType =
  | "CONSULTATION"
  | "INVESTIGATION"
  | "SURGERY"
  | "BILLING"
  | "TRANSFER"
  | "EXTERNAL"
  | "COUNSELLING"
  | "IPD";

export type TimelineEvent = {
  id: string;
  type: TimelineEventType;
  date: string; // ISO
  title: string;
  hospitalName?: string | null;
  doctorName?: string | null;
  searchText: string; // flat lowercased string for search
  detail: {
    // CONSULTATION
    visitStatus?: string;
    /** Completed consultation — the doctor clicked Finalize & Sign (same rule as Total Visits). */
    completed?: boolean;
    visitType?: string;
    complaint?: string | null;
    bp?: string | null;
    pulse?: string | null;
    diagnoses?: { description: string; icd10Code: string; laterality?: string | null; provisional: boolean; status: string }[];
    medications?: { drugName: string; dosage?: string | null; frequency?: string | null; duration?: string | null }[];
    // CONSULTATION — timestamp trail
    isWalkIn?: boolean;
    bookedAt?: string | null;           // Appointment.createdAt
    scheduledAt?: string | null;        // Appointment.dateTime
    arrivedAt?: string | null;          // Appointment.arrivedAt
    seenAt?: string | null;             // Visit.consultationStartedAt
    consultationCompletedAt?: string | null;
    refractionStartedAt?: string | null;
    refractionCompletedAt?: string | null;
    refractionPassedOverAt?: string | null;
    partialDispenseAt?: string | null;  // Appointment.partialDispenseAt
    partialDispenseEndedAt?: string | null; // left Partial Dispense
    partialDispenseEndedBy?: string | null; // QUEUE | FINALIZED
    finalizedAt?: string | null;        // Visit.finalizedAt (dispensed)
    // INVESTIGATION
    orders?: { id: string; testName: string; category: string; status: string; laterality?: string | null; priority: string; resultRef?: string | null; orderedAt?: string | null; reportUpdatedAt?: string | null }[];
    // SURGERY
    surgeryType?: string;
    surgeryDate?: string;
    rightEye?: boolean;
    leftEye?: boolean;
    anaesthesiaType?: string;
    // BILLING
    billSummary?: string;
    // COUNSELLING
    surgery?: string;
    /** The surgery in parts, for its chip (Counselling and IPD). */
    surgeryParts?: { eye: string | null; surgery: string | null; anaesthesia: string | null };
    counsellingNote?: string | null;
    counsellingBy?: string | null;
    // IPD
    admission?: string;
    ipdBy?: string | null;
    // TRANSFER
    fromHospital?: string | null;
    toHospital?: string | null;
    transferReason?: string | null;
    // EXTERNAL
    externalDiagnosis?: string | null;
    externalTreatment?: string | null;
    externalHospital?: string | null;
    scanRef?: string | null;
    verificationStatus?: string;
  };
};

export async function getPatientTimeline(patientId: string): Promise<TimelineEvent[]> {
  await requireRole("DOCTOR", "HOSPITAL", "REFRACTIONIST");

  const [visits, pastExternal, transferLogs] = await Promise.all([
    prisma.visit.findMany({
      where: { patientId },
      orderBy: { date: "desc" },
      include: {
        hospital:           { select: { name: true } },
        doctor:             { select: { name: true } },
        generalExam:        { select: { chiefComplaint: true, bp: true, pulse: true } },
        diagnoses:          { select: { description: true, icd10Code: true, laterality: true, provisional: true, status: true } },
        medications:        { select: { drugName: true, dosage: true, frequency: true, duration: true } },
        investigationOrders:{ select: { id: true, testName: true, category: true, status: true, laterality: true, priority: true, resultRef: true, resultAt: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: "asc" } },
        dispense:           { select: { shortSummary: true } },
        appointment:        { select: { createdAt: true, dateTime: true, arrivedAt: true, partialDispenseAt: true, partialDispenseEndedAt: true, partialDispenseEndedBy: true, isWalkIn: true, status: true, consultationStatus: true } },
        counsellingRecord:  true,
        ipdAdmission:       true,
      },
    }),
    prisma.pastExternalVisit.findMany({
      where: { patientId },
      orderBy: { createdAt: "desc" },
    }),
    prisma.auditLog.findMany({
      where: { entityType: "Patient", entityId: patientId, action: "TRANSFER" },
      orderBy: { timestamp: "desc" },
    }),
  ]);

  const events: TimelineEvent[] = [];

  for (const v of visits) {
    const hospital = v.hospital?.name ?? null;
    const doctor   = v.doctor?.name   ?? null;

    // Consultation event
    const diagText  = v.diagnoses.map((d) => d.description).join(" ");
    const medText   = v.medications.map((m) => m.drugName).join(" ");
    const complaint = v.generalExam?.chiefComplaint ?? null;
    events.push({
      id:          `consult-${v.id}`,
      type:        "CONSULTATION",
      date:        v.date.toISOString(),
      title:       complaint ? formatComplaintDisplay(complaint).slice(0, 80) : (v.visitType ?? "Consultation"),
      hospitalName: hospital,
      doctorName:   doctor,
      searchText:  [complaint, diagText, medText, hospital, doctor, v.visitType].filter(Boolean).join(" ").toLowerCase(),
      detail: {
        visitStatus: v.status,
        completed:   v.appointment?.status === "DISPENSED" && v.appointment?.consultationStatus === "FINALIZED",
        visitType:   v.visitType ?? undefined,
        complaint,
        bp:          v.generalExam?.bp    ?? null,
        pulse:       v.generalExam?.pulse ?? null,
        diagnoses:   v.diagnoses,
        medications: v.medications,
        // Timestamp trail
        isWalkIn:          v.appointment?.isWalkIn ?? false,
        bookedAt:          v.appointment?.createdAt?.toISOString()          ?? null,
        scheduledAt:       v.appointment?.dateTime?.toISOString()           ?? null,
        arrivedAt:         v.appointment?.arrivedAt?.toISOString()          ?? null,
        // New visits use the exact persisted consultation start. Preserve the
        // existing historical display for records created before this field
        // existed instead of making their "Doctor Seen" time disappear.
        seenAt:            v.consultationStartedAt?.toISOString()
          ?? (v.status === "CLOSED" ? v.date.toISOString() : null),
        consultationCompletedAt: v.consultationCompletedAt?.toISOString()    ?? null,
        refractionStartedAt:     v.refractionStartedAt?.toISOString()        ?? null,
        refractionCompletedAt:   v.refractionCompletedAt?.toISOString()      ?? null,
        refractionPassedOverAt:  v.refractionPassedOverAt?.toISOString()     ?? null,
        partialDispenseAt: v.appointment?.partialDispenseAt?.toISOString() ?? null,
        partialDispenseEndedAt: v.appointment?.partialDispenseEndedAt?.toISOString() ?? null,
        partialDispenseEndedBy: v.appointment?.partialDispenseEndedBy ?? null,
        finalizedAt:       v.finalizedAt?.toISOString()                     ?? null,
      },
    });

    // Investigation events — one card per visit per day the tests were ordered,
    // so tests added later (e.g. from Counselling) show on their own date
    const ordersByDay = new Map<string, typeof v.investigationOrders>();
    for (const o of v.investigationOrders) {
      const key = istTodayStr(o.createdAt);
      ordersByDay.set(key, [...(ordersByDay.get(key) ?? []), o]);
    }
    for (const [day, orders] of ordersByDay) {
      const testNames = orders.map((o) => o.testName).join(" ");
      events.push({
        id:          `inv-${v.id}-${day}`,
        type:        "INVESTIGATION",
        date:        orders[0].createdAt.toISOString(),
        title:       `${orders.length} Investigation${orders.length > 1 ? "s" : ""} Ordered`,
        hospitalName: hospital,
        doctorName:   doctor,
        searchText:  [testNames, hospital, doctor].filter(Boolean).join(" ").toLowerCase(),
        detail: {
          orders: orders.map((o) => ({
            id: o.id, testName: o.testName, category: o.category, status: o.status,
            laterality: o.laterality, priority: o.priority, resultRef: o.resultRef,
            orderedAt: o.createdAt.toISOString(),
            reportUpdatedAt: o.resultRef ? (o.resultAt ?? o.updatedAt).toISOString() : null,
          })),
        },
      });
    }

    // Prescription dispensed
    if (v.dispense) {
      events.push({
        id:          `disp-${v.id}`,
        type:        "BILLING",
        date:        v.date.toISOString(),
        title:       "Prescription Dispensed",
        hospitalName: hospital,
        doctorName:   doctor,
        searchText:  [v.dispense.shortSummary, hospital].filter(Boolean).join(" ").toLowerCase(),
        detail: { billSummary: v.dispense.shortSummary },
      });
    }
  }

  // Counselling milestones (fit, eligible, date not confirmed, …), each on its own date
  const counselled = visits.filter((v) => v.counsellingRecord);
  const preOpIds = counselled.map((v) => v.counsellingRecord!.preOpAppointmentId).filter((id): id is string => !!id);
  const preOps = preOpIds.length
    ? new Map((await prisma.appointment.findMany({ where: { id: { in: preOpIds } }, select: { id: true, dateTime: true } })).map((a) => [a.id, a]))
    : new Map<string, { dateTime: Date }>();
  const counsellingActivity = await Promise.all(counselled.map((v) => {
    const rec = v.counsellingRecord!;
    const surgery = surgeryLine(v);
    return getCounsellingActivity({
      visitId: v.id, visitDate: v.date, finalizedAt: v.finalizedAt, doctorName: v.doctor?.name ?? "", surgery, orders: [], rec,
      preOp: rec.preOpAppointmentId ? preOps.get(rec.preOpAppointmentId) ?? null : null,
    }).then((activity) => ({ v, surgery, activity }));
  }));
  for (const { v, surgery, activity } of counsellingActivity) {
    activity.filter((a) => a.milestone).forEach((a, i) => {
      events.push({
        id:          `couns-${v.id}-${i}`,
        type:        "COUNSELLING",
        date:        a.at,
        title:       a.title.charAt(0).toUpperCase() + a.title.slice(1),
        hospitalName: v.hospital?.name ?? null,
        searchText:  [a.title, a.detail, surgery, a.by, v.hospital?.name].filter(Boolean).join(" ").toLowerCase(),
        detail:      { surgery, surgeryParts: { eye: v.advisedSurgeryEye, surgery: v.advisedSurgeryName, anaesthesia: v.advisedSurgeryAnaesthesia }, counsellingNote: a.detail ?? null, counsellingBy: a.by ?? null },
      });
    });
  }

  // IPD milestones: admitted (on Finalize & Sign), shifted to OT, back to ward, discharged
  for (const v of visits) {
    const a = v.ipdAdmission;
    if (!a || !v.finalizedAt) continue;
    const admission = [admissionTypeText(a.admissionType, a.admissionTypeOther), [a.laterality, a.surgery].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
    const where = [a.ward && `Ward ${a.ward}`, a.floor && `Floor ${a.floor}`, a.fileNo && `File ${a.fileNo}`].filter(Boolean).join(" · ");
    const steps: [string, Date | null, string | null][] = [
      ["Admitted to IPD", v.finalizedAt, a.admittedByName ?? v.doctor?.name ?? null],
      ["Shifted to OT", a.shiftedToOtAt, a.shiftedToOtBy],
      ["Back to ward (post-op)", a.returnedFromOtAt, null],
      ["Discharged", a.dischargedAt, a.dischargedBy],
    ];
    const who = await withDoctorTitles(v.id, steps.map(([, , by]) => ({ by })));
    steps.forEach(([title, at], i) => {
      const by = who[i].by;
      if (!at) return;
      events.push({
        id:          `ipd-${a.id}-${i}`,
        type:        "IPD",
        date:        at.toISOString(),
        title,
        hospitalName: v.hospital?.name ?? null,
        searchText:  [title, admission, where, by, v.hospital?.name].filter(Boolean).join(" ").toLowerCase(),
        detail:      {
          admission: [admissionTypeText(a.admissionType, a.admissionTypeOther), where].filter(Boolean).join(" · "),
          surgeryParts: { eye: a.laterality, surgery: a.surgery, anaesthesia: a.anaesthesia }, ipdBy: by,
        },
      });
    });
  }

  // Past external visits
  for (const p of pastExternal) {
    events.push({
      id:          `ext-${p.id}`,
      type:        "EXTERNAL",
      date:        (p.sourceDate ?? p.createdAt).toISOString(),
      title:       `Past Visit · ${p.sourceHospital ?? "External Hospital"}`,
      hospitalName: p.sourceHospital ?? null,
      searchText:  [p.extractedDiagnosis, p.extractedTreatment, p.sourceHospital].filter(Boolean).join(" ").toLowerCase(),
      detail: {
        externalDiagnosis:  p.extractedDiagnosis,
        externalTreatment:  p.extractedTreatment,
        externalHospital:   p.sourceHospital,
        scanRef:            p.scanFileRef,
        verificationStatus: p.verificationStatus,
      },
    });
  }

  // Transfer audit logs
  for (const log of transferLogs) {
    let parsed: Record<string, string> = {};
    try { parsed = JSON.parse(log.newValue ?? "{}"); } catch {}
    events.push({
      id:          `trf-${log.id}`,
      type:        "TRANSFER",
      date:        log.timestamp.toISOString(),
      title:       `Transferred → ${parsed.toHospital ?? "Another Hospital"}`,
      hospitalName: parsed.toHospital ?? null,
      searchText:  [parsed.fromHospital, parsed.toHospital, parsed.reason].filter(Boolean).join(" ").toLowerCase(),
      detail: {
        fromHospital:   parsed.fromHospital ?? null,
        toHospital:     parsed.toHospital   ?? null,
        transferReason: parsed.reason       ?? null,
      },
    });
  }

  // Sort newest first
  events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return events;
}

/**
 * Permanently deletes a patient and every record that belongs to them:
 * appointments, visits and all EMR sections, prescriptions, investigations,
 * diagnoses, surgery, insurance, consents and data-rights requests. Runs in
 * one transaction so a failure leaves nothing half-deleted. The audit log
 * entry is kept as the record of the deletion.
 */
export async function deletePatient(patientId: string): Promise<{ error?: string }> {
  const user = await requirePermission("patients.delete");
  if (user.role !== "DOCTOR" && !userCan(user, "patients.delete")) {
    return { error: "You do not have permission to delete patients." };
  }

  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    select: { id: true, name: true, udid: true, doctorId: true, registeredAtId: true },
  });
  if (!patient) return { error: "Patient not found." };

  if (user.role === "DOCTOR") {
    if (patient.doctorId !== user.profileId) return { error: "You can only delete your own patients." };
  } else {
    // Staff may delete only patients registered at their own hospital.
    const staffHospitalId = await getStaffHospitalId(user.id);
    if (!staffHospitalId || patient.registeredAtId !== staffHospitalId) return { error: "You can only delete patients registered at your hospital." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      const visitIds = (await tx.visit.findMany({ where: { patientId }, select: { id: true } })).map((v) => v.id);
      const insuranceIds = (await tx.patientInsurance.findMany({ where: { patientId }, select: { id: true } })).map((i) => i.id);
      const surgeryIds = (await tx.surgerySchedule.findMany({ where: { patientId }, select: { id: true } })).map((s) => s.id);
      const claimIds = (await tx.insuranceClaim.findMany({ where: { patientInsuranceId: { in: insuranceIds } }, select: { id: true } })).map((c) => c.id);
      const otIds = (await tx.otRecord.findMany({ where: { surgeryScheduleId: { in: surgeryIds } }, select: { id: true } })).map((o) => o.id);
      const byVisit = { where: { visitId: { in: visitIds } } };

      // Surgery
      await tx.otTimeline.deleteMany({ where: { otRecordId: { in: otIds } } });
      await tx.otRecord.deleteMany({ where: { id: { in: otIds } } });
      await tx.surgeryConsent.deleteMany({ where: { surgeryScheduleId: { in: surgeryIds } } });
      await tx.preOpAssessment.deleteMany({ where: { surgeryScheduleId: { in: surgeryIds } } });
      await tx.postOpReview.deleteMany({ where: { surgeryScheduleId: { in: surgeryIds } } });
      await tx.surgerySchedule.deleteMany({ where: { id: { in: surgeryIds } } });

      // Insurance
      await tx.insuranceClaimDocument.deleteMany({ where: { claimId: { in: claimIds } } });
      await tx.insuranceSettlement.deleteMany({ where: { claimId: { in: claimIds } } });
      await tx.insurancePayment.deleteMany({ where: { claimId: { in: claimIds } } });
      await tx.insuranceQuery.deleteMany({ where: { claimId: { in: claimIds } } });
      await tx.insuranceClaim.deleteMany({ where: { id: { in: claimIds } } });
      await tx.insurancePreAuthorization.deleteMany({ where: { patientInsuranceId: { in: insuranceIds } } });
      await tx.patientInsurance.deleteMany({ where: { id: { in: insuranceIds } } });

      // IPD admissions (forms, doctor's notes and OT case go with them)
      await tx.ipdAdmission.deleteMany(byVisit);

      // EMR
      await tx.generalExamination.deleteMany(byVisit);
      await tx.medication.deleteMany(byVisit);
      await tx.visualAcuity.deleteMany(byVisit);
      await tx.refractiveCorrection.deleteMany(byVisit);
      await tx.colourVisionContrastSensitivity.deleteMany(byVisit);
      await tx.iOPReading.deleteMany(byVisit);
      await tx.anteriorSegment.deleteMany(byVisit);
      await tx.posteriorSegment.deleteMany(byVisit);
      await tx.diplopiaChart.deleteMany(byVisit);
      await tx.hessChart.deleteMany(byVisit);
      await tx.retinoscopy.deleteMany(byVisit);
      await tx.tearFilm.deleteMany(byVisit);
      await tx.lacrimalSacSyringing.deleteMany(byVisit);
      await tx.investigationOrder.deleteMany(byVisit);
      await tx.diagnosis.deleteMany(byVisit);
      await tx.dispense.deleteMany(byVisit);
      await tx.counsellingRecord.deleteMany(byVisit);
      await tx.visit.deleteMany({ where: { id: { in: visitIds } } });

      // Everything else tied to the patient
      await tx.appointment.deleteMany({ where: { patientId } });
      await tx.pastExternalVisit.deleteMany({ where: { patientId } });
      await tx.patientConsent.deleteMany({ where: { patientId } });
      await tx.dataRightsRequest.deleteMany({ where: { patientId } });
      await tx.patient.updateMany({ where: { referralPatientId: patientId }, data: { referralPatientId: null } });
      await tx.patient.delete({ where: { id: patientId } });
    }, { timeout: 30_000 });
  } catch (e) {
    console.error("[deletePatient] failed", e);
    return { error: "Could not delete this patient. Nothing was removed." };
  }

  writeAudit(user.id, "Patient", patientId, "DELETE", { name: patient.name, udid: patient.udid }, {
    moduleName: "Patient", actionType: "DELETE", userName: patient.name,
  });
  revalidatePath("/patients");
  return {};
}

export async function transferPatient(patientId: string, toHospitalId: string, reason?: string) {
  const user = await requireRole("DOCTOR");

  const patient = await prisma.patient.findUnique({
    where: { id: patientId },
    select: { name: true, udid: true, registeredAtId: true, registeredAt: { select: { name: true } } },
  });
  if (!patient) return { error: "Patient not found." };
  if (patient.registeredAtId === toHospitalId) {
    return { error: "Patient is already registered at this hospital." };
  }

  const toHospital = await prisma.hospital.findUnique({
    where: { id: toHospitalId },
    select: { name: true },
  });
  if (!toHospital) return { error: "Destination hospital not found." };

  await prisma.patient.update({
    where: { id: patientId },
    data: { registeredAtId: toHospitalId },
  });

  writeAudit(user.id, "Patient", patientId, "TRANSFER", {
    udid: patient.udid,
    fromHospital: patient.registeredAt?.name ?? null,
    toHospital: toHospital.name,
    reason: reason || null,
  }, {
    moduleName: "Patient", actionType: "UPDATE",
    oldValue: { registeredAt: patient.registeredAt?.name ?? null },
    userName: patient.name,
  });

  revalidatePath("/patients");
  revalidatePath(`/patients/${patient.udid}`);
  return { success: true, toHospital: toHospital.name };
}

// ── Patient History Drawers ──────────────────────────────────────────────────

/** The visit new investigation orders from the patient profile are added to: the latest one. */
export async function getPatientLatestVisit(patientId: string) {
  const user = await requireAnyPermission("investigations.view");
  // The latest visit this user may order on (own visits for a doctor, own hospital for staff)
  const scope = await visitRecordScope(user);
  if (!scope) return null;
  const v = await prisma.visit.findFirst({
    where: { patientId, ...scope },
    orderBy: { date: "desc" },
    select: { id: true, date: true },
  });
  return v ? { id: v.id, date: v.date.toISOString() } : null;
}

export async function getPatientInvestigations(patientId: string) {
  await requireAnyPermission("investigations.view");
  const visits = await prisma.visit.findMany({
    where: { patientId },
    orderBy: { date: "desc" },
    select: {
      id: true,
      date: true,
      hospital: { select: { name: true } },
      investigationOrders: {
        select: { id: true, category: true, testName: true, laterality: true, priority: true, status: true, notes: true, doctorNotes: true, resultRef: true, extraResultRefs: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  // When each report was last uploaded (taken from the audit trail)
  const uploadedIds = visits.flatMap((v) => v.investigationOrders).filter((o) => o.resultRef).map((o) => o.id);
  const uploadAudits = uploadedIds.length
    ? await prisma.auditLog.findMany({
        where: { entityType: "InvestigationOrder", action: "RESULT_ATTACHED", entityId: { in: uploadedIds } },
        select: { entityId: true, timestamp: true },
        orderBy: { timestamp: "asc" },
      })
    : [];
  const uploadedAt: Record<string, string> = {};
  for (const audit of uploadAudits) uploadedAt[audit.entityId] = audit.timestamp.toISOString();
  return visits
    .filter((v) => v.investigationOrders.length > 0)
    .map((v) => ({
      visitId: v.id,
      date: v.date.toISOString(),
      hospitalName: v.hospital?.name ?? null,
      orders: v.investigationOrders.map((o) => ({ ...o, createdAt: o.createdAt.toISOString(), uploadedAt: uploadedAt[o.id] ?? null })),
    }));
}

export async function getPatientTreatmentHistory(patientId: string) {
  await requireAnyPermission("emr.medications.view", "emr.medications.edit");
  const visits = await prisma.visit.findMany({
    where: { patientId },
    orderBy: { date: "desc" },
    select: {
      id: true,
      date: true,
      hospital: { select: { name: true } },
      medications: {
        select: { id: true, drugName: true, dosage: true, frequency: true, duration: true, instructions: true, laterality: true },
        orderBy: { createdAt: "asc" },
      },
      diagnoses: {
        select: { description: true, icd10Code: true, laterality: true, status: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  return visits
    .filter((v) => v.medications.length > 0 || v.diagnoses.length > 0)
    .map((v) => ({
      visitId: v.id,
      date: v.date.toISOString(),
      hospitalName: v.hospital?.name ?? null,
      medications: v.medications,
      diagnoses: v.diagnoses,
    }));
}

export async function getPatientSpectacleHistory(patientId: string) {
  await requireAnyPermission("refraction.view");
  const visits = await prisma.visit.findMany({
    where: { patientId },
    orderBy: { date: "desc" },
    select: {
      id: true,
      date: true,
      finalizedAt: true,
      refractionByName: true,
      hospital: { select: { name: true } },
      refraction: {
        select: { re: true, le: true, extraCorrections: true, sentToOpticals: true },
      },
    },
  });
  return visits
    .map((v) => ({ v, rx: v.refraction ? spectacleRx(v.refraction) : null }))
    .filter(({ rx }) => rx)
    .map(({ v, rx }) => ({
      visitId: v.id,
      date: v.date.toISOString(),
      finalizedAt: v.finalizedAt?.toISOString() ?? null,
      hospitalName: v.hospital?.name ?? null,
      refractionByName: v.refractionByName ?? null,
      re: rx!.re,
      le: rx!.le,
      sentToOpticals: v.refraction!.sentToOpticals,
    }));
}

/**
 * The spectacle prescription of a visit, as flat { sph, cyl, … , method } JSON per eye.
 * Current records store each refraction per method ({ _v: 2, methods: { Subjective: … } }
 * in `re`, more refractions in `extraCorrections`); the spectacle is Refraction 1's
 * Subjective when it has values, otherwise the first other refraction's Subjective with
 * values, whichever method each refraction currently shows. Older flat records are
 * returned as stored. Null when there is nothing to show.
 */
function spectacleRx(rc: { re: string | null; le: string | null; extraCorrections: string | null }): { re: string; le: string } | null {
  const parse = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
  const has = (eye: unknown) => !!eye && typeof eye === "object" && Object.values(eye).some(Boolean);
  const c1 = parse(rc.re);
  if (c1?._v !== 2) return rc.re || rc.le ? { re: rc.re ?? "", le: rc.le ?? "" } : null;
  const extras = parse(rc.extraCorrections);
  for (const corr of [c1, ...(Array.isArray(extras) ? extras : [])]) {
    const entry = corr?._v === 2 ? corr.methods?.[PRESCRIBABLE_REFRACTION_METHOD] : null;
    if (entry && (has(entry.re) || has(entry.le))) {
      const method = PRESCRIBABLE_REFRACTION_METHOD;
      return { re: JSON.stringify({ ...entry.re, method }), le: JSON.stringify({ ...entry.le, method }) };
    }
  }
  return null;
}

export async function getPatientNoShows(patientId: string) {
  const user = await requirePermission("patients.view");
  // Same records (and scope) as the Patient Library No Show Registry.
  const records = await getNoShowRegistry(await noShowScopeFor(user), patientId);
  records.sort((a, b) => b.dateTime.getTime() - a.dateTime.getTime());
  return records.map((a) => ({
    id:           a.id,
    kind:         a.kind,
    dateTime:     a.dateTime.toISOString(),
    visitType:    a.visitType ?? null,
    isWalkIn:     a.isWalkIn,
    arrivedAt:    a.arrivedAt ? a.arrivedAt.toISOString() : null,
    hospitalName: a.hospitalName,
    doctorName:   a.doctorName,
  }));
}

export async function updatePatientDetails(patientId: string, data: Record<string, unknown>) {
  const user = await requirePermission("patients.edit");
  const scope = await patientRecordScope(user);
  const patient = scope && await prisma.patient.findFirst({ where: { id: patientId, ...scope }, select: { id: true } });
  if (!patient) throw new Error("Forbidden");
  const before = await prisma.patient.findUnique({ where: { id: patientId }, select: { name: true, age: true, mobile: true, complaint: true } });
  await prisma.patient.update({ where: { id: patientId }, data });
  writeAudit(user.id, "Patient", patientId, "UPDATE", data, {
    moduleName: "Patient", actionType: "UPDATE",
    oldValue: before, userName: before?.name,
  });
  revalidatePath("/patients");
}

// ── Visit Summary generation ─────────────────────────────────────────────────
//
// Two engines behind one action. Without ANTHROPIC_API_KEY the summary is built
// locally from the stored fields — no cost, and no patient data leaves the
// server. With a key set, Claude writes the prose instead. A failed API call
// falls back to the local narrative rather than showing the user an error.

const LATERALITY_WORDS: Record<string, string> = {
  RE: "right eye",
  LE: "left eye",
  OU: "both eyes",
};

/** "[RE] [3 days] Redness | [LE] Watering" → ["right eye redness for 3 days", "left eye watering"] */
function humanizeComplaints(raw: string): string[] {
  return raw
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((segment) => {
      let rest = segment;
      let lat = "";
      const latM = rest.match(/^\[(RE|LE|OU)\]\s*/);
      if (latM) {
        lat = LATERALITY_WORDS[latM[1]] ?? "";
        rest = rest.slice(latM[0].length);
      }
      let since = "";
      const sinceM = rest.match(/^\[(\d+)\s+(days|weeks|months|years)\]\s*/);
      if (sinceM) {
        const n = Number(sinceM[1]);
        const unit = n === 1 ? sinceM[2].replace(/s$/, "") : sinceM[2];
        since = `for ${n} ${unit}`;
        rest = rest.slice(sinceM[0].length);
      }
      return [lat, rest.trim().toLowerCase(), since].filter(Boolean).join(" ");
    })
    .filter(Boolean);
}

/** ["a", "b", "c"] → "a, b and c" */
function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const capitalize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function sexWord(sex?: string | null): string {
  const s = (sex ?? "").toLowerCase();
  if (s.startsWith("m")) return "male";
  if (s.startsWith("f")) return "female";
  return "patient";
}

type SummaryVisit = {
  date: Date;
  visitType: string | null;
  hospital: { name: string } | null;
  doctor: { name: string } | null;
  patient: { age: number | null; sex: string | null } | null;
  generalExam: { chiefComplaint: string | null; bp: string | null; pulse: string | null; weight: string | null; temperature: string | null; hpi: string | null } | null;
  diagnoses: { description: string; icd10Code: string; laterality: string | null; provisional: boolean; status: string }[];
  medications: { drugName: string; dosage: string | null; frequency: string | null; duration: string | null; instructions: string | null }[];
  investigationOrders: { testName: string; category: string; status: string }[];
};

/** Deterministic narrative assembled from stored fields. No model, no network. */
function buildLocalSummary(visit: SummaryVisit): string {
  const g = visit.generalExam;
  const sentences: string[] = [];
  const dateStr = visit.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  // Who, where, when
  const age = visit.patient?.age;
  const who = age ? `${age}-year-old ${sexWord(visit.patient?.sex)}` : sexWord(visit.patient?.sex);
  let opening = `${capitalize(who)} seen on ${dateStr}`;
  if (visit.hospital?.name) opening += ` at ${visit.hospital.name}`;
  if (visit.doctor?.name) opening += ` under Dr. ${visit.doctor.name}`;
  if (visit.visitType) opening += ` (${visit.visitType})`;
  sentences.push(`${opening}.`);

  // Presenting complaints
  const complaints = g?.chiefComplaint ? humanizeComplaints(g.chiefComplaint) : [];
  if (complaints.length) {
    sentences.push(`Presented with ${joinList(complaints)}.`);
  }

  // Vitals
  const vitals = [
    g?.bp && `BP ${g.bp}`,
    g?.pulse && `pulse ${g.pulse}`,
    g?.temperature && `temperature ${g.temperature}`,
    g?.weight && `weight ${g.weight}`,
  ].filter(Boolean) as string[];
  if (vitals.length) sentences.push(`Vitals recorded: ${joinList(vitals)}.`);

  // Assessment
  if (visit.diagnoses.length) {
    const dx = visit.diagnoses.map((d) => {
      const qualifiers = [
        d.laterality ? (LATERALITY_WORDS[d.laterality] ?? d.laterality) : null,
        d.provisional ? "provisional" : null,
        d.status ? d.status.toLowerCase() : null,
      ].filter(Boolean);
      return qualifiers.length ? `${d.description} (${qualifiers.join(", ")})` : d.description;
    });
    sentences.push(`Assessment: ${joinList(dx)}.`);
  }

  // Plan — medications
  if (visit.medications.length) {
    const meds = visit.medications.map((m) =>
      [m.drugName, m.dosage, m.frequency, m.duration && `for ${m.duration}`].filter(Boolean).join(" ")
    );
    sentences.push(
      `Prescribed ${visit.medications.length} medication${visit.medications.length > 1 ? "s" : ""}: ${joinList(meds)}.`
    );
  }

  // Plan — investigations
  if (visit.investigationOrders.length) {
    const pending = visit.investigationOrders.filter((o) => o.status !== "COMPLETED" && o.status !== "CANCELLED");
    let line = `${visit.investigationOrders.length} investigation${visit.investigationOrders.length > 1 ? "s" : ""} ordered (${joinList(visit.investigationOrders.map((o) => o.testName))})`;
    if (pending.length) line += `, ${pending.length} awaiting results`;
    sentences.push(`${line}.`);
  }

  if (g?.hpi?.trim()) sentences.push(`History noted: ${g.hpi.trim()}`);

  if (sentences.length === 1) {
    sentences.push("No clinical findings, diagnoses or prescriptions were recorded for this visit.");
  }
  return sentences.join(" ");
}

export async function generateAiSummary(
  visitId: string
): Promise<{ text?: string; source?: "claude" | "local"; notice?: string; error?: string }> {
  await requireRole("DOCTOR", "HOSPITAL", "REFRACTIONIST");

  const visit = await prisma.visit.findUnique({
    where: { id: visitId },
    include: {
      hospital:            { select: { name: true } },
      doctor:              { select: { name: true } },
      patient:             { select: { age: true, sex: true } },
      generalExam:         { select: { chiefComplaint: true, bp: true, pulse: true, weight: true, temperature: true, hpi: true } },
      diagnoses:           { select: { description: true, icd10Code: true, laterality: true, provisional: true, status: true } },
      medications:         { select: { drugName: true, dosage: true, frequency: true, duration: true, instructions: true } },
      investigationOrders: { select: { testName: true, category: true, status: true } },
    },
  });

  if (!visit) return { error: "Visit not found." };

  const localText = buildLocalSummary(visit as SummaryVisit);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { text: localText, source: "local" };

  const g = visit.generalExam;
  const lines: string[] = [
    "You are a clinical documentation assistant. Write a concise, professional clinical summary of this patient visit in 2–4 sentences. Use clear flowing prose, no bullet points, no markdown, no headings. Be medically precise and clinically relevant.",
    "",
    `Date: ${visit.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`,
    visit.visitType    ? `Visit Type: ${visit.visitType}`          : "",
    visit.hospital?.name ? `Hospital: ${visit.hospital.name}`     : "",
    visit.doctor?.name   ? `Doctor: Dr. ${visit.doctor.name}`     : "",
    g?.chiefComplaint  ? `Chief Complaint: ${g.chiefComplaint}`   : "",
    g?.bp              ? `Blood Pressure: ${g.bp}`                : "",
    g?.pulse           ? `Pulse: ${g.pulse}`                      : "",
    g?.weight          ? `Weight: ${g.weight}`                    : "",
    g?.temperature     ? `Temperature: ${g.temperature}`          : "",
    g?.hpi             ? `History of present illness: ${g.hpi}`  : "",
  ];

  if (visit.diagnoses.length) {
    lines.push(`Diagnoses: ${visit.diagnoses.map((d) =>
      [d.description, d.laterality && `(${d.laterality})`, d.provisional && "[provisional]", d.icd10Code && `[${d.icd10Code}]`]
        .filter(Boolean).join(" ")
    ).join("; ")}`);
  }
  if (visit.medications.length) {
    lines.push(`Medications: ${visit.medications.map((m) =>
      [m.drugName, m.dosage, m.frequency, m.duration && `for ${m.duration}`, m.instructions].filter(Boolean).join(" ")
    ).join("; ")}`);
  }
  if (visit.investigationOrders.length) {
    lines.push(`Investigations ordered: ${visit.investigationOrders.map((o) => o.testName).join(", ")}`);
  }

  const prompt = lines.filter(Boolean).join("\n");

  try {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: "claude-opus-4-8",
      max_tokens: 600,
      messages: [{ role: "user", content: prompt }],
    });
    const textBlock = response.content.find((b) => b.type === "text") as { type: "text"; text: string } | undefined;
    const text = textBlock?.text?.trim();
    if (!text) return { text: localText, source: "local", notice: "Claude returned an empty response." };
    return { text, source: "claude" };
  } catch (err: any) {
    // Never fail the tab — show the locally built summary and say why.
    return {
      text: localText,
      source: "local",
      notice: `Claude unavailable (${err?.message ?? "unknown error"}), showing an auto-generated summary.`,
    };
  }
}

export async function generateLongitudinalSummary(
  udid: string
): Promise<{ text?: string; source?: "claude" | "local"; notice?: string; error?: string }> {
  const user = await requirePermission("patients.view");

  const patient = await prisma.patient.findFirst({
    where: { udid, doctorId: scopeDoctorId(user) },
    select: { id: true, age: true, sex: true },
  });
  if (!patient) return { error: "Patient not found." };

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const visits = await prisma.visit.findMany({
    where: { patientId: patient.id, date: { lt: todayStart } },
    orderBy: { date: "desc" },
    include: {
      hospital:            { select: { name: true } },
      generalExam:         { select: { chiefComplaint: true } },
      diagnoses:           { select: { description: true, status: true, laterality: true } },
      medications:         { select: { drugName: true, dosage: true, frequency: true, duration: true } },
      investigationOrders: { select: { testName: true, status: true } },
    },
  });

  if (visits.length === 0) return { error: "No past visits found." };

  // oldest-first for chronological narrative
  const sorted = [...visits].reverse();

  const fmtDate = (d: Date) =>
    d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  // Deterministic local text
  const localParts = sorted.map((v) => {
    let part = `Visit (${fmtDate(v.date)}${v.visitType ? `, ${v.visitType}` : ""}${v.hospital?.name ? ` at ${v.hospital.name}` : ""})`;
    if (v.generalExam?.chiefComplaint) part += `: ${v.generalExam.chiefComplaint}`;
    if (v.diagnoses.length)
      part += `. Dx: ${v.diagnoses.map((d) => `${d.description}${d.laterality ? ` (${d.laterality})` : ""}${d.status === "RESOLVED" ? " [resolved]" : ""}`).join(", ")}`;
    if (v.medications.length)
      part += `. Rx: ${v.medications.map((m) => [m.drugName, m.dosage, m.frequency].filter(Boolean).join(" ")).join(", ")}`;
    if (v.investigationOrders.length)
      part += `. Inv: ${v.investigationOrders.map((i) => i.testName).join(", ")}`;
    if (v.followUpDate)
      part += `. F/U: ${fmtDate(v.followUpDate)}`;
    return part;
  });
  const localText =
    `Longitudinal summary across ${sorted.length} visit${sorted.length > 1 ? "s" : ""}: ` +
    localParts.join(". ");

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { text: localText, source: "local" };

  const visitLines = sorted.map((v, idx) => {
    const lines = [
      `Visit ${idx + 1} — ${fmtDate(v.date)}${v.visitType ? ` (${v.visitType})` : ""}${v.hospital?.name ? ` at ${v.hospital.name}` : ""}:`,
    ];
    if (v.generalExam?.chiefComplaint) lines.push(`  Chief complaint: ${v.generalExam.chiefComplaint}`);
    if (v.diagnoses.length)
      lines.push(`  Diagnoses: ${v.diagnoses.map((d) => `${d.description}${d.laterality ? ` (${d.laterality})` : ""}${d.status === "RESOLVED" ? " [resolved]" : d.status === "CONTROLLED" ? " [controlled]" : ""}`).join("; ")}`);
    if (v.medications.length)
      lines.push(`  Medications: ${v.medications.map((m) => [m.drugName, m.dosage, m.frequency, m.duration && `for ${m.duration}`].filter(Boolean).join(" ")).join("; ")}`);
    if (v.investigationOrders.length)
      lines.push(`  Investigations: ${v.investigationOrders.map((i) => `${i.testName} (${i.status})`).join(", ")}`);
    if (v.followUpDate)
      lines.push(`  Follow-up: ${fmtDate(v.followUpDate)}`);
    return lines.join("\n");
  });

  const patientDesc = [patient.age ? `${patient.age}-year-old` : "", patient.sex ?? ""].filter(Boolean).join(" ");
  const prompt = [
    "You are a clinical documentation assistant. Write a concise longitudinal clinical summary across the following patient visits in 4–6 sentences. Use clear flowing prose, no bullet points, no markdown. Cover only documented facts: complaint progression, diagnosis changes, medication continuity or changes, investigation history, and documented follow-up dates. Do not infer diagnoses, adherence, compliance, causation, or any clinical conclusions beyond what is explicitly recorded. Be medically precise.",
    "",
    ...(patientDesc ? [`Patient: ${patientDesc}`, ""] : []),
    ...visitLines,
  ].join("\n");

  try {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: "claude-opus-4-8",
      max_tokens: 800,
      messages: [{ role: "user", content: prompt }],
    });
    const textBlock = response.content.find((b) => b.type === "text") as { type: "text"; text: string } | undefined;
    const text = textBlock?.text?.trim();
    if (!text) return { text: localText, source: "local", notice: "Claude returned an empty response." };
    return { text, source: "claude" };
  } catch (err: any) {
    return {
      text: localText,
      source: "local",
      notice: `Claude unavailable (${err?.message ?? "unknown error"}), showing an auto-generated summary.`,
    };
  }
}

// ── Universal Search Autocomplete ────────────────────────────────────────────

export type PatientSearchResult = {
  udid: string;
  name: string;
  mobile: string;
  matchType: "name" | "udid" | "mobile" | "complaint" | "diagnosis";
  matchText?: string;
  visitId?: string;
};

export async function searchPatientsAutocomplete(query: string): Promise<PatientSearchResult[]> {
  const user = await requirePermission("patients.view");
  const q = query.trim();
  if (q.length < 2) return [];

  // Mirror the same scoping logic used in the patients list page.
  let scopeWhere: Record<string, any>;
  if (user.role === "DOCTOR") {
    scopeWhere = { doctorId: user.profileId };
  } else if (user.hospitalId) {
    scopeWhere = { registeredAtId: user.hospitalId };
  } else {
    return [];
  }

  const mode = "insensitive" as const;
  const patients = await prisma.patient.findMany({
    where: {
      ...scopeWhere,
      OR: [
        { name: { contains: q, mode } },
        { udid: { contains: q, mode } },
        { mobile: { contains: q } },
        { complaint: { contains: q, mode } },
        { visits: { some: { generalExam: { chiefComplaint: { contains: q, mode } } } } },
        { visits: { some: { diagnoses: { some: { OR: [
          { description: { contains: q, mode } },
          { icd10Code: { contains: q, mode } },
        ] } } } } },
      ],
    },
    select: {
      udid: true,
      name: true,
      mobile: true,
      complaint: true,
      visits: {
        select: {
          id: true,
          generalExam: { select: { chiefComplaint: true } },
          diagnoses: { select: { description: true, icd10Code: true } },
        },
        orderBy: { date: "desc" },
      },
    },
    take: 8,
    orderBy: { name: "asc" },
  });

  const ql = q.toLowerCase();
  return patients
    .filter((p) => p.udid)
    .map((p) => {
      let matchType: PatientSearchResult["matchType"] = "name";
      let matchText: string | undefined;
      let visitId: string | undefined;

      if (p.name.toLowerCase().includes(ql)) {
        matchType = "name";
      } else if (p.udid!.toLowerCase().includes(ql)) {
        matchType = "udid";
      } else if (p.mobile.includes(q)) {
        matchType = "mobile";
      } else if (p.complaint?.toLowerCase().includes(ql)) {
        matchType = "complaint";
        matchText = p.complaint ?? undefined;
        visitId = p.visits[0]?.id;
      } else {
        outer: for (const v of p.visits) {
          if (v.generalExam?.chiefComplaint?.toLowerCase().includes(ql)) {
            matchType = "complaint";
            matchText = v.generalExam.chiefComplaint ?? undefined;
            visitId = v.id;
            break;
          }
          for (const d of v.diagnoses) {
            if (d.description.toLowerCase().includes(ql) || d.icd10Code.toLowerCase().includes(ql)) {
              matchType = "diagnosis";
              matchText = `${d.icd10Code} ${d.description}`;
              visitId = v.id;
              break outer;
            }
          }
        }
      }

      return { udid: p.udid!, name: p.name, mobile: p.mobile, matchType, matchText, visitId };
    });
}
