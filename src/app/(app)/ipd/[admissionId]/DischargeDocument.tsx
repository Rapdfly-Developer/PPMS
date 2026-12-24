// Printable discharge summary (A4): a compact clinical report. Key facts sit in
// an "at a glance" panel; each section has a full-width ruled heading; empty
// sections are left out. Dark inks and solid rules so it prints clearly.
// Pure markup (no <header>/<nav>: the app's print styles hide those).
import type { ReactNode } from "react";
import { SurgeryInline } from "@/components/ui/SurgeryInline";
import { toDateDay } from "@/lib/ist";
import { hasOphthal } from "@/lib/print-sections";
import { NoteSummaryFixed } from "./NoteSummary";
import { AdmissionOphthalView, DischargeOphthalView } from "./AdmissionOphthalView";
import { applyLayout, withLastNote, ophthalOfNote, parseEvents, placedSections, showsOphthal, type AdmissionOphthal, type LastDoctorNote, admissionTypeText, dischargeTypeLabel, durationEnd, wardTypeText, type DischargeData } from "@/lib/ipd";
import { IpdPrintHeader } from "@/app/ipd-print/IpdPrintHeader";
import { EmrSummaryView, presetSections, type LatestVisit } from "./EmrSummaryView";

export interface DischargeHeader {
  hospital: string; address: string | null; contact: string | null; logoUrl: string | null; email?: string | null;
  doctor: string; qualifications: string | null; regNo: string | null; specialty?: string | null;
  patient: { name: string; age: number; sex: string; id: string; mobile?: string | null };
  fileNo: string | null; ward: string | null; wardType?: string | null; floor: string | null;
  type: string; typeOther: string | null;
  admittedOn: string;
  signed: { by: string; at: string } | null;
  /** The latest EMR visit, for the EMR summary section. */
  latestVisit?: LatestVisit | null;
  /** That visit's EMR data, when loaded on the server (the print page). */
  latestVisitData?: unknown;
  /** The Ophthal tab at the time of admission; a signed summary carries its own. */
  admissionOphthal?: AdmissionOphthal | null;
  /** The last doctor's note before discharge, for Condition at discharge. */
  lastNote?: LastDoctorNote | null;
}

const ACCENT = "#0f5f5c";
const TEXT = "#111111", RULE = "#404040", SHADE = "#D4D4D4", TINT = "#E6EFEE", ALERT = "#991B1B";
const exact = "[print-color-adjust:exact] [-webkit-print-color-adjust:exact]";
const day = (s?: string | null) =>
  s ? toDateDay(new Date(s.length === 10 ? `${s}T00:00:00+05:30` : s), "en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "";
const dayTime = (s?: string | null) => (s && s.length > 10 ? dateTime(s) : day(s));
const dateTime = (s: string) =>
  new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const SEX: Record<string, string> = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };
const lines = (v: string) => v.split("\n").map((l) => l.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean);
const has = (...v: string[]) => v.some((x) => x && x.trim());
const dr = (n: string) => `Dr. ${n.replace(/^Dr\.?\s*/i, "")}`;

/** The app's summary views, printed in the document's plain style: no cards, tints, chips or icons. */
const PLAIN_CSS = `
.dc-plain, .dc-plain * { background: transparent !important; box-shadow: none !important; border-radius: 0 !important; color: ${TEXT} !important; }
.dc-plain * { border-color: ${RULE} !important; border-left-width: 0 !important; border-right-width: 0 !important; border-top-width: 0 !important; }
.dc-plain table, .dc-plain th, .dc-plain td { border-width: 0 0 1px 0 !important; }
.dc-plain svg, .dc-plain .animate-spin { display: none !important; }
.dc-plain [class*="rounded-full"] { border-width: 0 !important; padding-left: 0 !important; padding-right: 0 !important; }
.dc-plain [class*="p-3"], .dc-plain [class*="px-3"], .dc-plain [class*="ml-5"] { padding-left: 0 !important; padding-right: 0 !important; margin-left: 0 !important; }
.dc-plain { font-size: 14px; line-height: 1.55; }
.dc-plain [class*="text-caption"], .dc-plain [class*="text-label"], .dc-plain [class*="text-sm"] { font-size: 14px !important; }
.dc-plain [class*="uppercase"] { font-size: 11.5px !important; letter-spacing: 0.1em; font-weight: 700; }
`;

