import { closeEndedSessions } from "@/lib/sessionClose";
import { istTodayRange } from "@/lib/ist";
import { requirePermission, userCan } from "@/lib/rbac";
import { canRecordRefraction } from "@/lib/refraction-access";
import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import { format } from "date-fns";
import { Phone, MapPin, Calendar, Hash, IdCard, Briefcase, FileText, Link2, Users } from "lucide-react";
import { decryptAadhaar, maskAadhaar } from "@/lib/crypto";
import { PatientProfileClient, type SerialVisit, type TodayVisit, type LastVisitSummary, type LongitudinalVisit } from "./PatientProfileClient";
import { PatientActionsPanel } from "./PatientHistoryButtons";
import { DeletePatientButton } from "../DeletePatientButton";
import { EditPatientButton } from "../EditPatientButton";
import { fileHref } from "@/lib/file-href";
import { getNoShowRegistry, noShowScopeFor } from "@/lib/noShowRegistry";
import { visitRecordScope } from "@/lib/patient-access";

const CATEGORY_STYLES: Record<string, string> = {
  GENERAL:    "bg-white/20 text-white border border-white/30",
  BPL:        "bg-green-400/30 text-white border border-green-300/40",
  SUBSIDISED: "bg-orange-400/30 text-white border border-orange-300/40",
  ECHS:       "bg-teal-400/30 text-white border border-teal-300/40",
  INSURANCE:  "bg-teal-400/30 text-white border border-teal-300/40",
};

