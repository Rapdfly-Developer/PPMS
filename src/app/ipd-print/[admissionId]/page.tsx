import { notFound } from "next/navigation";
import { requireUser, userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { visitRecordScope } from "@/lib/patient-access";
import { isDischargeData } from "@/lib/ipd";
import { isEmrCopy } from "@/lib/ipd-emr-copy";
import { DischargeDocument } from "../../(app)/ipd/[admissionId]/DischargeDocument";
import { PrintBar } from "./PrintBar";
import { loadAdmissionOphthal } from "@/lib/discharge-record";
import { getVisitEmrData } from "../../(app)/patients/[udid]/emr-viewer-action";
import { withDoctorTitles } from "@/lib/doctor-titles";

export const metadata = { title: "Discharge Summary" };

/** Printable discharge summary, outside the app shell so only the document prints. */
export default async function DischargePrintPage({ params, searchParams }: { params: Promise<{ admissionId: string }>; searchParams: Promise<{ print?: string }> }) {
  const { admissionId } = await params;
  const { print } = await searchParams;
  const user = await requireUser();
  if (!userCan(user, "ipd.print") && !userCan(user, "ot.print")) notFound();
  const scope = await visitRecordScope(user);
  if (!scope) notFound();

  const a = await prisma.ipdAdmission.findFirst({
    where: { id: admissionId, visit: { ...scope, finalizedAt: { not: null } } },
    include: {
      forms: { where: { key: "discharge" } },
      doctorNotes: { where: { data: { not: null } }, orderBy: { createdAt: "desc" }, take: 5 },
      visit: {
        select: {
          hospital: { select: { name: true, address: true, contact: true, logoUrl: true } },
          doctor: { select: { name: true, qualifications: true, medicalRegNumber: true } },
          patient: { select: { id: true, name: true, udid: true, uhid: true, age: true, sex: true, mobile: true } },
          patientId: true,
        },
      },
    },
  });
  if (!a) notFound();

  const form = a.forms[0];
  let summary: unknown = null;
  try { summary = form ? JSON.parse(form.data) : null; } catch { summary = null; }
  const v = a.visit;

  if (!isDischargeData(summary)) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <p className="text-sm text-gray-600">Save the discharge summary in the patient file first, then print it.</p>
      </main>
    );
  }

  // The EMR summary section: the patient's latest EMR visit up to the discharge, loaded here so it is ready before printing
  const latest = await prisma.visit.findFirst({
    where: { patientId: v.patientId, ...scope, date: { lte: a.dischargedAt ?? new Date() } },
    orderBy: { date: "desc" },
    select: { id: true, date: true, generalExam: { select: { chiefComplaint: true } }, diagnoses: { select: { description: true, laterality: true }, orderBy: { createdAt: "asc" } } },
  });
  const latestVisit = latest ? { id: latest.id, date: latest.date.toISOString(), complaint: latest.generalExam?.chiefComplaint ?? null, diagnoses: latest.diagnoses } : null;
  const latestVisitData = latest ? await getVisitEmrData(latest.id) : null;
  // Condition at discharge: the last signed doctor's note
  const note = a.doctorNotes.map((n) => { try { return { n, copy: JSON.parse(n.data ?? "") as unknown }; } catch { return null; } }).find((x) => x && isEmrCopy(x.copy));
  const lastNote = note && isEmrCopy(note.copy) ? { at: note.n.createdAt.toISOString(), by: note.n.byName, copy: note.copy } : null;

  return (
    <main className="min-h-screen bg-gray-100 print:bg-white">
      <style>{"@page { size: A4; margin: 10mm 0; }"}</style>
      <PrintBar autoPrint={print !== "0"} />
      <div className="py-6 print:py-0">
        <div className="mx-auto w-fit shadow-sm print:shadow-none">
          <DischargeDocument
            s={summary}
            h={await withDoctorTitles(a.visitId, {
              hospital: v.hospital.name, address: v.hospital.address, contact: v.hospital.contact, logoUrl: v.hospital.logoUrl,
              // The heading as the summary shows on screen, in OT and in IPD
              email: null, specialty: null,
              doctor: v.doctor.name, qualifications: v.doctor.qualifications, regNo: v.doctor.medicalRegNumber,
              patient: { name: v.patient.name, age: v.patient.age, sex: v.patient.sex, id: v.patient.uhid ?? v.patient.udid ?? v.patient.id, mobile: v.patient.mobile },
              fileNo: a.fileNo, ward: a.ward, wardType: a.wardType, floor: a.floor,
              type: a.admissionType, typeOther: a.admissionTypeOther,
              admittedOn: a.admittedOn.toISOString(),
              signed: a.status === "DISCHARGED" && a.dischargedBy ? { by: a.dischargedBy, at: (form.frozenAt ?? a.dischargedAt ?? new Date()).toISOString() } : null,
              latestVisit, latestVisitData, lastNote,
              admissionOphthal: a.status === "DISCHARGED" ? null : await loadAdmissionOphthal(a.id, scope),
            })}
          />
        </div>
      </div>
    </main>
  );
}
