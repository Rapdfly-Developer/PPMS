// Full counselling timeline for one visit, built from the audit log (every
// counselling action is audited) plus the timestamps stored on the records.
import { toDateDay } from "@/lib/ist";
import { prisma } from "@/lib/prisma";
import { drName } from "@/lib/doctor-name";
import { withDoctorTitles } from "@/lib/doctor-titles";

export type ActivityTone = "primary" | "amber" | "emerald" | "orange" | "slate" | "red";
/** Milestones also shown on the patient's Time Stamp calendar. */
export type ActivityMilestone = "fit" | "reopen" | "postpone" | "resume" | "eligible" | "preop" | "date";
export type ActivityEvent = { at: string; title: string; detail?: string; by?: string; tone: ActivityTone; milestone?: ActivityMilestone };

const parse = (raw: string | null): Record<string, unknown> => {
  if (!raw) return {};
  try { const v = JSON.parse(raw); return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; }
};
const rupees = (n: unknown) => (typeof n === "number" ? `₹${n.toLocaleString("en-IN")}` : null);
const day = (v: unknown) => {
  if (!v) return null;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? null : toDateDay(d, "en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};

export async function getCounsellingActivity(input: {
  visitId: string;
  visitDate: Date;
  finalizedAt: Date | null;
  doctorName: string;
  surgery: string;
  orders: { id: string; testName: string; createdAt: Date; resultAt: Date | null }[];
  rec: {
    createdAt: Date;
    fitForSurgery: boolean; doctorReviewedAt: Date | null; fitByName: string | null;
    eligibleForSurgery: boolean; confirmedAt: Date | null; eligibleByName: string | null;
    surgeryDeferred: boolean; postponedAt: Date | null;
  } | null;
  preOp: { dateTime: Date } | null;
}): Promise<ActivityEvent[]> {
  const { visitId, orders, rec } = input;
  const orderIds = orders.map((o) => o.id);
  const testName = new Map(orders.map((o) => [o.id, o.testName]));

  const logs = await prisma.auditLog.findMany({
    where: {
      OR: [
        { entityType: "CounsellingRecord", entityId: visitId },
        { entityType: "Visit", entityId: visitId, action: { in: ["SURGICAL_COUNSELLING_SAVE", "SURGICAL_COUNSELLING_CLEAR"] } },
        ...(orderIds.length ? [{ entityType: "InvestigationOrder", entityId: { in: orderIds }, action: { in: ["RESULT_ATTACHED", "RESULT_REMOVED"] } }] : []),
      ],
    },
    orderBy: { timestamp: "asc" },
    select: {
      entityType: true, entityId: true, action: true, newValue: true, timestamp: true, userName: true,
      user: { select: { username: true, doctor: { select: { name: true } }, hospitalStaff: { select: { name: true } }, refractionist: { select: { name: true } } } },
    },
  });

  const ev: ActivityEvent[] = [];
  const at = (d: Date) => d.toISOString();
  const seen = new Set<string>();

  // EMR origin (the visit date has no time; the audited EMR save below carries the real time)
  const emrSaved = logs.some((l) => l.entityType === "Visit" && l.action === "SURGICAL_COUNSELLING_SAVE");
  if (!emrSaved) {
    ev.push({ at: at(input.finalizedAt ?? input.visitDate), title: "Surgery advised in the EMR visit", detail: input.surgery, by: drName(input.doctorName), tone: "slate" });
  }
  if (input.finalizedAt) {
    ev.push({ at: at(input.finalizedAt), title: "Visit finalized & signed — added to Counselling", tone: "slate" });
  }

  let detailsStarted = false;
  for (const l of logs) {
    const by = l.userName ?? l.user.doctor?.name ?? l.user.hospitalStaff?.name ?? l.user.refractionist?.name ?? l.user.username;
    const v = parse(l.newValue);
    const t = at(l.timestamp);
    switch (`${l.entityType}:${l.action}`) {
      case "Visit:SURGICAL_COUNSELLING_SAVE":
        ev.push({ at: t, title: "Surgical counselling saved in the EMR", detail: [v.advisedSurgeryEye, v.advisedSurgeryName].filter(Boolean).join(" ") || undefined, by, tone: "slate" });
        break;
      case "Visit:SURGICAL_COUNSELLING_CLEAR":
        ev.push({ at: t, title: "Surgical counselling removed in the EMR", by, tone: "red" });
        break;
      case "CounsellingRecord:UPDATE":
        // Details auto-save on every change; only the first save is a milestone.
        if (!detailsStarted) { detailsStarted = true; ev.push({ at: t, title: "Counselling started — details being filled", by, tone: "primary" }); }
        break;
      case "CounsellingRecord:DATE_CHANGED":
        ev.push({
          at: t, title: v.from ? "Surgery date changed" : "Surgery date set",
          detail: v.from ? `${day(v.from)} → ${day(v.to) ?? "not set"}` : day(v.to) ?? undefined,
          by, tone: "orange", milestone: "date",
        });
        break;
      case "CounsellingRecord:ADD_INVESTIGATIONS": {
        const names = Array.isArray(v.names) ? (v.names as string[]).join(", ") : "";
        ev.push({ at: t, title: "Additional investigations ordered", detail: [names, v.inViewOf ? `In view of: ${v.inViewOf}` : ""].filter(Boolean).join(" · ") || undefined, by, tone: "primary" });
        break;
      }
      case "InvestigationOrder:RESULT_ATTACHED":
        seen.add(`report:${l.entityId}`);
        ev.push({ at: t, title: `Report uploaded: ${testName.get(l.entityId) ?? "investigation"}`, by, tone: "primary" });
        break;
      case "InvestigationOrder:RESULT_REMOVED":
        ev.push({ at: t, title: `Report removed: ${testName.get(l.entityId) ?? "investigation"}`, by, tone: "red" });
        break;
      case "CounsellingRecord:FIT_FOR_SURGERY":
        seen.add("fit");
        ev.push({ at: t, title: "Marked to proceed for eligibility", detail: v.validUntil ? `Reports valid till ${day(v.validUntil)}` : undefined, by, tone: "amber", milestone: "fit" });
        break;
      case "CounsellingRecord:FIT_REVERTED":
        ev.push({ at: t, title: "Proceed for eligibility reverted", by, tone: "red", milestone: "reopen" });
        break;
      case "CounsellingRecord:REOPEN":
        ev.push({ at: t, title: "Counselling reopened — reports to be redone", by, tone: "red", milestone: "reopen" });
        break;
      case "CounsellingRecord:POSTPONE":
        seen.add("postpone");
        ev.push({
          at: t, title: "Surgery date not confirmed",
          detail: [v.postponedIndefinitely ? "Not decided yet" : v.postponedUntil ? `Expected ${day(v.postponedUntil)}` : "", v.deferralNotes as string].filter(Boolean).join(" · ") || undefined,
          by, tone: "orange", milestone: "postpone",
        });
        break;
      case "CounsellingRecord:RESUME":
        ev.push({ at: t, title: "Counselling resumed", by, tone: "primary", milestone: "resume" });
        break;
      case "CounsellingRecord:ADVANCE":
        seen.add("advance");
        ev.push({ at: t, title: v.advancePaid != null ? `Advance recorded: ${rupees(Number(v.advancePaid))}` : v.advanceReceived ? "Advance marked as received" : "Advance cleared", by, tone: "primary" });
        break;
      case "CounsellingRecord:ELIGIBLE_FOR_SURGERY":
        seen.add("eligible");
        ev.push({ at: t, title: "Confirmation done — proceed for surgery", detail: "Date, implant and surgery verified twice", by, tone: "emerald", milestone: "eligible" });
        if (input.preOp) {
          seen.add("preop");
          ev.push({ at: at(new Date(l.timestamp.getTime() + 1)), title: "Pre-op appointment booked", detail: input.preOp.dateTime.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }), by, tone: "emerald", milestone: "preop" });
        }
        break;
    }
  }

  // Older records saved before every step was audited
  for (const o of orders) {
    if (o.resultAt && !seen.has(`report:${o.id}`)) ev.push({ at: at(o.resultAt), title: `Report uploaded: ${o.testName}`, tone: "primary" });
  }
  if (rec) {
    if (!detailsStarted) ev.push({ at: at(rec.createdAt), title: "Counselling started — details being filled", tone: "primary" });
    if (rec.fitForSurgery && rec.doctorReviewedAt && !seen.has("fit")) ev.push({ at: at(rec.doctorReviewedAt), title: "Marked to proceed for eligibility", by: rec.fitByName ?? undefined, tone: "amber", milestone: "fit" });
    if (rec.surgeryDeferred && rec.postponedAt && !seen.has("postpone")) ev.push({ at: at(rec.postponedAt), title: "Surgery date not confirmed", tone: "orange", milestone: "postpone" });
    if (rec.eligibleForSurgery && rec.confirmedAt && !seen.has("eligible")) ev.push({ at: at(rec.confirmedAt), title: "Confirmation done — proceed for surgery", by: rec.eligibleByName ?? undefined, tone: "emerald", milestone: "eligible" });
    if (rec.eligibleForSurgery && rec.confirmedAt && input.preOp && !seen.has("preop")) {
      ev.push({ at: at(new Date(rec.confirmedAt.getTime() + 1)), title: "Pre-op appointment booked", detail: input.preOp.dateTime.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }), tone: "emerald", milestone: "preop" });
    }
  }

  return withDoctorTitles(visitId, ev.sort((a, b) => b.at.localeCompare(a.at)));
}
