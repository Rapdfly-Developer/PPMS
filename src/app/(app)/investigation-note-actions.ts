"use server";

// The doctor's notes on an investigation: one save and one time log, used by the
// EMR, the patient page, Counselling, IPD and OT.

import { revalidatePath } from "next/cache";
import { addMonths } from "date-fns";
import { prisma } from "@/lib/prisma";
import { requireAnyPermission } from "@/lib/rbac";
import { visitRecordScope } from "@/lib/patient-access";
import { writeAudit } from "@/lib/audit";
import { INV_NOTE_PERMS, INV_NOTE_VIEW_PERMS, noteEdits, type InvNoteEdit } from "@/lib/investigation-note";

/** Any order of a patient this user has a visit with (the rule IPD and Counselling already use). */
async function noteOrder(orderId: string, permissions: string[]) {
  const user = await requireAnyPermission(...permissions);
  const scope = await visitRecordScope(user);
  const order = scope && await prisma.investigationOrder.findFirst({
    where: { id: orderId, visit: { patient: { visits: { some: scope } } } },
    select: { id: true, doctorNotes: true, resultRef: true, createdAt: true },
  });
  return { user, order };
}

/** Once the report is uploaded the notes never lock; before that the 2 month freeze applies. */
export async function saveInvestigationNote(orderId: string, text: string): Promise<{ error?: string }> {
  const { user, order } = await noteOrder(orderId, INV_NOTE_PERMS);
  if (!order) return { error: "You can't edit the notes of this investigation." };
  if (!order.resultRef && new Date() > addMonths(order.createdAt, 2)) {
    return { error: "This investigation is frozen: ordered more than 2 months ago, no changes can be made." };
  }
  const before = order.doctorNotes ?? "";
  if (text === before) return {};
  await prisma.investigationOrder.update({ where: { id: order.id }, data: { doctorNotes: text || null } });
  if (text.trim() !== before.trim()) {
    await writeAudit(user.id, "InvestigationOrder", order.id, "UPDATE_DOCTOR_NOTES", { doctorNotes: text }, { oldValue: { doctorNotes: before }, userName: user.name });
  }
  revalidatePath("/emr/[udid]", "page");
  revalidatePath("/patients/[udid]", "page");
  revalidatePath("/counselling", "layout");
  revalidatePath("/ipd", "layout");
  revalidatePath("/ot", "layout");
  return {};
}

/** When the notes were edited and by whom, newest first. */
export async function getInvestigationNoteLog(orderId: string): Promise<{ edits: InvNoteEdit[]; error?: string }> {
  const { order } = await noteOrder(orderId, INV_NOTE_VIEW_PERMS);
  if (!order) return { edits: [], error: "You can't see the log of this investigation." };
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "InvestigationOrder", entityId: order.id, action: "UPDATE_DOCTOR_NOTES" },
    orderBy: { timestamp: "asc" },
    select: { userId: true, userName: true, timestamp: true, oldValue: true, newValue: true, 
      user: { select: { username: true, doctor: { select: { name: true } }, hospitalStaff: { select: { name: true } }, refractionist: { select: { name: true } } } },
    },
  });
  return { edits: noteEdits(rows.map((r) => ({ ...r, by: r.userName || r.user.doctor?.name || r.user.hospitalStaff?.name || r.user.refractionist?.name || r.user.username }))) };
}