/** Section: full-width ruled heading, content below. */
function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-[18px] break-inside-avoid">
      <h3 className={`pb-[3px] text-[12.5px] font-bold uppercase tracking-[0.12em] border-b-[1.5px] ${exact}`}
        style={{ color: ACCENT, borderColor: ACCENT }}>{title}</h3>
      <div className="pt-2 text-[14px] leading-[1.55] min-w-0">{children}</div>
    </section>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <span className="font-semibold">{children}</span>;
}

function Lines({ v }: { v: string }) {
  return <div className="space-y-0.5">{lines(v).map((l, i) => <p key={i}>{l}</p>)}</div>;
}

/** "19 Nov 2026, Thu: text" lines as a dated list (date on the left, entry beside it). */
function Course({ v }: { v: string }) {
  return (
    <div className="space-y-1">
      {lines(v).map((l, i) => {
        const m = l.match(/^([A-Za-z]{3},? \d{1,2} [A-Za-z]{3} \d{4}):\s*(.*)$/);
        return m ? (
          <div key={i} className="flex gap-3"><span className="w-[31mm] shrink-0 font-semibold">{m[1]}</span><span className="min-w-0">{m[2]}</span></div>
        ) : <p key={i}>{l}</p>;
      })}
    </div>
  );
}

function Bullets({ v }: { v: string }) {
  return (
    <ul className="space-y-1">
      {lines(v).map((l, i) => (
        <li key={i} className="flex gap-2"><span className={`mt-[9px] h-1 w-1 shrink-0 rounded-full ${exact}`} style={{ background: TEXT }} /><span>{l}</span></li>
      ))}
    </ul>
  );
}

const thCls = `border-y px-2.5 py-[5px] text-left text-[11.5px] font-bold uppercase tracking-wider ${exact}`;
const tdCls = "border-b px-2.5 py-[5px] align-top";

/** Ruled table with a shaded header row. */
function Grid({ head, rows, widths }: { head: string[]; rows: React.ReactNode[][]; widths: string[] }) {
  return (
    <table className="w-full border-collapse text-[14px]">
      <colgroup>{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
      <thead>
        <tr>{head.map((x, i) => <th key={i} className={thCls} style={{ borderColor: RULE, background: SHADE }}>{x}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={tdCls} style={{ borderColor: RULE }}>{c}</td>)}</tr>)}
      </tbody>
    </table>
  );
}

