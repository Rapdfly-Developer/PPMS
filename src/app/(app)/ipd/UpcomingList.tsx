"use client";

import { useState } from "react";
import { format } from "date-fns";
import { User, X, Eye, CalendarClock, ShieldCheck, Stethoscope } from "lucide-react";
import { fileHref } from "@/lib/file-href";
import { CASHLESS_TYPES, paymentLabel, type PaymentDoc } from "@/lib/counselling";
import type { CounsellingImplant } from "@/lib/counselling-sheets";
import type { EducationData } from "@/lib/ipd-forms";
import { Block } from "@/app/(app)/patients/[udid]/VisitSummaryTabs";
import { CounsellingOverview, KV, NOT_ENTERED, Note } from "../counselling/[visitId]/CounsellingPrintOverview";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { drName } from "@/lib/doctor-name";
import { istTodayStr } from "@/lib/ist";

export interface UpcomingRow {
  visitId: string;
  visitDate: string;
  patient: { id: string; name: string; udid: string; uhid: string | null; age: number; sex: string; photoUrl: string | null };
  doctor: string;
  diagnoses: { description: string; laterality: string | null }[];
  surgery: string | null;
  laterality: string | null;
  anaesthesia: string | null;
  surgeryNotes: string | null;
  implant: string | null;
  implantInfo: CounsellingImplant;
  dateOfSurgery: string | null;
  paymentMode: string | null;
  paymentType: string | null;
  schemeName: string | null;
  policyNumber: string | null;
  paymentDocs: PaymentDoc[];
  estimateAmount: number | null;
  advancePaid: number | null;
  advanceReceived: boolean;
  investigationDetails: string | null;
  reportsValidUntil: string | null;
  fitByName: string | null;
  eligible: boolean;
  fitAt: string | null;
}

const SEX_SHORT: Record<string, string> = { MALE: "M", FEMALE: "F", OTHER: "O" };
const day = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE") : null);
const rupees = (n: number | null) => (n != null ? `₹ ${n.toLocaleString("en-IN")}` : null);

function paymentText(r: UpcomingRow) {
  if (r.paymentMode || r.paymentType) return paymentLabel(r.paymentMode, r.paymentType);
  return null;
}

function advanceText(r: UpcomingRow) {
  if (r.advancePaid != null) return rupees(r.advancePaid);
  return r.advanceReceived ? "Received" : null;
}

function PatientCell({ r }: { r: UpcomingRow }) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div className="w-8 h-8 rounded-full bg-[var(--color-primary-100)] flex items-center justify-center shrink-0 overflow-hidden">
        {r.patient.photoUrl
          ? <img src={fileHref(r.patient.photoUrl)!} alt={r.patient.name} className="w-full h-full object-cover" />
          : <User size={14} className="text-[var(--color-primary-700)]" />}
      </div>
      <div className="min-w-0">
        <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-900)] truncate">{r.patient.name}</p>
        <p className="text-caption text-[var(--color-ink-400)] mt-0.5">
          {r.patient.uhid ?? r.patient.udid} · {r.patient.age}y/{SEX_SHORT[r.patient.sex] ?? r.patient.sex}
        </p>
      </div>
    </div>
  );
}

function SurgeryCell({ r }: { r: UpcomingRow }) {
  if (!r.surgery) return <span className="italic text-caption text-[var(--color-ink-300)]">-</span>;
  return <SurgeryChip eye={r.laterality} surgery={r.surgery} anaesthesia={r.anaesthesia} />;
}

function ViewButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="inline-flex items-center gap-1.5 text-caption sm:text-xs font-semibold px-3 py-1.5 rounded-lg border border-[var(--color-primary-300)] text-[var(--color-primary-700)] bg-[var(--color-primary-50)] hover:bg-[var(--color-primary-100)] whitespace-nowrap transition-colors">
      <Eye size={13} /> View counselling
    </button>
  );
}

