// Server only: the day the operation of a counselling visit was really done (from OT).
import { prisma } from "@/lib/prisma";
import { operatedAt } from "@/lib/ot";

/** Null until the operation is completed (an aborted one does not count). */
export async function operatedOnFor(counsellingVisitId: string): Promise<string | null> {
  const files = await prisma.ipdAdmission.findMany({
    where: { counsellingVisitId, otCase: { is: { endedAt: { not: null }, abortedAt: null } } },
    select: { otCase: { select: { begunAt: true, endedAt: true } } },
  });
  const days = files.map((f) => operatedAt(f.otCase)).filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime());
  return days[0]?.toISOString() ?? null;
}

export type SurgeryStage = "ADMITTED" | "OPERATED";

/**
 * How far the patients of these counselling visits have come in IPD: operated, or admitted and not operated yet
 * (an aborted operation counts as not operated). A visit is left out when neither.
 */
export async function surgeryStages(visitIds: string[]): Promise<Map<string, SurgeryStage>> {
  const files = await prisma.ipdAdmission.findMany({
    where: { visit: { finalizedAt: { not: null } }, OR: [{ counsellingVisitId: { in: visitIds } }, { visitId: { in: visitIds }, counsellingVisitId: null, admissionType: "PRE_OP" }] },
    select: { visitId: true, counsellingVisitId: true, status: true, otCase: { select: { begunAt: true, endedAt: true, abortedAt: true } } },
  });
  const out = new Map<string, SurgeryStage>();
  for (const f of files) {
    const id = f.counsellingVisitId ?? f.visitId;
    if (operatedAt(f.otCase) && !f.otCase?.abortedAt) out.set(id, "OPERATED");
    else if (f.status !== "DISCHARGED" && !out.has(id)) out.set(id, "ADMITTED");
  }
  return out;
}
