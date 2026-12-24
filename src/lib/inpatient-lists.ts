import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";
import { visitRecordScope } from "@/lib/patient-access";
import { completion, otRequiredKeys } from "@/lib/ipd";
import { operatedAt, otLastStop, otStage, otVerified } from "@/lib/ot";
import { reviewDayOf } from "@/lib/ipd-emr-copy";
import { istTodayStr } from "@/lib/ist";
import { NURSING_KEYS, nursesOf } from "@/lib/nurses";
import type { IpdRow } from "@/app/(app)/ipd/IpdClient";
import type { OtRow } from "@/app/(app)/ot/OtClient";

/*
 * A patient is in one place at a time: IPD (the ward) or OT. Shift to OT takes them off
 * today's IPD, and shifting back to the ward takes them off today's OT.
 */

/** The nurses handling each of these patients, by admission. */
async function loadNurses(admissions: { id: string; visit: { hospital: { id: string } } }[]): Promise<Map<string, string[]>> {
  if (!admissions.length) return new Map();
  const ids = admissions.map((a) => a.id);
  const [forms, doctors] = await Promise.all([
    prisma.ipdForm.findMany({ where: { admissionId: { in: ids }, key: { in: NURSING_KEYS } }, select: { admissionId: true, key: true, data: true } }),
    prisma.doctor.findMany({ where: { OR: [
      { hospitalLinks: { some: { hospitalId: { in: [...new Set(admissions.map((a) => a.visit.hospital.id))] } } } },
      { visits: { some: { ipdAdmission: { is: { id: { in: ids } } } } } },
    ] }, select: { name: true } }),
  ]);
  const doctorNames = doctors.map((d) => d.name);
  return new Map(ids.map((id) => [id, nursesOf(forms.filter((f) => f.admissionId === id), doctorNames)]));
}

/** IPD list. todayOnly = the IPD module's Today card: in the ward now, or discharged and not yet in the Patient Library. */
export async function loadIpdRows(user: SessionUser, todayOnly = false): Promise<IpdRow[]> {
  const scope = (await visitRecordScope(user)) ?? { id: "__no_scope__" };

  const now = new Date();
  // A patient enters IPD once the visit with a saved Admit tab is finalized and signed.
  const admissions = await prisma.ipdAdmission.findMany({
    where: { visit: { ...scope, finalizedAt: { not: null } }, ...(todayOnly ? { OR: [{ status: { not: "DISCHARGED" } }, { libraryAt: { gt: now } }] } : {}) },
    orderBy: { admittedOn: "desc" },
    include: {
      forms: { select: { key: true, frozen: true } },
      otCase: { select: { begunAt: true, endedAt: true, abortedAt: true } },
      visit: {
        select: {
          finalizedAt: true,
          patient: { select: { id: true, name: true, udid: true, uhid: true, age: true, sex: true, mobile: true, photoUrl: true } },
          doctor: { select: { name: true } },
          hospital: { select: { id: true, name: true, logoUrl: true } },
          diagnoses: { select: { description: true, laterality: true }, orderBy: { createdAt: "asc" } },
        },
      },
    },
  });

  // Each patient is listed once: their latest admission (admissions are newest first)
  const seenAdmitted = new Set<string>();
  const inOt = new Set((await prisma.ipdAdmission.findMany({
    where: { patientId: { in: admissions.map((a) => a.patientId) }, status: "IN_OT" },
    select: { patientId: true },
  })).map((a) => a.patientId));
  const rows = admissions.filter((a) => !seenAdmitted.has(a.patientId) && !!seenAdmitted.add(a.patientId)).map((a) => ({
    id: a.id,
    hospital: a.visit.hospital,
    patient: { ...a.visit.patient, udid: a.visit.patient.udid ?? a.visit.patient.id },
    doctor: a.visit.doctor.name,
    diagnoses: a.visit.diagnoses,
    type: a.admissionType,
    typeOther: a.admissionTypeOther,
    reason: a.admissionReason,
    surgery: a.surgery,
    laterality: a.laterality,
    implant: a.implant,
    anaesthesia: a.anaesthesia,
    admittedOn: a.admittedOn.toISOString(),
    surgeryDate: (operatedAt(a.otCase) ?? a.surgeryDate)?.toISOString() ?? null,
    expectedDischarge: a.expectedDischarge?.toISOString() ?? null,
    dischargedAt: a.dischargedAt?.toISOString() ?? null,
    ward: a.ward,
    wardType: a.wardType,
    floor: a.floor,
    fileNo: a.fileNo,
    status: a.status,
    aborted: !!a.otCase?.abortedAt,
    inIpd: !inOt.has(a.patientId) && (a.status !== "DISCHARGED" || (!!a.libraryAt && a.libraryAt > now)),
    ...completion(a.admissionType, a.forms, a.fileTabs),
  }));
  return todayOnly ? rows.filter((r) => r.inIpd) : rows;
}