/** Read-only view of the partially completed counselling sheet. */
function CounsellingView({ r, onClose }: { r: UpcomingRow; onClose: () => void }) {
  const cashless = CASHLESS_TYPES.find((t) => t.value === r.paymentType);
  const or = (v: string | null) => v || NOT_ENTERED;
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 shadow-2xl bg-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <p className="text-base font-bold text-[var(--color-ink-900)]">Counselling sheet</p>
            <p className="text-caption text-[var(--color-ink-500)] mt-0.5">
              {r.patient.name} · {r.patient.uhid ?? r.patient.udid} · {r.patient.age}y/{SEX_SHORT[r.patient.sex] ?? r.patient.sex}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-micro font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">Partial · view only</span>
            <button onClick={onClose} className="p-1 rounded-lg text-[var(--color-ink-400)] hover:bg-[var(--color-surface-sunken)]" aria-label="Close"><X size={16} /></button>
          </div>
        </div>
        {/* The same sheet as the Counselling overview, with the advice and fitness below it */}
        <CounsellingOverview
          sheet="sheet"
          surgery={r.surgery ?? ""} laterality={r.laterality} anaesthesia={r.anaesthesia} surgeryNotes={r.surgeryNotes}
          implant={r.implant ?? ""} dateOfSurgery={r.dateOfSurgery ?? ""} operatedOn={null} implantInfo={r.implantInfo}
          payment={paymentText(r) ?? ""}
          payerLabel={cashless?.nameLabel ?? ""} payer={cashless ? r.schemeName ?? "" : ""}
          idLabel={cashless?.idLabel ?? ""} payerId={cashless ? r.policyNumber ?? "" : ""}
          docs={cashless ? r.paymentDocs : []}
          estimate={rupees(r.estimateAmount) ?? ""} advance={advanceText(r) ?? ""}
          fit fitBy={r.fitByName} fitAt={r.fitAt}
          orders={[]} consents={[]} education={{} as EducationData}
          more={<>
            <Block label="Advice" icon={<Stethoscope size={12} className="text-[var(--color-ink-400)]" />}>
              {r.diagnoses.length > 1
                ? <Note label="Diagnosis" text={r.diagnoses.map((d) => [d.laterality, d.description].filter(Boolean).join(" ")).join("\n")} />
                : <KV label="Diagnosis" value={or(r.diagnoses.map((d) => [d.laterality, d.description].filter(Boolean).join(" ")).join(""))} />}
              <KV label="Advised by" value={`${drName(r.doctor)} · ${day(r.visitDate)}`} />
            </Block>
            <Block label="Fitness" icon={<ShieldCheck size={12} className="text-[var(--color-ink-400)]" />}>
              <KV label="Proceed for eligibility" value={[r.fitByName, day(r.fitAt)].filter(Boolean).join(" · ") || "Yes"} />
              <KV label="Investigations" value={or(r.investigationDetails)} />
              <KV label="Reports valid until" value={or(day(r.reportsValidUntil))} />
              <KV label="Eligible for surgery" value={r.eligible ? "Yes" : "Pending"} />
            </Block>
          </>}
        />
      </div>
    </div>
  );
}

/** The surgery date is over and the patient was never admitted. */
const datePassed = (r: UpcomingRow) => !!r.dateOfSurgery && istTodayStr(new Date(r.dateOfSurgery)) < istTodayStr();

function PassedTag({ r }: { r: UpcomingRow }) {
  if (!datePassed(r)) return null;
  return <span title="The surgery date has passed. Set a new date in Counselling." className="ml-1.5 inline-block whitespace-nowrap rounded-md border border-amber-200 bg-amber-50 px-1.5 py-px align-middle text-micro font-semibold text-amber-700">Date passed</span>;
}

function UpcomingTable({ list, canView, onView }: { list: UpcomingRow[]; canView: boolean; onView: (r: UpcomingRow) => void }) {
  return (
    <>
      <div className="hidden lg:block rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden">
        <table className="w-full table-fixed">
          <colgroup><col className="w-[26%]" /><col className="w-[26%]" /><col className="w-[16%]" /><col className="w-[14%]" /><col className="w-[18%]" /></colgroup>
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              {["Patient", "Surgery", "Date of surgery", "Doctor", ""].map((h) => (
                <th key={h} className="px-4 py-2.5 text-left text-micro sm:text-caption font-bold uppercase tracking-widest text-[var(--color-ink-400)]">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.visitId} className="border-b border-[var(--color-border)] last:border-0">
                <td className="px-4 py-3"><PatientCell r={r} /></td>
                <td className="px-4 py-3"><SurgeryCell r={r} /></td>
                <td className="px-4 py-3 text-label sm:text-sm text-[var(--color-ink-800)]">{day(r.dateOfSurgery) ?? <span className="italic text-caption text-[var(--color-ink-300)]">-</span>}<PassedTag r={r} /></td>
                <td className="px-4 py-3 text-label sm:text-sm text-[var(--color-ink-700)] truncate">{drName(r.doctor)}</td>
                <td className="px-4 py-3 text-right">{canView && <ViewButton onClick={() => onView(r)} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="lg:hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-2 space-y-2">
        {list.map((r) => (
          <div key={r.visitId} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
            <PatientCell r={r} />
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-caption sm:text-xs">
              <span className="text-[var(--color-ink-400)]">Surgery</span><SurgeryCell r={r} />
              <span className="text-[var(--color-ink-400)]">DOS</span><span className="text-[var(--color-ink-700)]">{day(r.dateOfSurgery) ?? "-"}<PassedTag r={r} /></span>
              <span className="text-[var(--color-ink-400)]">Doctor</span><span className="text-[var(--color-ink-700)]">{drName(r.doctor)}</span>
            </div>
            {canView && <ViewButton onClick={() => onView(r)} />}
          </div>
        ))}
      </div>
    </>
  );
}

export function UpcomingList({ list, canView }: { list: UpcomingRow[]; canView: boolean }) {
  const [viewing, setViewing] = useState<UpcomingRow | null>(null);

  if (list.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] flex flex-col items-center gap-3 py-16 text-center">
        <CalendarClock size={36} className="text-[var(--color-ink-200)]" />
        <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-500)]">No upcoming patients</p>
        <p className="text-caption sm:text-xs text-[var(--color-ink-400)]">Patients whose counselling is partially completed and who are not yet admitted show here.</p>
      </div>
    );
  }

  // Patients whose surgery date has passed carry a small tag and come after the ones still to come
  const ordered = [...list.filter((r) => !datePassed(r)), ...list.filter(datePassed)];

  return (
    <>
      <UpcomingTable list={ordered} canView={canView} onView={setViewing} />
      {viewing && <CounsellingView r={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
