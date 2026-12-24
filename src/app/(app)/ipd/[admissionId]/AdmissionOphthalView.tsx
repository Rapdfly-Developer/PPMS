"use client";

// The discharge summary's two eye examinations: on admission, and at discharge (the latest
// doctor's note). Both are Ophthal tabs drawn like the Long summary, only what was recorded.
// Shared by the editor, the printed summary and the patient profile.

import { VisitSummaryTabBody } from "../../patients/[udid]/VisitSummaryTabs";
import { toDateDay } from "@/lib/ist";
import type { AdmissionOphthal, DischargeOphthal } from "@/lib/ipd";

const SOURCE: Record<AdmissionOphthal["from"], string> = {
  visit: "Examined at the visit of admission",
  note: "From the doctor's note on the day of admission",
  earlier: "Last eye examination before admission",
};

function Exam({ source, data, emptyNote }: { source: string; data: Record<string, unknown>; emptyNote: string }) {
  return (
    <div>
      <p className="mb-2 text-[11.5px] font-semibold text-[var(--color-ink-500)]">{source}</p>
      <VisitSummaryTabBody
        tab="long" loading={false} emrData={data}
        aiText={null} aiSource="local" aiNotice={null} aiError={null}
        complaint={null} diagnoses={[]} emptyNote={emptyNote}
      />
    </div>
  );
}

const IST = { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" } as const;

export function AdmissionOphthalView({ exam }: { exam: AdmissionOphthal }) {
  return <Exam source={`${SOURCE[exam.from]}, ${toDateDay(new Date(exam.at), "en-GB", IST)}`} data={exam.data} emptyNote="Nothing recorded in the Ophthal tab at admission." />;
}

export function DischargeOphthalView({ exam }: { exam: DischargeOphthal }) {
  const at = toDateDay(new Date(exam.at), "en-GB", { ...IST, hour: "numeric", minute: "2-digit" });
  return <Exam source={`Latest doctor's note, ${at}${exam.by ? `, ${exam.by}` : ""}`} data={exam.data} emptyNote="Nothing recorded in the Ophthal tab of the latest doctor's note." />;
}
