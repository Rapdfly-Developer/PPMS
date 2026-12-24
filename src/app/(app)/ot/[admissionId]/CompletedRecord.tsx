"use client";

// A completed operation, read in one place: the counselling sheets, the OT notes
// and the discharge notes, as three tabs under the patient banner.
import { useState, type ReactNode } from "react";
import { format } from "date-fns";
import { BookOpen, ClipboardList, FileCheck2, FileSignature, FlaskConical, Scissors, Utensils } from "lucide-react";
import { BrowserTabs } from "@/components/ui/BrowserTabs";
import { ChromeTabBar } from "@/components/ui/ChromeTabBar";
import { CASHLESS_TYPES, paymentLabel } from "@/lib/counselling";
import { invListFromOrders, isDischargeData, normalizeDischarge, reopenDischarge, type DischargeData } from "@/lib/ipd";
import { istTodayStr } from "@/lib/ist";
import { CounsellingOverview } from "../../counselling/[visitId]/CounsellingPrintOverview";
import type { CounsellingDetailData } from "../../counselling/[visitId]/CounsellingDetail";
import { DischargeDocument } from "../../ipd/[admissionId]/DischargeDocument";
import { InvestigationsForm } from "../../ipd/[admissionId]/IpdForms";
import { FitPage, dischargeHeader, type FileData } from "../../ipd/[admissionId]/PatientFile";

export type RecordTab = "counselling" | "notes" | "discharge";
type Sheet = "sheet" | "investigations" | "consents" | "education" | "diet";

const ON = { icon: "bg-[var(--color-primary-100)] text-[var(--color-primary-700)]", pill: "" };
const full = (iso: string) => format(new Date(iso), "d MMM yyyy, EEE, h:mm a");
const rupees = (n: number | null) => (n == null ? "" : `₹${n.toLocaleString("en-IN")}`);

