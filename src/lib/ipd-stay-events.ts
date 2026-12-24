// The milestones of an IPD stay with their times, for the Time Stamps of the day picked in Previous Visits.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { istTodayStr } from "@/lib/ist";
import { SUPERSEDED } from "@/lib/counselling";
import { parseExtraResults } from "@/lib/investigation-extra-results";
import type { StayInput } from "@/lib/ipd-stay-days";

export interface StayEvent {
  /** The IST day it happened on (YYYY-MM-DD). */
  day: string;
  at: string;
  kind: "move" | "ot" | "note" | "order" | "report";
  label: string;
  detail: string;
}

const isMidnight = (d: Date) => (d.getTime() + 5.5 * 3600_000) % 86_400_000 === 0;

export async function loadStayEvents(a: StayInput & { id: string }, patientId: string, scope: Prisma.VisitWhereInput): Promise<StayEvent[]> {
  const [notes, edits, orders] = await Promise.all([
    prisma.ipdDoctorNote.findMany({ where: { admissionId: a.id }, select: { createdAt: true, editedAt: true, byName: true } }),
    // A note keeps only its last edit; the audit log has every one
    prisma.auditLog.findMany({ where: { entityType: "IpdForm", entityId: a.id, action: "DOCTOR_NOTE_EDITED" }, select: { timestamp: true, userName: true } }),
    prisma.investigationOrder.findMany({
      where: { visit: { patientId, ...scope }, status: { not: SUPERSEDED } },
      select: { testName: true, laterality: true, createdAt: true, updatedAt: true, resultRef: true, resultAt: true, extraResultRefs: true },
    }),
  ]);

  const out: StayEvent[] = [];
  const add = (at: Date | null | undefined, kind: StayEvent["kind"], label: string, detail = "") => {
    if (at && !Number.isNaN(at.getTime())) out.push({ day: istTodayStr(at), at: at.toISOString(), kind, label, detail });
  };

  if (!isMidnight(a.admittedOn)) add(a.admittedOn, "move", "Admitted");
  add(a.shiftedToOtAt, "ot", "Shifted to OT");
  add(a.otCase?.begunAt, "ot", "Operation started");
  add(a.otCase?.endedAt, "ot", "Operation ended");
  add(a.otCase?.abortedAt, "ot", "Operation aborted");
  if (a.status !== "IN_OT" && !a.otCase?.dischargedFromOt) add(a.otCase?.shiftedToWardAt ?? a.returnedFromOtAt, "ot", "Back to the ward");
  add(a.dischargedAt, "move", "Discharged");

  for (const n of notes) {
    add(n.createdAt, "note", "Doctor's note added", n.byName);
    // The edit is in the audit log as well, written a moment after the note itself
    if (n.editedAt && !edits.some((e) => Math.abs(e.timestamp.getTime() - n.editedAt!.getTime()) < 60_000)) add(n.editedAt, "note", "Doctor's note edited", n.byName);
  }
  for (const e of edits) add(e.timestamp, "note", "Doctor's note edited", e.userName ?? "");

  for (const o of orders) {
    const test = [o.laterality, o.testName].filter(Boolean).join(" ");
    add(o.createdAt, "order", "Investigation ordered", test);
    if (o.resultRef) add(o.resultAt ?? o.updatedAt, "report", "Report uploaded", test);
    for (const x of parseExtraResults(o.extraResultRefs)) add(new Date(x.at), "report", "Report uploaded", test);
  }

  out.sort((x, y) => x.at.localeCompare(y.at));
  // Tests ordered (or reports uploaded) in the same minute are one entry
  const merged: StayEvent[] = [];
  for (const e of out) {
    const same = (e.kind === "order" || e.kind === "report") && merged.find((m) => m.kind === e.kind && m.at.slice(0, 16) === e.at.slice(0, 16));
    if (same) { if (!same.detail.split(", ").includes(e.detail)) same.detail += `, ${e.detail}`; }
    else merged.push({ ...e });
  }
  return merged;
}
