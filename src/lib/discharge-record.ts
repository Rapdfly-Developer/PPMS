// Server-only: what a discharge summary takes from the records: the Ophthal tab as it stood at
// admission ("Examination on admission") and the patient's investigations.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istTodayStr } from "@/lib/ist";
import { isEmrCopy } from "@/lib/ipd-emr-copy";
import { hasOphthal, onlyOphthal } from "@/lib/print-sections";
import { SUPERSEDED } from "@/lib/counselling";
import { invListFromOrders, type AdmissionOphthal, type DischargeInvestigation, type LastDoctorNote } from "@/lib/ipd";

type VisitLike = Record<string, unknown>;

/**
 * The visit the patient was admitted from; if its Ophthal tab is empty, the doctor's note written on the day
 * of admission, then the last earlier visit that has one. Nothing recorded after the admission day is used.
 */
export async function loadAdmissionOphthal(admissionId: string, scope: Prisma.VisitWhereInput): Promise<AdmissionOphthal | null> {
  const a = await prisma.ipdAdmission.findFirst({
    where: { id: admissionId, visit: scope },
    select: {
      visitId: true, patientId: true, admittedOn: true,
      visit: { select: { date: true } },
      doctorNotes: { where: { data: { not: null } }, orderBy: { createdAt: "asc" }, select: { createdAt: true, data: true } },
    },
  });
  if (!a) return null;
  const visits = await prisma.visit.findMany({
    where: { patientId: a.patientId, ...scope, date: { lte: a.visit.date } },
    orderBy: { date: "desc" },
    take: 8,
    select: {
      id: true, date: true, gonioNotes: true, oculoplasty: true,
      visualAcuity: true, refraction: true, colourVisionCS: true, anteriorSegment: true, posteriorSegment: true,
      iopReadings: { orderBy: { takenAt: "desc" } }, tearFilm: true, lacrimalSac: true, diplopiaChart: true, hessChart: true,
    },
  });
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as VisitLike;
  const own = visits.find((v) => v.id === a.visitId);
  if (own && hasOphthal(plain(own))) return { from: "visit", at: own.date.toISOString(), data: onlyOphthal(plain(own)) };
  const admittedDay = istTodayStr(a.admittedOn);
  for (const n of a.doctorNotes) {
    if (istTodayStr(n.createdAt) !== admittedDay) continue;
    let copy: unknown = null;
    try { copy = JSON.parse(n.data ?? ""); } catch { /* not a copy of the EMR */ }
    if (isEmrCopy(copy) && hasOphthal(copy.visit)) return { from: "note", at: n.createdAt.toISOString(), data: onlyOphthal(copy.visit) };
  }
  const earlier = visits.find((v) => v.id !== a.visitId && hasOphthal(plain(v)));
  return earlier ? { from: "earlier", at: earlier.date.toISOString(), data: onlyOphthal(plain(earlier)) } : null;
}

/** The patient's investigations with the doctor's notes, as the file lists them: kept in the summary at signing. */
export async function loadDischargeInvestigations(patientId: string, scope: Prisma.VisitWhereInput): Promise<DischargeInvestigation[]> {
  const orders = await prisma.investigationOrder.findMany({
    where: { visit: { patientId, ...scope }, status: { not: SUPERSEDED } },
    orderBy: { createdAt: "desc" },
    select: { id: true, testName: true, laterality: true, resultRef: true, resultAt: true, updatedAt: true, createdAt: true, doctorNotes: true },
  });
  return invListFromOrders(orders.map((o) => ({ ...o, resultAt: o.resultRef ? (o.resultAt ?? o.updatedAt) : null })));
}

/** The latest signed doctor's note: its Ophthal part (condition at discharge) and plan are kept in the summary at signing. */
export async function loadLastDoctorNote(admissionId: string): Promise<LastDoctorNote | null> {
  const notes = await prisma.ipdDoctorNote.findMany({
    where: { admissionId, data: { not: null } }, orderBy: { createdAt: "desc" }, take: 5, select: { createdAt: true, byName: true, data: true },
  });
  for (const n of notes) {
    let copy: unknown = null;
    try { copy = JSON.parse(n.data ?? ""); } catch { /* not a copy of the EMR */ }
    if (isEmrCopy(copy)) return { at: n.createdAt.toISOString(), by: n.byName, copy };
  }
  return null;
}