export default async function PatientProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ udid: string }>;
  searchParams: Promise<{ returnTo?: string; source?: string; ot?: string }>;
}) {
  const { udid } = await params;
  const { returnTo, source, ot } = await searchParams;
  // Today's Visit is only accessible from OPD Queue and Patient Library,
  // not from the Appointments module or OPD Partial Dispense.
  const showTodayVisit = source !== "appointments" && source !== "partial-dispense";

  // Build the full URL of this profile page so EMR's Back button returns here.
  const profileQs = new URLSearchParams();
  if (returnTo) profileQs.set("returnTo", returnTo);
  if (source)   profileQs.set("source",   source);
  const profileReturnPath = `/patients/${udid}${profileQs.toString() ? `?${profileQs.toString()}` : ""}`;
  const user = await requirePermission("patients.view");
  // Close any doctor session that has ended, so incomplete visits are up to date
  await closeEndedSessions();

  const patient = await prisma.patient.findUnique({
    where: { udid },
    include: {
      registeredAt: true,
      doctor: true,
      visits: {
        orderBy: { date: "desc" },
        include: {
          hospital: { select: { name: true } },
          doctor:   { select: { name: true } },
          appointment: { select: { status: true, consultationStatus: true } },
          generalExam: { select: { chiefComplaint: true } },
          diagnoses:   { select: { description: true, laterality: true, status: true } },
        },
      },
      referralPatient: { select: { id: true, name: true, udid: true } },
      referredPatients: {
        select: { id: true, name: true, udid: true, referralRelationship: true },
        take: 10,
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!patient) notFound();


  /* ── Derived ──────────────────────────────────────────────────────────── */
  const initials = patient.name
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  // A visit counts on the patient profile only after the patient is dispensed.
  // Booking an appointment or adding a patient to Today's Queue may create a
  // Visit record, but neither action represents a completed visit.
  const dispensedVisits = patient.visits.filter((v) => v.appointment?.status === "DISPENSED");
  const totalVisits = dispensedVisits.length;
  // Total Visits and First / Last visit: completed visits only — the doctor clicked Finalize & Sign
  const completedVisits     = dispensedVisits.filter((v) => v.appointment?.consultationStatus === "FINALIZED");
  const completedVisitCount = completedVisits.length;
  const firstVisit  = completedVisits[completedVisits.length - 1];
  const lastVisit   = completedVisits[0];

  /* ── Today's visit / appointment ─────────────────────────────────────── */
  // Prefer the patient's CURRENT registered hospital: after a transfer, a
  // leftover visit at the previous hospital must not hide a fresh appointment
  // at the new hospital.
  // "Today" is the India (IST) calendar day, not the server's — production runs on UTC,
  // and walk-in visits are dated at IST midnight.
  const { dayStart: todayStart, dayEnd: todayEnd } = istTodayRange();

  const todayVisits = patient.visits.filter((v) => {
    const d = new Date(v.date);
    return d >= todayStart && d <= todayEnd &&
      v.appointment?.status !== "CANCELLED" &&
      v.appointment?.status !== "NO_SHOW";
  });

  let todayVisitRecord =
    todayVisits.find((v) => v.hospitalId === patient.registeredAtId) ?? null;
  let todayAppointmentId: string | null = null;

  let hasRequestedAppt = false;
  if (!todayVisitRecord) {
    const todayAppts = await prisma.appointment.findMany({
      where: {
        patientId: patient.id,
        dateTime: { gte: todayStart, lte: todayEnd },
        status: { in: ["CONFIRMED", "REQUESTED", "SCHEDULED"] },
      },
      orderBy: { dateTime: "asc" },
      select: { id: true, hospitalId: true, status: true, visit: { select: { id: true } } },
    });
    // Only CONFIRMED appointments mean the patient has been pushed to the queue
    const confirmedAppts = todayAppts.filter((a) => a.status === "CONFIRMED");
    const preferred =
      confirmedAppts.find((a) => a.hospitalId === patient.registeredAtId && !a.visit) ??
      (todayVisits.length === 0 ? confirmedAppts.find((a) => !a.visit) : undefined);
    if (preferred) {
      todayAppointmentId = preferred.id;
    } else {
      // No usable appointment — fall back to a visit at another hospital
      todayVisitRecord = todayVisits[0] ?? null;
    }
    // Detect a pending (REQUESTED/SCHEDULED) appointment that hasn't reached the queue yet
    hasRequestedAppt = !todayVisitRecord && !todayAppointmentId &&
      todayAppts.some((a) => a.status === "REQUESTED" || a.status === "SCHEDULED");
  }

  const todayVisit: TodayVisit = todayVisitRecord
    ? {
        id: todayVisitRecord.id,
        appointmentId: todayVisitRecord.appointmentId,
        status: todayVisitRecord.status,
        finalizedAt: (todayVisitRecord as any).finalizedAt?.toISOString() ?? null,
      }
    : null;

  /* ── No Show count — same records as the Patient Library No Show Registry ── */
  const noShowCount = (await getNoShowRegistry(await noShowScopeFor(user), patient.id)).length;

  /* ── Patient timeline — finalization audit entries ───────────────────── */
  const appointmentIds = await prisma.appointment.findMany({
    where: { patientId: patient.id },
    select: { id: true },
  }).then((rows) => rows.map((r) => r.id));

  const rawTimeline = await prisma.auditLog.findMany({
    where: {
      action: "FINALIZE_CONSULTATION",
      entityId: { in: appointmentIds },
    },
    orderBy: { timestamp: "desc" },
    take: 20,
  });

  const timelineEntries = rawTimeline.map((entry) => {
    let completedBy: string | null = null;
    let completedAt: string | null = null;
    try {
      const parsed = JSON.parse(entry.newValue ?? "{}");
      completedBy = parsed.completedBy ?? null;
      completedAt = parsed.completedAt ?? null;
    } catch {}
    return {
      id: entry.id,
      action: entry.action,
      entityId: entry.entityId,
      completedBy,
      completedAt: completedAt ?? entry.timestamp.toISOString(),
    };
  });

  /* ── Serialise visits for client (previous = strictly before today) ──── */
  const serialVisits: SerialVisit[] = dispensedVisits
    .map((v, i) => ({
      id:            v.id,
      date:          v.date.toISOString(),
      visitType:     v.visitType ?? null,
      status:        v.status as "IN_PROGRESS" | "CLOSED",
      visitNumber:   totalVisits - i,
      hospital:      v.hospital ?? null,
      doctor:        v.doctor   ?? null,
      chiefComplaint: v.generalExam?.chiefComplaint ?? null,
      diagnoses:     v.diagnoses,
      hasEmrData:    !!v.generalExam,
    }))
    .filter((sv) => new Date(sv.date) < todayStart);

  /* ── Today's visit summary — shown when today's visit is finalized ───── */
  let todayVisitSummary: LastVisitSummary | null = null;
  if (todayVisitRecord && todayVisitRecord.status === "CLOSED") {
    const [tHosp, tDoc, tGenExam, tDiags, tMeds, tInvOrders] = await Promise.all([
      prisma.hospital.findUnique({ where: { id: todayVisitRecord.hospitalId }, select: { name: true } }),
      prisma.doctor.findUnique({ where: { id: todayVisitRecord.doctorId }, select: { name: true } }),
      prisma.generalExamination.findUnique({ where: { visitId: todayVisitRecord.id }, select: { chiefComplaint: true, allergies: true } }),
      prisma.diagnosis.findMany({ where: { visitId: todayVisitRecord.id }, select: { id: true, description: true, icd10Code: true, laterality: true, status: true, provisional: true } }),
      prisma.medication.findMany({ where: { visitId: todayVisitRecord.id }, select: { id: true, drugName: true, dosage: true, frequency: true, duration: true, laterality: true } }),
      prisma.investigationOrder.findMany({ where: { visitId: todayVisitRecord.id }, select: { id: true, category: true, testName: true, priority: true, laterality: true, status: true, notes: true, resultRef: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    ]);
    todayVisitSummary = {
      id:             todayVisitRecord.id,
      date:           todayVisitRecord.date.toISOString(),
      visitType:      todayVisitRecord.visitType ?? null,
      hospitalName:   tHosp?.name ?? null,
      doctorName:     tDoc?.name ?? null,
      chiefComplaint:      tGenExam?.chiefComplaint ?? null,
      allergies:           tGenExam?.allergies ?? null,
      diagnoses:           tDiags,
      medications:         tMeds,
      investigations:      tInvOrders.map((o) => ({ ...o, createdAt: o.createdAt.toISOString() })),
      procedureName:       (todayVisitRecord as any).procedureName ?? null,
      procedureNotes:      (todayVisitRecord as any).procedureNotes ?? null,
      procedureLaterality: (todayVisitRecord as any).procedureLaterality ?? null,
      followUpDate:        (todayVisitRecord as any).followUpDate ? (todayVisitRecord as any).followUpDate.toISOString() : null,
      inViewOf:            (todayVisitRecord as any).inViewOf ?? null,
      referralEnabled:     (todayVisitRecord as any).referralEnabled ?? false,
      referralNote:        (todayVisitRecord as any).referralNote ?? null,
      adviseNotes:         (todayVisitRecord as any).adviseNotes ?? null,
    };
  }

  /* ── Last visit full detail (summary + investigations) ───────────────── */
  // "Last visit" = the most recent visit BEFORE today; today's visit lives
  // under the Today's Visit button, not in history.
  const lastPastVisit = dispensedVisits.find((v) => v.date < todayStart) ?? null;
  let lastVisitSummary: LastVisitSummary | null = null;
  if (lastPastVisit) {
    const [hosp, doc, genExam, diags, meds, invOrders] = await Promise.all([
      prisma.hospital.findUnique({ where: { id: lastPastVisit.hospitalId }, select: { name: true } }),
      prisma.doctor.findUnique({ where: { id: lastPastVisit.doctorId }, select: { name: true } }),
      prisma.generalExamination.findUnique({ where: { visitId: lastPastVisit.id }, select: { chiefComplaint: true, allergies: true } }),
      prisma.diagnosis.findMany({ where: { visitId: lastPastVisit.id }, select: { id: true, description: true, icd10Code: true, laterality: true, status: true, provisional: true } }),
      prisma.medication.findMany({ where: { visitId: lastPastVisit.id }, select: { id: true, drugName: true, dosage: true, frequency: true, duration: true, laterality: true } }),
      prisma.investigationOrder.findMany({ where: { visitId: lastPastVisit.id }, select: { id: true, category: true, testName: true, priority: true, laterality: true, status: true, notes: true, resultRef: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    ]);

    lastVisitSummary = {
      id:             lastPastVisit.id,
      date:           lastPastVisit.date.toISOString(),
      visitType:      lastPastVisit.visitType ?? null,
      hospitalName:   hosp?.name ?? null,
      doctorName:     doc?.name ?? null,
      chiefComplaint:      genExam?.chiefComplaint ?? null,
      allergies:           genExam?.allergies ?? null,
      diagnoses:           diags,
      medications:         meds,
      investigations:      invOrders.map((o) => ({ ...o, createdAt: o.createdAt.toISOString() })),
      procedureName:       (lastPastVisit as any).procedureName ?? null,
      procedureNotes:      (lastPastVisit as any).procedureNotes ?? null,
      procedureLaterality: (lastPastVisit as any).procedureLaterality ?? null,
      followUpDate:        lastPastVisit.followUpDate ? lastPastVisit.followUpDate.toISOString() : null,
      inViewOf:            (lastPastVisit as any).inViewOf ?? null,
      referralEnabled:     (lastPastVisit as any).referralEnabled ?? false,
      referralNote:        (lastPastVisit as any).referralNote ?? null,
      adviseNotes:         (lastPastVisit as any).adviseNotes ?? null,
    };
  }

  /* ── Longitudinal visits (all past visits, newest-first) ────────────── */
  const pastVisits = dispensedVisits.filter((v) => v.date < todayStart);
  let longitudinalVisits: LongitudinalVisit[] = [];
  if (pastVisits.length > 0) {
    const pastVisitIds = pastVisits.map((v) => v.id);
    const [allDiags, allMeds, allInvs] = await Promise.all([
      prisma.diagnosis.findMany({
        where: { visitId: { in: pastVisitIds } },
        select: { visitId: true, description: true, status: true, laterality: true },
      }),
      prisma.medication.findMany({
        where: { visitId: { in: pastVisitIds } },
        select: { visitId: true, drugName: true, dosage: true, frequency: true, duration: true },
      }),
      prisma.investigationOrder.findMany({
        where: { visitId: { in: pastVisitIds } },
        select: { visitId: true, testName: true, status: true },
      }),
    ]);

    const diagsMap = new Map<string, typeof allDiags>(pastVisitIds.map((id) => [id, []]));
    const medsMap  = new Map<string, typeof allMeds>(pastVisitIds.map((id) => [id, []]));
    const invsMap  = new Map<string, typeof allInvs>(pastVisitIds.map((id) => [id, []]));
    for (const d of allDiags) diagsMap.get(d.visitId)?.push(d);
    for (const m of allMeds) medsMap.get(m.visitId)?.push(m);
    for (const i of allInvs) invsMap.get(i.visitId)?.push(i);

    longitudinalVisits = pastVisits.map((v) => ({
      id:             v.id,
      date:           v.date.toISOString(),
      visitType:      v.visitType ?? null,
      hospitalName:   (v as any).hospital?.name ?? null,
      chiefComplaint: v.generalExam?.chiefComplaint ?? null,
      diagnoses:      (diagsMap.get(v.id) ?? []).map((d) => ({ description: d.description, status: d.status, laterality: d.laterality })),
      medications:    (medsMap.get(v.id) ?? []).map((m) => ({ drugName: m.drugName, dosage: m.dosage, frequency: m.frequency, duration: m.duration })),
      investigations: (invsMap.get(v.id) ?? []).map((i) => ({ testName: i.testName, status: i.status })),
      followUpDate:   (v as any).followUpDate ? (v as any).followUpDate.toISOString() : null,
    }));
  }

  /* ── Prepend today's finalized visit to longitudinal list ───────────── */
  if (todayVisitSummary) {
    longitudinalVisits = [
      {
        id:             todayVisitSummary.id,
        date:           todayVisitSummary.date,
        visitType:      todayVisitSummary.visitType,
        hospitalName:   todayVisitSummary.hospitalName,
        chiefComplaint: todayVisitSummary.chiefComplaint,
        diagnoses:      todayVisitSummary.diagnoses.map((d) => ({ description: d.description, status: d.status, laterality: d.laterality })),
        medications:    todayVisitSummary.medications.map((m) => ({ drugName: m.drugName, dosage: m.dosage, frequency: m.frequency, duration: m.duration })),
        investigations: todayVisitSummary.investigations.map((i) => ({ testName: i.testName, status: i.status })),
        followUpDate:   todayVisitSummary.followUpDate,
      },
      ...longitudinalVisits,
    ];
  }

  /* ── Banner info ──────────────────────────────────────────────────────── */
  // Aadhaar — decrypt and mask; skip the all-zeros placeholder (no Aadhaar given)
  let aadhaarMasked: string | null = null;
  try {
    const aadhaarPlain = decryptAadhaar(patient.aadhaarEncrypted);
    if (aadhaarPlain && aadhaarPlain !== "000000000000") {
      aadhaarMasked = maskAadhaar(aadhaarPlain);
    }
  } catch {}

  const bannerItems = [
    patient.mobile
      ? { icon: <Phone size={13} />, label: patient.mobile }
      : null,
    patient.occupation
      ? { icon: <Briefcase size={13} />, label: patient.occupation }
      : null,
    aadhaarMasked
      ? { icon: <IdCard size={13} />, label: `Aadhaar: ${aadhaarMasked}` }
      : null,
    patient.registeredAt
      ? { icon: <MapPin size={13} />, label: patient.registeredAt.name }
      : null,
    firstVisit
      ? { icon: <Calendar size={13} />, label: `First: ${format(new Date(firstVisit.date), "dd MMM yyyy")}` }
      : null,
    lastVisit
      ? { icon: <Calendar size={13} />, label: `Last: ${format(new Date(lastVisit.date), "dd MMM yyyy")}` }
      : null,
  ].filter(Boolean) as { icon: React.ReactNode; label: string }[];

  // Opened from IPD: "Open Patient File" replaces Today's Visit / View Last Visit EMR
  let ipdFileHref: string | null = null;
  // First time: "Create Patient File" asks which tabs the file gets
  let ipdCreate: { admissionId: string; type: string; hasCounselling: boolean; visitDate: string } | null = null;
  if (source === "ipd" && userCan(user, "ipd.view")) {
    const ipdScope = await visitRecordScope(user);
    const adm = ipdScope ? await prisma.ipdAdmission.findFirst({
      where: { patientId: patient.id, visit: { ...ipdScope, finalizedAt: { not: null } } },
      orderBy: { admittedOn: "desc" },
      select: { id: true, fileCreatedAt: true, admissionType: true, counsellingVisitId: true, visit: { select: { date: true } } },
    }) : null;
    if (adm) ipdFileHref = `/ipd/${adm.id}?returnTo=${encodeURIComponent(profileReturnPath)}`;
    if (adm && !adm.fileCreatedAt && userCan(user, "ipd.edit")) {
      ipdCreate = { admissionId: adm.id, type: adm.admissionType, hasCounselling: !!adm.counsellingVisitId, visitDate: adm.visit.date.toISOString() };
    }
  }
  // Opened from OT: "Open OT Notes" takes the user back to the operation's OT notes
  let ipdFileLabel: string | undefined;
  if (source === "ot" && userCan(user, "ot.view")) {
    const otScope = await visitRecordScope(user);
    const fromId = ot || returnTo?.match(/^\/ot\/([^/?#]+)/)?.[1];
    const adm = otScope ? await prisma.ipdAdmission.findFirst({
      where: { patientId: patient.id, shiftedToOtAt: { not: null }, visit: { ...otScope, finalizedAt: { not: null } }, ...(fromId ? { id: fromId } : {}) },
      orderBy: { shiftedToOtAt: "desc" },
      select: { id: true },
    }) : null;
    if (adm) { ipdFileHref = `/ot/${adm.id}`; ipdFileLabel = "Open OT Notes"; }
  }

  return (
    <div className="fade-in pb-12">
      {/* ── Patient banner — full width ──────────────────────────────── */}
      <div
        className="rounded-2xl px-6 py-5 mb-5 text-white"
        style={{ background: "linear-gradient(135deg, var(--color-primary-800) 0%, var(--color-primary-600) 100%)" }}
      >
        <div className="flex items-start gap-4">
          {/* Avatar */}
          {patient.photoUrl ? (
            <img
              src={fileHref(patient.photoUrl)!}
              alt={patient.name}
              className="w-14 h-14 rounded-2xl object-cover shrink-0 ring-2 ring-white/30"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center text-xl font-bold shrink-0">
              {initials}
            </div>
          )}

          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div>
                <h1 className="text-lg sm:text-xl font-bold leading-tight">{patient.name}</h1>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="font-mono text-caption sm:text-caption bg-white/10 px-2 py-0.5 rounded" title="UDID (Doctor ID)">
                    <Hash size={9} className="inline mr-0.5" />{patient.udid ?? "—"}
                  </span>
                  {patient.uhid && (
                    <span className="font-mono text-caption sm:text-caption bg-white/10 px-2 py-0.5 rounded" title="UHID (Hospital ID)">
                      <Hash size={9} className="inline mr-0.5" />{patient.uhid}
                    </span>
                  )}
                  <span className="text-label sm:text-sm text-white/80">
                    {patient.age}y · {patient.sex.charAt(0) + patient.sex.slice(1).toLowerCase()}
                  </span>
                  <span className={`text-caption sm:text-caption font-semibold px-2.5 py-0.5 rounded-full ${CATEGORY_STYLES[patient.category] ?? CATEGORY_STYLES.GENERAL}`}>
                    {patient.category}
                  </span>
                </div>
              </div>
              {(userCan(user, "patients.edit") || userCan(user, "patients.delete")) && (
                <div className="flex items-center gap-1 shrink-0">
                  {userCan(user, "patients.edit") && <EditPatientButton
                    patientId={patient.id}
                    className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                    defaultValues={{
                      name: patient.name,
                      age: patient.age,
                      sex: patient.sex,
                      mobile: patient.mobile,
                      category: patient.category,
                      occupation: patient.occupation ?? null,
                      notes: patient.notes ?? null,
                      address: patient.address ?? null,
                      city: patient.city ?? null,
                      state: patient.state ?? null,
                      pincode: patient.pincode ?? null,
                    }}
                  />}
                  {userCan(user, "patients.delete") && <DeletePatientButton
                    patientId={patient.id}
                    patientName={patient.name}
                    patientCode={patient.udid || patient.uhid || patient.id}
                    redirectTo="/patients"
                    className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/10 hover:text-red-300"
                  />}
                </div>
              )}
            </div>

            {/* Extra info chips */}
            {(bannerItems.length > 0 || patient.aadhaarPhotoUrl) && (
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-caption sm:text-xs text-white/70">
                {bannerItems.map((item, i) => (
                  <span key={i} className="flex items-center gap-1.5">
                    <span className="text-white/50">{item.icon}</span>
                    {item.label}
                  </span>
                ))}
                {patient.aadhaarPhotoUrl && (
                  <a
                    href={fileHref(patient.aadhaarPhotoUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 underline underline-offset-2 hover:text-white transition-colors"
                  >
                    <span className="text-white/50"><IdCard size={13} /></span>
                    View Aadhaar Card
                  </a>
                )}
              </div>
            )}
            {patient.notes && (
              <div className="flex items-start gap-1.5 mt-2 text-caption sm:text-xs text-white/70">
                <span className="text-white/50 mt-0.5 shrink-0"><FileText size={13} /></span>
                <span className="whitespace-pre-wrap"><span className="font-semibold text-white/55">Notes:</span> {patient.notes}</span>
              </div>
            )}
            {/* Referral info */}
            {(patient.referredBy || patient.referralPatient) && (
              <div className="flex items-start gap-1.5 mt-2 text-caption sm:text-xs text-white/70">
                <span className="text-white/50 mt-0.5 shrink-0"><Link2 size={13} /></span>
                <span>
                  <span className="font-semibold text-white/55">Referred by:</span>{" "}
                  {patient.referralPatient ? (
                    <>
                      <a
                        href={`/patients/${patient.referralPatient.udid}`}
                        className="underline underline-offset-2 hover:text-white transition-colors"
                      >
                        {patient.referralPatient.name}
                      </a>
                      {" "}
                      <span className="text-white/45 font-mono text-caption">({patient.referralPatient.udid})</span>
                      {patient.referralRelationship && (
                        <span className="ml-1 px-1.5 py-0.5 rounded-full bg-white/10 text-white/60 text-caption">
                          {patient.referralRelationship}
                        </span>
                      )}
                    </>
                  ) : (
                    patient.referredBy
                  )}
                </span>
              </div>
            )}
            {/* Related patients — those who listed this patient as their referrer */}
            {(patient.referredPatients?.length ?? 0) > 0 && (
              <div className="flex items-start gap-1.5 mt-2 text-caption sm:text-xs text-white/70">
                <span className="text-white/50 mt-0.5 shrink-0"><Users size={13} /></span>
                <span>
                  <span className="font-semibold text-white/55">Related patients:</span>{" "}
                  {patient.referredPatients!.map((rp, i) => (
                    <span key={rp.id}>
                      {i > 0 && <span className="text-white/35">, </span>}
                      <a
                        href={`/patients/${rp.udid}`}
                        className="underline underline-offset-2 hover:text-white transition-colors"
                      >
                        {rp.name}
                      </a>
                      {rp.referralRelationship && (
                        <span className="ml-1 px-1.5 py-0.5 rounded-full bg-white/10 text-white/60 text-caption">
                          {rp.referralRelationship}
                        </span>
                      )}
                    </span>
                  ))}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Dashboard grid: sidebar left + main content right ─────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] xl:grid-cols-[380px_1fr] 2xl:grid-cols-[420px_1fr] gap-5">

        {/* Left column — stats + action shortcuts */}
        <div className="flex flex-col gap-4">
          <PatientActionsPanel
            patientId={patient.id}
            patientName={patient.name}
            udid={udid}
            totalVisits={completedVisitCount}
            firstVisitDate={firstVisit?.date.toISOString() ?? null}
            lastVisitDate={lastVisit && completedVisitCount > 1 ? lastVisit.date.toISOString() : null}
            noShowCount={noShowCount}
            layout="column"
            canViewTreatment={userCan(user, "emr.medications.view") || userCan(user, "emr.medications.edit")}
            canViewSpectacles={userCan(user, "refraction.view")}
            invPerms={{
              view:   userCan(user, "investigations.view"),
              upload: userCan(user, "emr.labReports.upload") || userCan(user, "emr.labReports.edit") || userCan(user, "investigations.edit") || userCan(user, "emr.edit"),
              remove: userCan(user, "emr.labReports.edit") || userCan(user, "investigations.edit") || userCan(user, "emr.edit"),
              notes:  userCan(user, "investigations.create") || userCan(user, "investigations.edit") || userCan(user, "emr.edit"),
              order:  userCan(user, "investigations.create"),
            }}
          />
        </div>

        {/* Right column — visit buttons, summary, history */}
        <div className="min-w-0">
          <PatientProfileClient
            udid={udid}
            visits={serialVisits}
            todayVisit={todayVisit}
            todayAppointmentId={todayAppointmentId}
            hasRequestedAppt={hasRequestedAppt}
            userRole={user.role}
            canOpenTodayVisit={user.role === "DOCTOR" || (userCan(user, "emr.view") && canRecordRefraction(user))}
          allowEmrEdit={source !== "total-dispensed"}
            showTodayVisit={showTodayVisit}
            ipdFileHref={ipdFileHref}
            ipdFileLabel={ipdFileLabel}
            ipdCreate={ipdCreate}
            timelineEntries={timelineEntries}
            todayVisitSummary={todayVisitSummary}
            lastVisitSummary={lastVisitSummary}
            longitudinalVisits={longitudinalVisits}
            profileReturnPath={profileReturnPath}
          />
          {/* No Copilot slot here, deliberately.

              Mounting one on this page put a SECOND Copilot iframe on the same
              visit: each iframe sends its own PPMS_INIT, and PPMS_INIT is what
              auto-starts the analysis, so opening the profile re-ran the whole
              AI bundle a visit had already paid for on the EMR page. Exactly
              one iframe per visit, on the EMR page, is the rule.

              The AI patient profile card went with it. It only READS the
              shared card store; the thing that FILLS the store is that same
              iframe, so keeping the card without the iframe would render an
              empty card, and keeping the iframe to fill it is the cost we are
              removing. */}
        </div>
      </div>
    </div>
  );
}
