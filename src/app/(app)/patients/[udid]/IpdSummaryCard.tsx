"use client";

// The profile's summary card for a patient opened from IPD: Short / Long / AI of
// the discharge summary, or of the latest doctor's note until the discharge.

import { useMemo, useState, type ReactNode } from "react";
import { Activity, Hospital } from "lucide-react";
import { SurgeryInline } from "@/components/ui/SurgeryInline";
import { parseEvents, applyLayout, dischargeTypeLabel, durationEnd, placedSections, type DischargeData } from "@/lib/ipd";
import { noteEmrData, noteSummaryProse, type EmrCopy } from "@/lib/ipd-emr-copy";
import type { IpdProfileSummary } from "@/lib/ipd-profile-summary";
import { hasOphthal } from "@/lib/print-sections";
import { AdmissionOphthalView, DischargeOphthalView } from "../../ipd/[admissionId]/AdmissionOphthalView";
import { EmrSummaryView, presetSections } from "../../ipd/[admissionId]/EmrSummaryView";
import { NoteSummaryFixed } from "../../ipd/[admissionId]/NoteSummary";
import { AIContent, Block, Cols, DataTable, TD, TD_MUTED, TH, VisitSummaryTabBar, VisitSummaryTabBody } from "./VisitSummaryTabs";

type Tab = "short" | "long" | "ai";
type Discharge = Extract<IpdProfileSummary, { kind: "discharge" }>;

