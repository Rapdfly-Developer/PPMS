"use client";

// The discharge summary's Ophthal summary: the Ophthal tab of the latest EMR
// visit as its Short, Long, or Custom summary (only the ticked Ophthal
// sections), drawn by the same renderer as Previous Visits. Shared by the
// editor and the printed summary. Other EMR tabs are never shown here.

import { useEffect, useState } from "react";
import { VisitSummaryTabBody } from "../../patients/[udid]/VisitSummaryTabs";
import { getVisitEmrData } from "../../patients/[udid]/emr-viewer-action";
import { PRINT_SECTIONS } from "@/lib/print-sections";
import type { EmrSummaryMode } from "@/lib/ipd";

export type LatestVisit = { id: string; date: string; complaint: string | null; diagnoses: { description: string; laterality: string | null }[] };

/** The Ophthal tab's sections (as in the Print pop-up) */
const OPHTHAL_IDS = ["va", "rx", "cv", "cs", "iop", "gonio", "ant", "pos", "deviation", "eom", "exo", "tear", "lacrimal", "diplopia", "hess"];
const OPHTHAL = PRINT_SECTIONS.filter((s) => OPHTHAL_IDS.includes(s.id));
/** The Ophthal sections Custom can tick, and each preset's ticks: Short is Vision, Refraction and IOP; Long is every Ophthal section. */
export const EMR_SUMMARY_SECTIONS = OPHTHAL.map((s) => ({ id: s.id, label: s.label }));
const SHORT_IDS = ["va", "rx", "iop"];
export const presetSections = (preset: "short" | "long") => (preset === "short" ? SHORT_IDS : OPHTHAL.map((s) => s.id));

/* Each EMR section and the visit fields it shows: the ones not ticked are emptied for Custom */
const GENERAL_FIELDS: Record<string, string[]> = {
  cc: ["chiefComplaint"], hpi: ["hpi"], pmh: ["pastMedicalHistory"], curmeds: ["medications"],
  systemic: ["pmhOtherText", "socialHistory"], family: ["familyHistory"], allergy: ["allergies", "nkda"],
  vitals: ["bp", "pulse", "temperature", "weight"],
};
const VISIT_FIELDS: Record<string, string[]> = {
  va: ["visualAcuity"], rx: ["refraction"], cv: ["colourVisionCS"], cs: ["colourVisionCS"], iop: ["iopReadings"],
  gonio: ["gonioNotes"], ant: ["anteriorSegment"], pos: ["posteriorSegment"],
  deviation: ["oculoplasty"], eom: ["oculoplasty"], exo: ["oculoplasty"],
  tear: ["tearFilm"], lacrimal: ["lacrimalSac"], diplopia: ["diplopiaChart"], hess: ["hessChart"],
  pdx: ["diagnoses"], inv: ["investigationOrders"], meds: ["medications"], advice: ["adviseNotes"],
  proc: ["procedureName", "procedureNotes", "procedureLaterality", "anesthesiaType"],
  followup: ["followUpDate"],
  referral: ["referralEnabled", "referralNote", "referralType", "referralInViewOf"],
  surgical: ["surgeryAdvised", "advisedSurgeryName", "advisedSurgeryEye", "advisedSurgeryAnaesthesia", "advisedSurgeryDate", "advisedSurgeryNotes"],
};

type EmrData = Record<string, unknown> | null;

/** The visit with only the ticked sections' fields kept. */
function onlySections(data: EmrData, keep: string[]): EmrData {
  if (!data) return data;
  const on = new Set(keep);
  const out: Record<string, unknown> = { ...data };
  const keptVisit = new Set(Object.entries(VISIT_FIELDS).filter(([id]) => on.has(id)).flatMap(([, f]) => f));
  for (const f of new Set(Object.values(VISIT_FIELDS).flat())) {
    if (!keptVisit.has(f)) out[f] = Array.isArray(data[f]) ? [] : null;
  }
  if (data.generalExam) {
    const g: Record<string, unknown> = { ...(data.generalExam as Record<string, unknown>) };
    for (const [id, fields] of Object.entries(GENERAL_FIELDS)) if (!on.has(id)) for (const f of fields) g[f] = f === "nkda" ? false : null;
    out.generalExam = g;
  }
  return out;
}

export function EmrSummaryView({ visit, mode, sections, data: given }: {
  visit: LatestVisit; mode: EmrSummaryMode; sections: string[];
  /** Already loaded (the print page loads it on the server); otherwise it is fetched here. */
  data?: unknown;
}) {
  const [fetched, setFetched] = useState<EmrData>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (given !== undefined) return;
    let live = true;
    getVisitEmrData(visit.id).then((d) => { if (live) setFetched(d as EmrData); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [visit.id, given]);
  const data = (given !== undefined ? given : fetched) as EmrData;

  if (failed) return <p className="text-sm text-[var(--color-ink-500)]">The Ophthal summary could not be loaded.</p>;
  // Only the Ophthal tab: the preset's sections, or the ticked ones for Custom
  const keep = mode === "custom" ? sections.filter((id) => OPHTHAL_IDS.includes(id)) : presetSections(mode);
  return (
    <VisitSummaryTabBody
      tab="long" loading={!data} emrData={onlySections(data, keep)}
      aiText={null} aiSource="local" aiNotice={null} aiError={null}
      complaint={null} diagnoses={[]} emptyNote="Nothing recorded in the Ophthal tab of this visit."
    />
  );
}