function Nothing({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-[var(--color-ink-500)]">{children}</p>;
}

/** The Counselling module's sheets under its own sub-tabs, as summaries (read only here, except the doctor's notes on investigations). */
function CounsellingSheets({ data, d }: { data: CounsellingDetailData; d: FileData }) {
  const [sheet, setSheet] = useState<Sheet>("sheet");
  const { rec } = data;
  const current = data.orders.filter((o) => o.current);
  const cashless = CASHLESS_TYPES.find((t) => t.value === rec.paymentType);
  const tabs = [
    { id: "sheet", label: "Counselling Sheet", icon: <ClipboardList size={14} /> },
    { id: "investigations", label: "Investigations", icon: <FlaskConical size={14} /> },
    { id: "consents", label: "Consents", icon: <FileSignature size={14} /> },
    { id: "education", label: "Patient Education", icon: <BookOpen size={14} /> },
    { id: "diet", label: "Diet", icon: <Utensils size={14} /> },
  ];
  return (
    <div className="space-y-3">
      <ChromeTabBar label="Counselling sheets" variant="underline" dragDisabled activeId={sheet} onSelect={(id) => setSheet(id as Sheet)}
        tabs={tabs.map((t) => ({ ...t, title: t.label }))} />
      <CounsellingOverview
        sheet={sheet}
        surgery={data.surgery} laterality={data.laterality} anaesthesia={data.anaesthesia} surgeryNotes={data.surgeryNotes}
        implant={rec.implant} dateOfSurgery={rec.dateOfSurgery ? istTodayStr(new Date(rec.dateOfSurgery)) : ""} operatedOn={data.operatedOn} implantInfo={data.sheets.implant}
        payment={paymentLabel(rec.paymentMode, rec.paymentType)}
        payerLabel={cashless?.nameLabel ?? ""} payer={cashless ? rec.schemeName : ""}
        idLabel={cashless?.idLabel ?? ""} payerId={cashless ? rec.policyNumber : ""}
        docs={cashless ? rec.paymentDocs : []}
        estimate={rupees(rec.estimateAmount)}
        advance={rec.advancePaid != null ? rupees(rec.advancePaid) : rec.advanceReceived ? "Received" : ""}
        admitAt={rec.plannedAdmitDate ? `${format(new Date(`${rec.plannedAdmitDate}T00:00:00`), "d MMM yyyy, EEE")}${rec.plannedAdmitTime ? `, ${format(new Date(`2000-01-01T${rec.plannedAdmitTime}:00`), "h:mm a")}` : ""}` : ""}
        fit={rec.fitForSurgery} fitBy={rec.fitByName} fitAt={rec.fitAt}
        orders={current} consents={data.sheets.consents.items} education={data.sheets.education}
        investigations={<InvestigationsForm f={{ ...d, orders: current }} ordering={false} readOnly canReport={false} canNote={d.canNote} />}
      />
    </div>
  );
}

/** The discharge summary as it prints, and the notes added when it was signed. */
function DischargeNotes({ d }: { d: FileData }) {
  const saved = d.forms.find((f) => f.key === "discharge")?.data;
  const signed = d.status === "DISCHARGED";
  const text = typeof saved?.text === "string" ? saved.text.trim() : "";
  // Until it is signed, what is read from the file is shown as it is now, the same as in IPD
  const summary = !isDischargeData(saved) ? null : signed ? normalizeDischarge(saved, d.orders)
    : { ...reopenDischarge(saved, d.defaults.discharge as DischargeData, d.orders), invList: invListFromOrders(d.orders) };
  if (!signed && !summary && !text) return <Nothing>Not discharged yet. The discharge notes show here once they are written.</Nothing>;
  return (
    <div className="space-y-3">
      <p className={`rounded-lg border px-3 py-2 text-sm ${signed ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
        {signed
          ? <>Discharged{d.dischargedBy ? <> by <b>{d.dischargedBy}</b></> : ""}{d.dischargedAt ? <> on <b>{full(d.dischargedAt)}</b></> : ""}</>
          : <><b>Draft.</b> The patient is not discharged yet, so this summary is not signed.</>}
      </p>
      {d.dischargeNotes && (
        <div className="rounded-lg border border-[var(--color-border)] bg-white px-3 py-2">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--color-ink-500)]">Additional notes</p>
          <p className="mt-0.5 whitespace-pre-line text-sm text-[var(--color-ink-800)]">{d.dischargeNotes}</p>
        </div>
      )}
      {summary ? <FitPage><DischargeDocument s={summary} h={dischargeHeader(d)} /></FitPage>
        : text ? <p className="whitespace-pre-line rounded-lg border border-[var(--color-border)] bg-white p-3 text-sm text-[var(--color-ink-800)]">{text}</p>
        : <Nothing>No discharge summary was saved in this file.</Nothing>}
    </div>
  );
}

export function CompletedRecord({ d, counselling, notes, start }: {
  d: FileData; counselling: CounsellingDetailData | null;
  /** The OT notes panel (it stays open behind the other tabs, so nothing typed in it is lost). */
  notes: ReactNode;
  start: RecordTab;
}) {
  const [tab, setTab] = useState<RecordTab>(start);
  return (
    <div>
      <BrowserTabs label="Completed operation" active={tab} onSelect={(k) => setTab(k as RecordTab)}
        tabs={[
          { key: "counselling", label: "Counselling", glyph: <ClipboardList size={13} />, ...ON },
          { key: "notes", label: "OT Notes", glyph: <Scissors size={13} />, ...ON },
          { key: "discharge", label: "Discharge Notes", glyph: <FileCheck2 size={13} />, ...ON },
        ]} />
      <div className="ot-flat rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 sm:p-4">
        {tab === "counselling" && (counselling ? <CounsellingSheets data={counselling} d={d} /> : <Nothing>No counselling record for this operation.</Nothing>)}
        <div className={tab === "notes" ? "" : "hidden"}>{notes}</div>
        {tab === "discharge" && <DischargeNotes d={d} />}
      </div>
    </div>
  );
}
