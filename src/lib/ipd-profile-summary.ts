// The summary on the profile of a patient opened from IPD: the signed discharge
// summary once discharged, otherwise the latest doctor's note of the admission.

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { applyLayout, dischargeTypeLabel, isDischargeData, showsOphthal, type DischargeData, type LastDoctorNote } from "@/lib/ipd";
import { isEmrCopy, type EmrCopy } from "@/lib/ipd-emr-copy";
import { istTodayStr } from "@/lib/ist";

export type IpdProfileVisit = { id: string; date: string; complaint: string | null; diagnoses: { description: string; laterality: string | null }[] };

/** A doctor's note; `at` is when it was last written or edited, `day` the IST day it was written. */
export type IpdNoteSummary = { kind: "note"; id: string; day: string; writtenAt: string; at: string; edited: boolean; hospital: string; by: string; copy: EmrCopy | null; text: string };

export type IpdProfileSummary =
  | { kind: "discharge"; at: string; hospital: string; data: DischargeData; lastNote: LastDoctorNote | null; latestVisit: IpdProfileVisit | null; prose: string }
  | IpdNoteSummary;

const parse = (s?: string | null): unknown => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const day = (s: string) =>
  new Date(s.length === 10 ? `${s}T00:00:00+05:30` : s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const joined = (v: string) => v.split("\n").map((l) => l.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean).join("; ");
const stop = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

/** The discharge summary as a short paragraph (the AI tab, built from the summary's own data). */
export function dischargeProse(saved: DischargeData): string {
  const s = applyLayout(saved);
  const p = s.procedure;
  const bits: string[] = [];
  if (s.diagnosis.trim()) bits.push(`Diagnosis: ${joined(s.diagnosis)}`);
  if (s.complaints.trim()) bits.push(`Presented with ${joined(s.complaints)}`);
  if (p.name.trim()) {
    bits.push(`Underwent ${[p.eye, p.name].filter(Boolean).join(" ")}${p.date ? ` on ${day(p.date)}` : ""}${p.anaesthesia ? ` under ${p.anaesthesia}` : ""}${p.implant ? `, implant ${p.implant}` : ""}`);
    if (p.events.trim()) bits.push(`Intra-operative: ${joined(p.events)}`);
  }
  // Summaries signed since have the eye examination instead of a typed condition
  if (saved.dischargeOphthal === undefined && s.condition.general.trim()) bits.push(`Condition at discharge: ${joined(s.condition.general)}`);
  const type = `${dischargeTypeLabel(s.dischargeType)}${s.dischargeType === "REFERRED" && s.referredTo ? ` to ${s.referredTo}` : ""}`;
  bits.push(`Discharged${s.dischargeDate ? ` on ${day(s.dischargeDate)}` : ""} (${type})`);
  if (s.meds.length) bits.push(`Medicines on discharge: ${s.meds.map((m) => [m.eye, m.name, m.dose, m.frequency, m.duration && `for ${m.duration}`].filter(Boolean).join(" ")).join("; ")}`);
  if (s.advice.trim()) bits.push(`Advice: ${joined(s.advice)}`);
  if (s.followUpDate) bits.push(`Next review on ${day(s.followUpDate)}${s.followUpNote ? ` (${s.followUpNote})` : ""}`);
  return bits.map(stop).join(" ");
}

/** What the profile shows for this admission, or null when it has neither a discharge summary nor a doctor's note. */
export async function loadIpdProfileSummary(admissionId: string, scope: Prisma.VisitWhereInput): Promise<IpdProfileSummary | null> {
  return (await loadIpdSummaries(admissionId, scope))?.summary ?? null;
}

/** The profile's summary together with every doctor's note of the admission (last written or edited first), for the day by day view. */
export async function loadIpdSummaries(admissionId: string, scope: Prisma.VisitWhereInput): Promise<{ summary: IpdProfileSummary | null; notes: IpdNoteSummary[] } | null> {
  const a = await prisma.ipdAdmission.findFirst({
    where: { id: admissionId, visit: { ...scope, finalizedAt: { not: null } } },
    select: {
      patientId: true, status: true, dischargedAt: true,
      forms: { where: { key: "discharge" }, select: { data: true } },
      doctorNotes: { orderBy: { createdAt: "desc" }, select: { id: true, text: true, byName: true, createdAt: true, editedAt: true, data: true } },
      visit: { select: { hospital: { select: { name: true } } } },
    },
  });
  if (!a) return null;
  const hospital = a.visit.hospital.name;
  const notes = a.doctorNotes.map((n) => { const c = parse(n.data); return { n, copy: isEmrCopy(c) ? c : null }; });

  const list = notes.map(({ n, copy }): IpdNoteSummary => ({
    kind: "note", id: n.id, hospital, day: istTodayStr(n.createdAt), writtenAt: n.createdAt.toISOString(),
    at: (n.editedAt ?? n.createdAt).toISOString(), edited: !!n.editedAt, by: n.byName, copy, text: n.text,
  })).sort((x, y) => y.at.localeCompare(x.at));

  const data = a.status === "DISCHARGED" ? parse(a.forms[0]?.data) : null;
  if (isDischargeData(data)) {
    const signed = notes.find((x) => x.copy);
    const latest = showsOphthal(data, true)
      ? await prisma.visit.findFirst({
          where: { patientId: a.patientId, ...scope, date: { lte: a.dischargedAt ?? new Date() } },
          orderBy: { date: "desc" },
          select: { id: true, date: true, generalExam: { select: { chiefComplaint: true } }, diagnoses: { select: { description: true, laterality: true }, orderBy: { createdAt: "asc" } } },
        })
      : null;
    return { notes: list, summary: {
      kind: "discharge", hospital, data,
      at: (a.dischargedAt ?? new Date(data.dischargeDate)).toISOString(),
      lastNote: signed?.copy ? { at: signed.n.createdAt.toISOString(), by: signed.n.byName, copy: signed.copy } : null,
      latestVisit: latest ? { id: latest.id, date: latest.date.toISOString(), complaint: latest.generalExam?.chiefComplaint ?? null, diagnoses: latest.diagnoses } : null,
      prose: dischargeProse(data),
    } };
  }

  // Until the discharge: the note written or edited last
  return { notes: list, summary: list[0] ?? null };
}
