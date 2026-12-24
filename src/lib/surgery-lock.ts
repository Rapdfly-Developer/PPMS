// Server only: when the surgery of an admission may still change, and what a change in OT asks for.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { FREEZABLE_KEYS } from "@/lib/ipd";

/** Files whose operation has not begun, or was aborted: their surgery, implant and date can still change. */
export const BEFORE_OPERATION: Prisma.IpdAdmissionWhereInput = {
  status: { not: "DISCHARGED" },
  OR: [{ otCase: { is: null } }, { otCase: { is: { begunAt: null } } }, { otCase: { is: { abortedAt: { not: null } } } }],
};

/** The surgery changed while the file is in OT: every form has to be verified there again, and the ones with their own freeze are unfrozen. */
export async function verifyAgainInOt(admissionIds: string[]) {
  await prisma.ipdForm.updateMany({
    where: { admissionId: { in: admissionIds }, key: { in: FREEZABLE_KEYS }, frozen: true, admission: { is: { status: "IN_OT", otCase: { is: { begunAt: null } } } } },
    data: { frozen: false, frozenAt: null, frozenBy: null },
  });
  const at = new Date().toISOString();
  const verified = JSON.stringify(Object.fromEntries(FREEZABLE_KEYS.map((k) => [k, { by: "", at, open: true, recheck: true }])));
  return prisma.otCase.updateMany({
    where: { admissionId: { in: admissionIds }, begunAt: null, admission: { is: { status: "IN_OT" } } },
    data: { verified, confirmedAt: null, confirmedBy: null },
  });
}