export function DischargeDocument({ h, s: saved }: { h: DischargeHeader; s: DischargeData }) {
  // Sections the doctor removed leave no trace in the printed summary
  const s = applyLayout(h.signed ? saved : withLastNote(saved, h.lastNote));
  const placed = saved.layout ? placedSections(saved.layout) : null;
  const surgical = has(s.procedure.name, s.procedure.implant);
  const events = parseEvents(s.procedure.events);
  const diagnoses = lines(s.diagnosis);
  const consultant = s.consultant || h.doctor;
  const procedure = [s.procedure.eye, s.procedure.name].filter(Boolean).join(" ");

  // Signed before the Ophthal tab stood under Examination on admission: shown as it was signed
  const oldExam = !!h.signed && saved.admissionOphthal === undefined;
  const onAdmission = placed && !placed.has("exam") ? null : h.signed ? saved.admissionOphthal : h.admissionOphthal;

  // The same for the condition at discharge, now the Ophthal part of the latest doctor's note
  const oldCondition = !!h.signed && saved.dischargeOphthal === undefined;
  const noteExam = h.signed ? saved.dischargeOphthal : ophthalOfNote(h.lastNote);
  const atDischarge = noteExam && (!placed || placed.has("condition")) && hasOphthal(noteExam.data) ? noteExam : null;

  // Vision and IOP in one table
  const eyeRows = ([
    ...(oldExam ? [["Vision on admission", s.findings.vaRe, s.findings.vaLe], ["IOP on admission", s.findings.iopRe, s.findings.iopLe]] : []),
    ...(oldCondition ? [["Vision at discharge", s.condition.vaRe, s.condition.vaLe], ["IOP at discharge", s.condition.iopRe, s.condition.iopLe]] : []),
  ] as [string, string, string][]).filter(([, re, le]) => has(re, le));

  const tag = (text: string, color: string) => (
    <span className={`inline-block rounded border-[1.5px] bg-white px-2 py-[1px] text-[11px] font-bold ${exact}`} style={{ borderColor: color, color }}>{text}</span>
  );
  const badge = h.signed ? tag("SIGNED · OTP VERIFIED", ACCENT) : null;

  const glance = ([
    surgical
      ? ["Procedure", <span key="p"><SurgeryInline eye={s.procedure.eye} surgery={s.procedure.name} implant={s.procedure.implant} anaesthesia={s.procedure.anaesthesia} />{s.procedure.date ? `, ${day(s.procedure.date)}` : ""}</span>]
      : null,
    ["Discharge", `${dischargeTypeLabel(s.dischargeType)}${s.dischargeType === "REFERRED" && s.referredTo ? ` to ${s.referredTo}` : ""}`],
  ] as ([string, ReactNode] | null)[]).filter((x): x is [string, ReactNode] => !!x);

  const footer = (
    <div className="mt-3 flex items-center justify-between gap-4 border-t pt-1.5 text-[11.5px] font-medium" style={{ borderColor: RULE }}>
      <span>{h.patient.name} · {h.patient.id}{h.fileNo ? ` · ${/^ip/i.test(h.fileNo) ? h.fileNo : `IP ${h.fileNo}`}` : ""}</span>
      {h.contact && <span className={`rounded px-2 py-0.5 font-bold text-white ${exact}`} style={{ background: ACCENT }}>Emergency: {h.contact}</span>}
      <span>Please bring this summary to every follow-up visit</span>
    </div>
  );

  return (
    <div className="mx-auto min-h-[297mm] w-[210mm] max-w-full bg-white px-[14mm] pt-0 pb-[10mm] print:min-h-0 print:w-auto print:py-0" style={{ fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif", color: TEXT }}>
      <style>{PLAIN_CSS}</style>
      <table className="w-full border-collapse">

        <tfoot><tr><td className="p-0">{footer}</td></tr></tfoot>
        <tbody><tr><td className="p-0 align-top">

          <IpdPrintHeader
            plus={2}
            hospital={{ name: h.hospital, logoUrl: h.logoUrl, address: h.address, contact: h.contact, email: h.email ?? null }}
            doctor={consultant}
            specialty={h.specialty ?? null}
            kicker="Clinical Report"
            title="Discharge Summary"
            dateText={`Discharged ${dayTime(s.dischargeDate) || "-"}`}
            badge={badge}
            boxes={[
              ["Patient", h.patient.name],
              ["Age / Gender", `${h.patient.age} yrs / ${SEX[h.patient.sex] ?? h.patient.sex}`],
              ["Phone", h.patient.mobile ?? ""],
              ["Hospital No. / IP No.", [h.patient.id, h.fileNo].filter(Boolean).join(" / ")],
              ["Admitted", day(h.admittedOn)],
              ["Ward / Floor", [h.ward && `Ward ${h.ward}`, wardTypeText(h.wardType), h.floor && `Floor ${h.floor}`].filter(Boolean).join(", ")],
              ["Admission", admissionTypeText(h.type, h.typeOther)],
            ]}
          />

          {/* At a glance */}
          <div className={`border-l-[3px] break-inside-avoid ${exact}`} style={{ borderColor: ACCENT, background: TINT }}>
            <div className="px-3.5 pt-2.5 pb-1.5">
              <p className="text-[11.5px] font-bold uppercase tracking-[0.1em]" style={{ color: ACCENT }}>Diagnosis</p>
              {diagnoses.length
                ? diagnoses.map((d, i) => <p key={i} className="text-[14.5px] font-bold leading-snug">{d}</p>)
                : <p className="text-[14px]">-</p>}
            </div>
            <div className="mt-1 grid grid-cols-2 gap-6 px-3.5 pb-2.5 text-[13.5px]">
              {glance.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider">{k}</p>
                  <p className="font-semibold leading-snug">{v || "-"}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Clinical sections (empty ones are left out) */}
          {has(s.complaints) && <Row title="Presenting complaints"><Lines v={s.complaints} /></Row>}
          {has(s.history, s.allergies) && (
            <Row title="History">
              {has(s.history) && <Lines v={s.history} />}
              <p><Label>Allergies: </Label>{s.allergies || "None known"}</p>
            </Row>
          )}
          {onAdmission && <Row title="Examination on admission"><div className="dc-plain"><AdmissionOphthalView exam={onAdmission} /></div></Row>}
          {(eyeRows.length > 0 || (oldExam && has(s.findings.anterior, s.findings.posterior)) || (oldCondition && has(s.condition.eye))) && (
            <Row title="Examination">
              {eyeRows.length > 0 && (
                <div className="mb-1">
                  <Grid head={["", "Right eye (RE)", "Left eye (LE)"]} widths={["40%", "30%", "30%"]}
                    rows={eyeRows.map(([k, re, le]) => [<span key="k" className="font-semibold">{k}</span>, re || "-", le || "-"])} />
                </div>
              )}
              {oldExam && has(s.findings.anterior) && <p><Label>Anterior segment (on admission): </Label>{lines(s.findings.anterior).join("; ")}</p>}
              {oldExam && has(s.findings.posterior) && <p><Label>Posterior segment (on admission): </Label>{lines(s.findings.posterior).join("; ")}</p>}
              {oldCondition && has(s.condition.eye) && <p><Label>Operated / affected eye at discharge: </Label>{s.condition.eye}</p>}
            </Row>
          )}
          {((s.invList?.length ?? 0) > 0 || has(s.investigations)) && (
            <Row title="Investigations">
              {s.invList && s.invList.length > 0 && (
                <Grid head={["Eye", "Investigation", "Done on", "Report"]} widths={["10%", "46%", "20%", "24%"]}
                  rows={s.invList.map((r) => [
                    r.eye || "-", <span key="t"><span className="font-semibold">{r.test}</span>{r.note && <span className="block whitespace-pre-line text-[12.5px]">{r.note}</span>}</span>, day(r.ordered) || "-",
                    r.received ? `Received ${day(r.received)}` : <span key="p" className="font-bold">Pending</span>,
                  ])} />
              )}
              {has(s.investigations) && (s.invList?.length
                ? <p className="mt-1"><Label>Key findings: </Label>{lines(s.investigations).join("; ")}</p>
                : <Bullets v={s.investigations} />)}
            </Row>
          )}
          {h.latestVisit && showsOphthal(saved, !!h.signed) && (() => {
            const emr = saved.emrSummary ?? { mode: "long" as const, sections: presetSections("long") };
            return (
              <Row title={`Ophthal summary (${emr.mode === "short" ? "short" : emr.mode === "long" ? "long" : "custom"}), ${day(h.latestVisit.date)}`}>
                <div className="dc-plain"><EmrSummaryView visit={h.latestVisit} mode={emr.mode} sections={emr.sections} data={h.latestVisitData} /></div>
              </Row>
            );
          })()}
          {surgical && (
            <Row title="Procedure">
              <Grid head={["Procedure", "Date", "Anaesthesia", "Implant", "Surgeon"]} widths={["30%", "14%", "18%", "20%", "18%"]}
                rows={[[
                  <span key="p" className="font-semibold">{procedure ? <SurgeryInline eye={s.procedure.eye} surgery={s.procedure.name} /> : "-"}</span>, day(s.procedure.date) || "-",
                  s.procedure.anaesthesia || "-", s.procedure.implant || "-", s.procedure.surgeon ? dr(s.procedure.surgeon) : "-",
                ]]} />
              {has(s.procedure.events) && (events.eventful ? (
                <div className="mt-2">
                  <p className="font-bold">Eventful</p>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-0.5">
                    {events.facts.map((x, i) => <p key={i}><Label>{x.label}: </Label>{x.value}</p>)}
                    {events.other.length > 0 && <p className="col-span-2"><Label>{events.facts.length ? "Also" : "Events"}: </Label>{events.other.join("; ")}</p>}
                  </div>
                </div>
              ) : <p className="mt-1"><Label>Intra-operative: </Label>Uneventful</p>)}
            </Row>
          )}
          {has(s.course) && <Row title="Course in hospital"><Course v={s.course} /></Row>}
          {atDischarge && <Row title="Condition at discharge"><div className="dc-plain"><DischargeOphthalView exam={atDischarge} /></div></Row>}
          {oldCondition && (h.lastNote || has(s.condition.general)) && (!placed || placed.has("condition")) && (
            <Row title="Condition at discharge">
              {has(s.condition.general) && <p className="mb-1.5"><Label>General condition: </Label>{s.condition.general}</p>}
              {h.lastNote && (
                <>
                  <p className="mb-1 text-[12.5px] font-semibold">Last doctor&apos;s note, {dayTime(h.lastNote.at)}{h.lastNote.by ? `, ${h.lastNote.by}` : ""}</p>
                  <div className="dc-plain"><NoteSummaryFixed copy={h.lastNote.copy} mode={saved.conditionSummary ?? "summary"} /></div>
                </>
              )}
            </Row>
          )}

          {(!placed || placed.has("meds")) && <Row title="Medicines on discharge">
            {s.meds.length === 0 ? <p>No medicines prescribed.</p> : (
              <Grid head={["#", "Eye", "Route", "Medicine", "Dose", "How often", "For"]} widths={["4%", "7%", "10%", "31%", "12%", "19%", "17%"]}
                rows={s.meds.map((m, i) => [
                  i + 1, <span key="e" className="font-semibold">{m.eye}</span>, m.route ?? "",
                  <span key="n"><span className="font-semibold">{m.name}</span>{m.instructions && <span className="block text-[12px] font-medium italic">{m.instructions}</span>}</span>,
                  m.dose, m.frequency,
                  <span key="d">{m.duration}{durationEnd(m.duration, s.dischargeDate) && <span className="block text-[12px] font-medium">{durationEnd(m.duration, s.dischargeDate)}</span>}</span>,
                ])} />
            )}
          </Row>}

          {has(s.advice) && <Row title="Advice"><Bullets v={s.advice} /></Row>}

          {(saved.layout?.custom ?? []).filter((c) => placed?.has("c:" + c.id) && has(c.text)).map((c) => <Row key={c.id} title={c.title}><Bullets v={c.text} /></Row>)}

          {(has(s.warning) || s.followUpDate) && (
            <div className={`mt-2.5 grid gap-3 break-inside-avoid ${has(s.warning) && s.followUpDate ? "grid-cols-[1fr_auto]" : "grid-cols-1"}`}>
              {has(s.warning) ? (
                <div className={`border-[1.5px] px-2.5 py-1.5 ${exact}`} style={{ borderColor: ALERT }}>
                  <p className="mb-0.5 text-[11.5px] font-bold uppercase tracking-[0.1em]" style={{ color: ALERT }}>Come back immediately if</p>
                  <ul className="space-y-0.5 text-[13px] leading-[1.45]">
                    {lines(s.warning).filter((l) => !/^return to the hospital/i.test(l)).map((l, i) => <li key={i}>• {l}</li>)}
                  </ul>
                </div>
              ) : null}
              {s.followUpDate && (
                <div className={`self-start justify-self-end px-4 py-1.5 text-center ${exact}`} style={{ background: ACCENT }}>
                  <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-white">Next review</p>
                  <p className="text-[16px] font-bold leading-tight text-white">{day(s.followUpDate)}</p>
                  {s.followUpNote && <p className="text-[12px] text-white">{s.followUpNote}</p>}
                </div>
              )}
            </div>
          )}

          {/* Signatures */}
          <div className="mt-6 grid grid-cols-2 gap-12 break-inside-avoid text-[13px]">
            <div>
              <div className="h-8" />
              <div className="border-t pt-1" style={{ borderColor: RULE }}>
                <p className="font-bold">{dr(h.signed?.by ?? consultant)}</p>
                <p>{[h.qualifications, h.regNo && `Reg. ${h.regNo}`].filter(Boolean).join(" · ") || "Treating consultant"}</p>
                {h.signed && <p className="mt-0.5 text-[12px] font-semibold" style={{ color: ACCENT }}>Signed electronically, verified by OTP · {dateTime(h.signed.at)}</p>}
              </div>
            </div>
            <div>
              <div className="h-8" />
              <div className="border-t pt-1" style={{ borderColor: RULE }}>
                <p className="font-bold">Patient / attendant</p>
                <p>I have received and understood the advice.</p>
              </div>
            </div>
          </div>
        </td></tr></tbody>
      </table>
    </div>
  );
}
