"use server";

// Linking two patients by relationship from the patient banner, in every module.

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireAnyPermission } from "@/lib/rbac";
import { patientRecordScope } from "@/lib/patient-access";
import { loadRelatedPatients } from "@/lib/related-patients";
import { writeAudit } from "@/lib/audit";
import { LINK_PERMS } from "@/lib/relations";

export interface LinkCandidate { id: string; name: string; udid: string | null; age: number; sex: string; mobile: string }

function refreshBanners() {
  revalidatePath("/patients", "layout");
  revalidatePath("/emr/[udid]", "page");
  revalidatePath("/counselling", "layout");
  revalidatePath("/ipd", "layout");
  revalidatePath("/ot", "layout");
}

/** Patients this user may open, by name, patient ID or mobile; the patient and those already linked are left out. */
export async function searchPatientsToLink(patientId: string, query: string): Promise<LinkCandidate[]> {
  const user = await requireAnyPermission(...LINK_PERMS);
  const q = query.trim();
  if (q.length < 2) return [];
  const scope = await patientRecordScope(user);
  if (!scope) return [];
  const linked = (await loadRelatedPatients([patientId])).get(patientId) ?? [];
  return prisma.patient.findMany({
    where: {
      AND: [
        scope,
        { id: { notIn: [patientId, ...linked.map((x) => x.id)] } },
        { OR: [{ name: { contains: q, mode: "insensitive" } }, { udid: { contains: q, mode: "insensitive" } }, { uhid: { contains: q, mode: "insensitive" } }, { mobile: { contains: q } }] },
      ],
    },
    select: { id: true, name: true, udid: true, age: true, sex: true, mobile: true },
    orderBy: { name: "asc" },
    take: 8,
  });
}

/** `relation`: what the related patient is to this one. It shows on both patients, turned around on the other. */
export async function linkPatients(patientId: string, relatedId: string, relation: string): Promise<{ error?: string }> {
  const user = await requireAnyPermission(...LINK_PERMS);
  const word = relation.trim().slice(0, 40);
  if (!word) return { error: "Choose the relationship." };
  if (patientId === relatedId) return { error: "A patient can't be linked to themselves." };
  const scope = await patientRecordScope(user);
  const found = scope ? await prisma.patient.count({ where: { AND: [scope, { id: { in: [patientId, relatedId] } }] } }) : 0;
  if (found !== 2) return { error: "You can only link patients you have access to." };
  const linked = (await loadRelatedPatients([patientId])).get(patientId) ?? [];
  if (linked.some((x) => x.id === relatedId)) return { error: "These patients are already linked." };
  await prisma.patientLink.create({ data: { patientId, relatedId, relation: word, createdBy: user.name } });
  await writeAudit(user.id, "Patient", patientId, "PATIENT_LINKED", { relatedId, relation: word }, { moduleName: "Patient", userName: user.name });
  refreshBanners();
  return {};
}

export async function unlinkPatients(linkId: string): Promise<{ error?: string }> {
  const user = await requireAnyPermission(...LINK_PERMS);
  const scope = await patientRecordScope(user);
  const link = scope && await prisma.patientLink.findFirst({ where: { id: linkId, OR: [{ patient: scope }, { related: scope }] } });
  if (!link) return { error: "This link was not found." };
  await prisma.patientLink.delete({ where: { id: link.id } });
  await writeAudit(user.id, "Patient", link.patientId, "PATIENT_UNLINKED", { relatedId: link.relatedId, relation: link.relation }, { moduleName: "Patient", userName: user.name });
  refreshBanners();
  return {};
}
