import { prisma } from "@/lib/prisma";
import { OT_NOTES_REMIND_HOURS, isOtNotesCopy } from "@/lib/ot";

/**
 * OT notes not frozen 24 hours after the operation: its doctor gets a notification, shown as a pop-up that asks
 * whether to freeze them (like the one for patients pushed to incomplete).
 */
export const OT_NOTES_NOTIFICATION = "OT_NOTES_NOT_FROZEN";
/** Operations older than this are not asked about again. */
const LOOK_BACK_DAYS = 7;

const HOUR = 3600 * 1000;
const PREFIX = "OT_NOTES:";
export const otNotesAdmission = (entityId: string | null) => (entityId?.startsWith(PREFIX) ? entityId.slice(PREFIX.length) : null);

const frozen = (otNotes: string | null) => { try { const n: unknown = JSON.parse(otNotes ?? "null"); return isOtNotesCopy(n) && !!n.frozen; } catch { return false; } };
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

let lastRun = 0;

/** Runs from the doctor's once-a-minute check and the nightly cron; at most once a minute per server. */
export async function remindUnfrozenOtNotes(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastRun < 60_000) return;
  lastRun = now;
  const due = { gte: new Date(now - LOOK_BACK_DAYS * 24 * HOUR), lte: new Date(now - OT_NOTES_REMIND_HOURS * HOUR) };
  const cases = await prisma.otCase.findMany({
    where: { OR: [{ endedAt: due }, { abortedAt: due }] },
    select: {
      admissionId: true, endedAt: true, abortedAt: true, otNotes: true,
      admission: { select: { laterality: true, surgery: true, visit: { select: { doctor: { select: { userId: true } }, patient: { select: { name: true } } } } } },
    },
  });
  const rows = cases.filter((c) => !frozen(c.otNotes)).map((c) => {
    const at = (c.endedAt ?? c.abortedAt)!;
    const { visit, surgery, laterality } = c.admission;
    return {
      at, userId: visit.doctor.userId, type: OT_NOTES_NOTIFICATION, entityId: `${PREFIX}${c.admissionId}`,
      message: `The OT notes of ${visit.patient.name} (${[laterality, surgery].filter(Boolean).join(" ") || "surgery"}, ${day(at)}) are not frozen. Will you freeze them?`,
    };
  });
  if (!rows.length) return;
  // Once per operation: a reminder sent after this one ended is about it, an older one was about an earlier operation
  const sent = await prisma.notification.findMany({
    where: { type: OT_NOTES_NOTIFICATION, entityId: { in: rows.map((r) => r.entityId) } }, select: { entityId: true, createdAt: true },
  });
  const fresh = rows.filter((r) => !sent.some((n) => n.entityId === r.entityId && n.createdAt > r.at));
  if (fresh.length) await prisma.notification.createMany({ data: fresh.map(({ userId, type, entityId, message }) => ({ userId, type, entityId, message })) });
}

export async function clearOtNotesReminder(admissionId: string): Promise<void> {
  await prisma.notification.updateMany({ where: { type: OT_NOTES_NOTIFICATION, entityId: `${PREFIX}${admissionId}`, read: false }, data: { read: true } });
}

export interface OtNotesReminder { id: string; admissionId: string; message: string; /** Someone saved them, so they can be frozen without opening them first. */ saved: boolean }

/** The user's reminders still waiting for an answer; the ones no longer true are cleared. */
export async function openOtNotesReminders(userId: string): Promise<OtNotesReminder[]> {
  const list = await prisma.notification.findMany({
    where: { userId, type: OT_NOTES_NOTIFICATION, read: false }, select: { id: true, message: true, entityId: true }, orderBy: { createdAt: "asc" },
  });
  if (!list.length) return [];
  const cases = await prisma.otCase.findMany({
    where: { admissionId: { in: list.map((n) => otNotesAdmission(n.entityId) ?? "") } },
    select: { admissionId: true, endedAt: true, abortedAt: true, otNotes: true, otNotesSavedAt: true },
  });
  const open: OtNotesReminder[] = [], stale: string[] = [];
  for (const n of list) {
    const c = cases.find((x) => x.admissionId === otNotesAdmission(n.entityId));
    const at = c?.endedAt ?? c?.abortedAt;
    // Frozen since, taken back, or being operated again
    if (!c || !at || frozen(c.otNotes)) stale.push(n.id);
    else open.push({ id: n.id, admissionId: c.admissionId, message: n.message, saved: !!c.otNotesSavedAt });
  }
  if (stale.length) await prisma.notification.updateMany({ where: { id: { in: stale } }, data: { read: true } });
  return open;
}