const day = (s: string) =>
  new Date(s.length === 10 ? `${s}T00:00:00+05:30` : s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const dayTime = (s: string) =>
  new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const lines = (v: string) => v.split("\n").map((l) => l.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean);
const has = (...v: string[]) => v.some((x) => x?.trim());

function Text({ children }: { children: ReactNode }) {
  return <p className="text-caption leading-relaxed text-[var(--color-ink-700)]">{children}</p>;
}
function Named({ label, children }: { label: string; children: ReactNode }) {
  return <Text><span className="font-semibold text-[var(--color-ink-900)]">{label}: </span>{children}</Text>;
}
function List({ v }: { v: string }) {
  const l = lines(v);
  if (l.length === 1) return <Text>{l[0]}</Text>;
  return <ul className="list-disc space-y-0.5 pl-4">{l.map((x, i) => <li key={i} className="text-caption leading-relaxed text-[var(--color-ink-700)]">{x}</li>)}</ul>;
}

function Meds({ s }: { s: DischargeData }) {
  return (
    <DataTable minWidth={460}>
      <Cols widths={["5%", "34%", "19%", "20%", "22%"]} />
      <tbody>
        {s.meds.map((m, i) => {
          const till = durationEnd(m.duration, s.dischargeDate);
          return (
            <tr key={i}>
              <td className={TD_MUTED}>{i + 1}</td>
              <td className={`${TD} font-semibold`}>
                {m.eye && <span className="mr-2 font-bold text-[var(--color-primary-700)]">{m.eye}</span>}{m.name}
                {m.instructions && <span className="block font-normal italic text-[var(--color-ink-500)]">{m.instructions}</span>}
              </td>
              <td className={TD_MUTED}>{[m.dose, m.route].filter(Boolean).join(", ") || "-"}</td>
              <td className={TD_MUTED}>{m.frequency || "-"}</td>
              <td className={TD_MUTED}>{[m.duration, till].filter(Boolean).join(", ") || "-"}</td>
            </tr>
          );
        })}
      </tbody>
    </DataTable>
  );
}

function DischargeBody({ d, long }: { d: Discharge; long: boolean }) {
  // Sections the doctor removed from the summary are not shown here either
  const s = applyLayout(d.data);
  const placed = d.data.layout ? placedSections(d.data.layout) : null;
  const shows = (id: string) => !placed || placed.has(id);
  const p = s.procedure;
  const events = parseEvents(p.events);
  // Signed before the Ophthal tab stood under Examination on admission: shown as it was signed
  const oldExam = d.data.admissionOphthal === undefined;
  // The same for the condition at discharge, now the Ophthal part of the latest doctor's note
  const oldCondition = d.data.dischargeOphthal === undefined;
  const eyeRows = ([
    ...(oldExam ? [["Vision on admission", s.findings.vaRe, s.findings.vaLe], ["IOP on admission", s.findings.iopRe, s.findings.iopLe]] : []),
    ...(oldCondition ? [["Vision at discharge", s.condition.vaRe, s.condition.vaLe], ["IOP at discharge", s.condition.iopRe, s.condition.iopLe]] : []),
  ] as [string, string, string][]).filter(([, re, le]) => has(re, le));
  const emr = d.data.emrSummary ?? { mode: "long" as const, sections: presetSections("long") };

  return (
    <div className="space-y-4">
      {long && (
        <Block label="Discharge">
          <Text>{dischargeTypeLabel(s.dischargeType)}{s.dischargeType === "REFERRED" && s.referredTo ? ` to ${s.referredTo}` : ""}</Text>
        </Block>
      )}
      {has(s.diagnosis) && <Block label="Diagnosis"><List v={s.diagnosis} /></Block>}
      {long && has(s.complaints) && <Block label="Presenting complaints"><List v={s.complaints} /></Block>}
      {long && has(s.history) && <Block label="History"><List v={s.history} /></Block>}
      {has(s.allergies) && <Block label="Allergies"><Text>{s.allergies}</Text></Block>}

      {long && d.data.admissionOphthal && shows("exam") && <Block label="Examination on admission"><AdmissionOphthalView exam={d.data.admissionOphthal} /></Block>}
      {long && (eyeRows.length > 0 || (oldExam && has(s.findings.anterior, s.findings.posterior)) || (oldCondition && has(s.condition.eye))) && (
        <Block label="Examination">
          {eyeRows.length > 0 && (
            <DataTable>
              <Cols widths={["38%", "31%", "31%"]} />
              <thead><tr><th className={TH} /><th className={TH}>RE</th><th className={TH}>LE</th></tr></thead>
              <tbody>{eyeRows.map(([k, re, le]) => <tr key={k}><td className={TD_MUTED}>{k}</td><td className={TD}>{re || "-"}</td><td className={TD}>{le || "-"}</td></tr>)}</tbody>
            </DataTable>
          )}
          {oldExam && has(s.findings.anterior) && <Named label="Anterior segment (on admission)">{lines(s.findings.anterior).join("; ")}</Named>}
          {oldExam && has(s.findings.posterior) && <Named label="Posterior segment (on admission)">{lines(s.findings.posterior).join("; ")}</Named>}
          {oldCondition && has(s.condition.eye) && <Named label="Operated / affected eye at discharge">{s.condition.eye}</Named>}
        </Block>
      )}
      {long && ((s.invList?.length ?? 0) > 0 || has(s.investigations)) && (
        <Block label="Investigations">
          {s.invList && s.invList.length > 0 && (
            <DataTable>
              <Cols widths={["12%", "44%", "20%", "24%"]} />
              <tbody>
                {s.invList.map((r) => (
                  <tr key={r.id}>
                    <td className={`${TD} font-bold`}>{r.eye || "-"}</td><td className={TD}>{r.test}{r.note && <span className="block whitespace-pre-line text-[var(--color-ink-500)]">{r.note}</span>}</td>
                    <td className={TD_MUTED}>{r.ordered ? day(r.ordered) : "-"}</td>
                    <td className={TD_MUTED}>{r.received ? `Received ${day(r.received)}` : "Pending"}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          {has(s.investigations) && <Named label="Key findings">{lines(s.investigations).join("; ")}</Named>}
        </Block>
      )}
      {long && d.latestVisit && shows("emrSummary") && (
        <Block label={`Ophthal summary, ${day(d.latestVisit.date)}`}>
          <EmrSummaryView visit={d.latestVisit} mode={emr.mode} sections={emr.sections} />
        </Block>
      )}

      {has(p.name) && (
        <Block label="Procedure">
          <Text><SurgeryInline eye={p.eye} surgery={p.name} implant={p.implant} anaesthesia={p.anaesthesia} />{p.date ? `, ${day(p.date)}` : ""}</Text>
          {long && has(p.surgeon) && <Named label="Surgeon">{`Dr. ${p.surgeon.replace(/^Dr\.?\s*/i, "")}`}</Named>}
          {long && has(p.events) && !events.eventful && <Named label="Intra-operative">Uneventful</Named>}
          {long && events.eventful && (
            <div className="mt-1.5">
              <Text><span className="font-semibold text-amber-800">Eventful</span></Text>
              {events.facts.map((x, i) => <Named key={i} label={x.label}>{x.value}</Named>)}
              {events.other.length > 0 && <Named label={events.facts.length ? "Also" : "Events"}>{events.other.join("; ")}</Named>}
            </div>
          )}
        </Block>
      )}
      {long && has(s.course) && <Block label="Course in hospital"><List v={s.course} /></Block>}
      {long && d.data.dischargeOphthal && shows("condition") && hasOphthal(d.data.dischargeOphthal.data) && <Block label="Condition at discharge"><DischargeOphthalView exam={d.data.dischargeOphthal} /></Block>}
      {oldCondition && shows("condition") && (has(s.condition.general) || (long && d.lastNote)) && (
        <Block label="Condition at discharge">
          {has(s.condition.general) && <Text>{s.condition.general}</Text>}
          {long && d.lastNote && (
            <div className="mt-2">
              <p className="mb-1.5 text-caption font-semibold text-[var(--color-ink-900)]">Last doctor&apos;s note, {dayTime(d.lastNote.at)}{d.lastNote.by ? `, ${d.lastNote.by}` : ""}</p>
              <NoteSummaryFixed copy={d.lastNote.copy} mode={d.data.conditionSummary ?? "summary"} />
            </div>
          )}
        </Block>
      )}

      {s.meds.length > 0 && <Block label="Medicines on discharge"><Meds s={s} /></Block>}
      {long && has(s.advice) && <Block label="Advice"><List v={s.advice} /></Block>}
      {long && (d.data.layout?.custom ?? []).filter((c) => placed?.has(`c:${c.id}`) && has(c.text)).map((c) => <Block key={c.id} label={c.title}><List v={c.text} /></Block>)}
      {long && has(s.warning) && <Block label="Come back immediately if"><List v={lines(s.warning).filter((l) => !/^return to the hospital/i.test(l)).join("\n")} /></Block>}
      {s.followUpDate && <Block label="Next review"><Text>{day(s.followUpDate)}{s.followUpNote ? `, ${s.followUpNote}` : ""}</Text></Block>}
    </div>
  );
}

function NoteBody({ copy, tab }: { copy: EmrCopy; tab: Tab }) {
  const emrData = useMemo(() => noteEmrData(copy), [copy]);
  const prose = useMemo(() => noteSummaryProse(copy), [copy]);
  return (
    <VisitSummaryTabBody
      tab={tab} loading={false} shortData={null} emrData={emrData}
      aiText={prose} aiSource="local" aiNotice={null} aiError={null}
      complaint={(emrData.generalExam?.chiefComplaint as string | undefined) ?? null} diagnoses={[]}
      emptyNote="Nothing was recorded in this note."
    />
  );
}

export function IpdSummaryCard({ summary, bare = false, dayNote = false }: {
  summary: IpdProfileSummary;
  /** Inside a panel that already has its own border and padding (Previous Visits). */
  bare?: boolean;
  /** A note shown on the day it was written, so not called the latest. */
  dayNote?: boolean;
}) {
  const [tab, setTab] = useState<Tab>("short");
  const isNote = summary.kind === "note";
  // Older notes are plain text: there is nothing to split into Short, Long and AI
  const plain = summary.kind === "note" && !summary.copy;
  const noteTime = summary.kind !== "note" ? ""
    : dayNote ? `${dayTime(summary.writtenAt)}${summary.edited ? `, edited ${dayTime(summary.at)}` : ""}`
    : `${summary.edited ? "edited " : ""}${dayTime(summary.at)}`;
  return (
    <div className={bare ? "" : "mt-4 rounded-xl border border-[var(--color-border)] bg-white overflow-hidden"}>
      <div className={`${bare ? "pb-3" : "px-4 py-2"} border-b border-[var(--color-border)] flex items-center justify-between gap-2 overflow-hidden`}>
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <Activity size={13} className="text-[var(--color-primary-600)] shrink-0" />
          <span className="text-caption sm:text-xs font-semibold text-[var(--color-ink-800)]">{isNote ? (dayNote ? "Doctor's Note" : "Latest Doctor's Note") : "Discharge Summary"}</span>
          <span className="text-[var(--color-ink-300)] text-micro sm:text-caption">·</span>
          <span className="text-micro sm:text-caption text-[var(--color-ink-400)]">{isNote ? `${noteTime}${summary.by ? `, ${summary.by}` : ""}` : day(summary.at)}</span>
          {!plain && <VisitSummaryTabBar tab={tab} switchTab={setTab} loading={false} compact />}
        </div>
        <span className="flex items-center gap-1 text-caption text-[var(--color-ink-400)] shrink-0 max-w-[38%] truncate" title={summary.hospital}>
          <Hospital size={11} className="shrink-0" /><span className="truncate">{summary.hospital}</span>
        </span>
      </div>
      <div className={bare ? "pt-4" : "px-4 py-3"}>
        {summary.kind === "note"
          ? summary.copy
            ? <NoteBody copy={summary.copy} tab={tab} />
            : <p className="whitespace-pre-line text-caption leading-relaxed text-[var(--color-ink-700)]">{summary.text}</p>
          : tab === "ai"
            ? <div className="summary-text"><AIContent text={summary.prose} error={null} source="local" notice={null} /></div>
            : <div className="summary-text"><DischargeBody d={summary} long={tab === "long"} /></div>}
      </div>
    </div>
  );
}
