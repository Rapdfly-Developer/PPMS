import { requirePermission, userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { visitRecordScope } from "@/lib/patient-access";
import { loadIpdRows } from "@/lib/inpatient-lists";
import { IpdClient } from "./IpdClient";
import { parsePaymentDocs } from "@/lib/counselling";
import { parseCounsellingImplant } from "@/lib/counselling-sheets";
import type { UpcomingRow } from "./UpcomingList";

export const metadata = { title: "IPD" };

export default async function IpdPage() {
  const user = await requirePermission("ipd.view");
  const scope = (await visitRecordScope(user)) ?? { id: "__no_scope__" };

  const rows = await loadIpdRows(user);

  // Upcoming: Fit for surgery (with or without the advance), date confirmed, not yet admitted
  const partial = await prisma.counsellingRecord.findMany({
    where: { fitForSurgery: true, surgeryDeferred: false, visit: { ...scope, finalizedAt: { not: null } } },
    orderBy: { dateOfSurgery: "asc" },
    include: {
      visit: {
        select: {
          id: true, patientId: true, date: true, advisedSurgeryName: true, advisedSurgeryEye: true, advisedSurgeryAnaesthesia: true, advisedSurgeryDate: true, advisedSurgeryNotes: true, advisedSurgeryImplant: true,
          patient: { select: { id: true, name: true, udid: true, uhid: true, age: true, sex: true, photoUrl: true } },
          doctor: { select: { name: true } },
          diagnoses: { select: { description: true, laterality: true }, orderBy: { createdAt: "asc" } },
        },
      },
    },
  });
  const admitted = await prisma.ipdAdmission.findMany({
    where: { patientId: { in: partial.map((r) => r.visit.patientId) } },
    select: { patientId: true, status: true, counsellingVisitId: true },
  });
  const upcoming: UpcomingRow[] = partial
    .filter((r) => !admitted.some((a) => a.counsellingVisitId === r.visitId || (a.patientId === r.visit.patientId && a.status !== "DISCHARGED")))
    // Each patient is listed once (their nearest surgery date)
    .filter((r, i, all) => all.findIndex((x) => x.visit.patientId === r.visit.patientId) === i)
    .map((r) => ({
      visitId: r.visitId,
      visitDate: r.visit.date.toISOString(),
      patient: { ...r.visit.patient, udid: r.visit.patient.udid ?? r.visit.patient.id },
      doctor: r.visit.doctor.name,
      diagnoses: r.visit.diagnoses,
      surgery: r.visit.advisedSurgeryName,
      laterality: r.visit.advisedSurgeryEye,
      anaesthesia: r.visit.advisedSurgeryAnaesthesia,
      surgeryNotes: r.visit.advisedSurgeryNotes,
      implant: r.implant ?? r.visit.advisedSurgeryImplant,
      implantInfo: parseCounsellingImplant(r.implantDetails),
      dateOfSurgery: (r.dateOfSurgery ?? r.visit.advisedSurgeryDate)?.toISOString() ?? null,
      paymentMode: r.paymentMode,
      paymentType: r.paymentType,
      schemeName: r.schemeName,
      policyNumber: r.policyNumber,
      paymentDocs: parsePaymentDocs(r.paymentDocs),
      estimateAmount: r.estimateAmount != null ? Number(r.estimateAmount) : null,
      advancePaid: r.advancePaid != null ? Number(r.advancePaid) : null,
      advanceReceived: r.advanceReceived,
      investigationDetails: r.investigationDetails,
      reportsValidUntil: r.reportsValidUntil?.toISOString() ?? null,
      fitByName: r.fitByName,
      eligible: r.eligibleForSurgery,
      fitAt: r.doctorReviewedAt?.toISOString() ?? null,
    }));

  return <IpdClient rows={rows} upcoming={upcoming} canViewCounselling={userCan(user, "counselling.view")} />;
}
