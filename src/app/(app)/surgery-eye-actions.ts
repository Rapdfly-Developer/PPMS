"use server";

// Gives a surgery that was recorded without an eye its laterality. It only fills what is missing;
// changing an eye that is already recorded is done in the OT notes (surgery details).
import { prisma } from "@/lib/prisma";
import { requireAnyPermission } from "@/lib/rbac";
import { visitRecordScope } from "@/lib/patient-access";
import { writeAudit } from "@/lib/audit";
import { revalidatePath } from "next/cache";
import { EYE_NEEDED, isSurgeryEye } from "@/lib/surgery-eye";

type Result = { error?: string };

function refreshAll() {
  revalidatePath("/ipd", "layout");
  revalidatePath("/ot", "layout");
  revalidatePath("/counselling", "layout");
  revalidatePath("/emr/[udid]", "page");
}

/** From the IPD file or OT: the file, and its counselling and advised surgery where they have no eye either. */
export async function setAdmissionEye(admissionId: string, eye: string): Promise<Result> {
  const user = await requireAnyPermission("ipd.edit", "ipd.shiftOt", "ot.notes", "ot.verify", "ot.operate");
  if (!isSurgeryEye(eye)) return { error: EYE_NEEDED };
  const scope = await visitRecordScope(user);
  const a = scope && await prisma.ipdAdmission.findFirst({
    where: { id: admissionId, visit: { ...scope, finalizedAt: { not: null } } },
    select: { status: true, laterality: true, visitId: true, counsellingVisitId: true },
  });
  if (!a) return { error: "Patient not found." };
  if (a.status === "DISCHARGED") return { error: "The patient is discharged; the file is read-only." };
  if (a.laterality) return a.laterality === eye ? {} : { error: `The eye is already recorded as ${a.laterality}. Change it in the OT notes.` };
  const advised = a.counsellingVisitId ? (await prisma.visit.findUnique({ where: { id: a.counsellingVisitId }, select: { advisedSurgeryEye: true } }))?.advisedSurgeryEye : null;
  if (advised && advised !== eye) return { error: `Counselling has this surgery as ${advised}. Pick ${advised}, or change the surgery details in the OT notes.` };
  await prisma.$transaction([
    prisma.ipdAdmission.update({ where: { id: admissionId }, data: { laterality: eye } }),
    ...(a.counsellingVisitId ? [
      prisma.counsellingRecord.updateMany({ where: { visitId: a.counsellingVisitId }, data: { laterality: eye } }),
      prisma.visit.updateMany({ where: { id: a.counsellingVisitId, surgeryAdvised: true }, data: { advisedSurgeryEye: eye } }),
    ] : []),
  ]);
  await writeAudit(user.id, "IpdAdmission", admissionId, "SURGERY_DETAILS_CHANGED", { laterality: eye, detail: `Eye: ${eye}` }, { moduleName: "IPD", userName: user.name });
  refreshAll();
  return {};
}

/** From Counselling: the advised surgery, and an open file made from this counselling that has no eye either. */
export async function setCounsellingEye(visitId: string, eye: string): Promise<Result> {
  const user = await requireAnyPermission("counselling.fit", "counselling.eligible");
  if (!isSurgeryEye(eye)) return { error: EYE_NEEDED };
  const scope = await visitRecordScope(user);
  const v = scope && await prisma.visit.findFirst({
    where: { id: visitId, ...scope, surgeryAdvised: true, finalizedAt: { not: null } },
    select: { advisedSurgeryEye: true },
  });
  if (!v) return { error: "Counselling record not found." };
  if (v.advisedSurgeryEye) return v.advisedSurgeryEye === eye ? {} : { error: `The eye is already recorded as ${v.advisedSurgeryEye}.` };
  await prisma.$transaction([
    prisma.visit.update({ where: { id: visitId }, data: { advisedSurgeryEye: eye } }),
    prisma.counsellingRecord.updateMany({ where: { visitId }, data: { laterality: eye } }),
    prisma.ipdAdmission.updateMany({ where: { counsellingVisitId: visitId, laterality: null, status: { not: "DISCHARGED" } }, data: { laterality: eye } }),
  ]);
  await writeAudit(user.id, "CounsellingRecord", visitId, "SURGERY_EYE_SET", { laterality: eye }, { moduleName: "Counselling", userName: user.name });
  refreshAll();
  return {};
}