/** Today's Queue, IPD tab: the patients in IPD whose latest follow up review date in the doctor's notes is today. */
export async function loadIpdReviewRows(user: SessionUser, today = istTodayStr()): Promise<IpdRow[]> {
  const rows = await loadIpdRows(user, true);
  const notes = await prisma.ipdDoctorNote.findMany({
    where: { admissionId: { in: rows.map((r) => r.id) }, data: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { admissionId: true, data: true },
  });
  return rows.filter((r) => reviewDayOf(notes.filter((n) => n.admissionId === r.id)) === today);
}

/** OT list. todayOnly = only those in OT now and the pre-op patients still in the ward (see otToday). */
export async function loadOtRows(user: SessionUser, todayOnly = false): Promise<OtRow[]> {
  const scope = (await visitRecordScope(user)) ?? { id: "__no_scope__" };

  // Files that reached OT, plus pre-op patients still in the ward (Upcoming placeholders)
  const admissions = await prisma.ipdAdmission.findMany({
    where: {
      visit: { ...scope, finalizedAt: { not: null } },
      ...(todayOnly
        ? { OR: [{ status: "IN_OT" }, { status: "ADMITTED", admissionType: "PRE_OP", shiftedToOtAt: null }] }
        : { OR: [{ shiftedToOtAt: { not: null } }, { status: "ADMITTED", admissionType: "PRE_OP" }] }),
    },
    orderBy: { admittedOn: "desc" },
    include: {
      forms: { select: { key: true, frozen: true } },
      otCase: true,
      visit: {
        select: {
          patient: { select: { id: true, name: true, udid: true, uhid: true, age: true, sex: true, photoUrl: true } },
          doctor: { select: { name: true } },
          hospital: { select: { id: true, name: true, logoUrl: true } },
        },
      },
    },
  });

  // Shown until the patient is discharged
  const nurses = await loadNurses(admissions.filter((a) => a.status !== "DISCHARGED"));

  return admissions.map((a) => {
    const c = a.otCase;
    const upcoming = a.status === "ADMITTED" && !a.shiftedToOtAt;
    const required = otRequiredKeys(a.admissionType, a.forms.map((f) => f.key), a.fileTabs);
    const verified = otVerified(c?.verified, a.forms);
    return {
      id: a.id,
      hospital: a.visit.hospital,
      patient: { ...a.visit.patient, udid: a.visit.patient.udid ?? a.visit.patient.id },
      doctor: a.visit.doctor.name,
      surgery: a.surgery,
      laterality: a.laterality,
      implant: a.implant,
      anaesthesia: a.anaesthesia,
      surgeryDate: a.surgeryDate?.toISOString() ?? null,
      admittedOn: a.admittedOn.toISOString(),
      ward: a.ward,
      fileNo: a.fileNo,
      ipdStatus: a.status,
      upcoming,
      stage: upcoming ? null : otStage(c && { ...c, verified }, required),
      sequence: c?.sequence ?? 0,
      shiftedToOtAt: a.shiftedToOtAt?.toISOString() ?? null,
      begunAt: c?.begunAt?.toISOString() ?? null,
      endedAt: c?.endedAt?.toISOString() ?? null,
      abortedAt: c?.abortedAt?.toISOString() ?? null,
      abortStep: c?.abortStep ?? null,
      abortReason: c?.abortReason ?? null,
      shiftedToWardAt: c?.shiftedToWardAt?.toISOString() ?? null,
      eventful: !!c?.eventful,
      stop: otLastStop(a.shiftedToOtAt, c, !!c?.dischargedFromOt),
      nurses: nurses.get(a.id) ?? [],
      // Forms: frozen in IPD while in the ward, verified again once in OT
      ...(upcoming ? completion(a.admissionType, a.forms, a.fileTabs) : { done: required.filter((k) => verified[k]).length, total: required.length }),
    };
  });
}
