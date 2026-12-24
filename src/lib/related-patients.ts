// Server only: the patients linked to each of these patients, from both sides of the link.
import { prisma } from "@/lib/prisma";
import { oppositeRelation, type RelatedPatient } from "@/lib/relations";

export async function loadRelatedPatients(patientIds: string[]): Promise<Map<string, RelatedPatient[]>> {
  const map = new Map<string, RelatedPatient[]>();
  if (!patientIds.length) return map;
  const person = { id: true, udid: true, name: true, sex: true } as const;
  const rows = await prisma.patient.findMany({
    where: { id: { in: patientIds }, OR: [{ referralPatientId: { not: null } }, { referredPatients: { some: {} } }, { links: { some: {} } }, { linkedFrom: { some: {} } }] },
    select: {
      id: true, referralRelationship: true,
      referralPatient: { select: person },
      referredPatients: { select: { ...person, referralRelationship: true }, orderBy: { createdAt: "asc" } },
      links: { select: { id: true, relation: true, related: { select: person } }, orderBy: { createdAt: "asc" } },
      linkedFrom: { select: { id: true, relation: true, patient: { select: person } }, orderBy: { createdAt: "asc" } },
    },
  });
  for (const p of rows) {
    const list: RelatedPatient[] = [];
    if (p.referralPatient) list.push({ id: p.referralPatient.id, udid: p.referralPatient.udid, name: p.referralPatient.name, relation: p.referralRelationship?.trim() ?? "" });
    for (const r of p.referredPatients) list.push({ id: r.id, udid: r.udid, name: r.name, relation: oppositeRelation(r.referralRelationship, r.sex) });
    for (const l of p.links) list.push({ id: l.related.id, udid: l.related.udid, name: l.related.name, relation: l.relation, linkId: l.id });
    for (const l of p.linkedFrom) list.push({ id: l.patient.id, udid: l.patient.udid, name: l.patient.name, relation: oppositeRelation(l.relation, l.patient.sex), linkId: l.id });
    // Each person once
    map.set(p.id, list.filter((x, i) => list.findIndex((y) => y.id === x.id) === i));
  }
  return map;
}
