// Server only: the patients linked to each of these patients, from both sides of the link.
import { prisma } from "@/lib/prisma";
import { oppositeRelation, type RelatedPatient } from "@/lib/relations";

export async function loadRelatedPatients(patientIds: string[]): Promise<Map<string, RelatedPatient[]>> {
  const map = new Map<string, RelatedPatient[]>();
  if (!patientIds.length) return map;
  const person = { id: true, udid: true, name: true, sex: true } as const;
  const rows = await prisma.patient.findMany({
    where: { id: { in: patientIds }, OR: [{ referralPatientId: { not: null } }, { referredPatients: { some: {} } }] },
    select: {
      id: true, referralRelationship: true,
      referralPatient: { select: person },
      referredPatients: { select: { ...person, referralRelationship: true }, orderBy: { createdAt: "asc" } },
    },
  });
  for (const p of rows) {
    const list: RelatedPatient[] = [];
    if (p.referralPatient) list.push({ id: p.referralPatient.id, udid: p.referralPatient.udid, name: p.referralPatient.name, relation: p.referralRelationship?.trim() ?? "" });
    for (const r of p.referredPatients) list.push({ id: r.id, udid: r.udid, name: r.name, relation: oppositeRelation(r.referralRelationship, r.sex) });
    map.set(p.id, list);
  }
  return map;
}
