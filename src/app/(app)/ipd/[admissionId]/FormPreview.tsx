"use client";

// How a form reads in OT while it is frozen (or not opened for editing yet): the
// saved entries only, as an overview. Unfreeze shows the form itself.

import { useState } from "react";
import { format } from "date-fns";
import { Activity, BookOpen, ClipboardCheck, FileText, HeartPulse, ListChecks, NotebookPen, Package, ShieldCheck, Users, Utensils } from "lucide-react";
import { implantFieldsFor, type CounsellingImplant } from "@/lib/counselling-sheets";
import { implantGroup, paymentLabel } from "@/lib/counselling";
import {
  IMPLANT_VERIFY, educationStage, type ChecklistData, type ConsentsData, type EducationData, type ImplantData, type LogEntry, type NurseData, type OtNotesData, type Tick,
} from "@/lib/ipd-forms";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { CounsellingOverview, Lines } from "../../counselling/[visitId]/CounsellingPrintOverview";
import { InvestigationsForm, StageTabs, VITAL_KEYS, checklistGroups, openingStage, type EducationPart } from "./IpdForms";
import type { FileData } from "./PatientFile";

const dayTime = (iso: string) => format(new Date(iso), "d MMM yyyy, EEE, h:mm a");

function Section({ icon, title, right, children }: { icon: React.ReactNode; title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flat-box">
      <div className="flat-head flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--color-primary-600)] text-white">{icon}</span>
          <h3 className="text-sm font-semibold text-[var(--color-ink-900)]">{title}</h3>
        </div>
        {right}
      </div>
      <div className="flat-body">{children}</div>
    </section>
  );
}

/** "Label: value", several to a line, wrapping when it is full. Empty ones are left out. */
function Facts({ items }: { items: [string, React.ReactNode][] }) {
  const shown = items.filter(([, v]) => v != null && v !== "" && v !== false);
  if (!shown.length) return <Nothing />;
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-2">
      {shown.map(([k, v]) => (
        <div key={k} className="flex min-w-0 items-baseline gap-1.5 text-sm">
          <dt className="shrink-0 text-[var(--color-ink-500)]">{k}:</dt>
          <dd className="min-w-0 break-words font-semibold text-[var(--color-ink-900)]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const Nothing = ({ children = "Nothing entered yet." }: { children?: React.ReactNode }) => <p className="text-sm text-[var(--color-ink-500)]">{children}</p>;

function Count({ done, total, word }: { done: number; total: number; word: string }) {
  const all = done === total;
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${all ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{done} of {total} {word}</span>;
}

function VerifyList({ verify }: { verify: Partial<Record<string, Tick | null>> }) {
  const done = IMPLANT_VERIFY.filter((i) => verify[i.key]).length;
  return (
    <Section icon={<ShieldCheck size={14} />} title="Implant verification" right={<Count done={done} total={IMPLANT_VERIFY.length} word="checked" />}>
      {done === 0 ? <Nothing>None checked yet.</Nothing> : (
        <ol className="space-y-2">
          {IMPLANT_VERIFY.filter((i) => verify[i.key]).map((i, n) => (
            <li key={i.key} className="flex items-start gap-2 text-sm">
              <span className="w-6 shrink-0 text-right font-semibold tabular-nums text-[var(--color-ink-500)]">{n + 1}.</span>
              <span className="min-w-0">
                <span className="text-[var(--color-ink-800)]">{i.label}</span>
                <span className="block text-xs text-[var(--color-ink-500)]">{verify[i.key]!.by} · {dayTime(verify[i.key]!.at)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function ImplantPreview({ v, d }: { v: ImplantData; d: FileData }) {
  const kind = implantGroup(d.surgery ?? "");
  const x = v as unknown as CounsellingImplant;
  const pay = d.payment;
  return (
    <div>
      <Section icon={<Package size={14} />} title="Implant">
        <Facts items={[
          ["Planned implant", d.ctx.implant],
          ...(kind === "NONE" ? [] : kind === "IOL"
            ? [["Manufacturer", v.manufacturer], ["Model", v.model], ["IOL power", v.power && `${v.power} D`], ["A-constant", v.aConstant], ["Lot / batch no.", v.lot], ["Serial no.", v.serial], ["Expiry", v.expiry]]
            : implantFieldsFor(kind).map((f) => [f.label, String(x[f.key] ?? "")])) as [string, React.ReactNode][],
          ["Documents", (x.docs ?? []).map((f) => f.name).join(", ")],
          ["Payment", pay ? [paymentLabel(pay.mode, pay.type), pay.scheme, pay.policy].filter(Boolean).join(" · ") : ""],
        ]} />
      </Section>
      <VerifyList verify={v.verify} />
    </div>
  );
}

function ChecklistPreview({ v }: { v: ChecklistData }) {
  const groups = checklistGroups(v).filter((g) => g.items.length > 0);
  const oral = [v.lastOralMeal, v.lastOral && format(new Date(`2000-01-01T${v.lastOral}`), "h:mm a"), v.lastOralDiet, v.lastOralAmount].filter(Boolean).join(" · ");
  return (
    <div>
      <Section icon={<HeartPulse size={14} />} title="Vitals and handover">
        <Facts items={[
          ["BP (mmHg)", v.vitals.bp], ["Pulse (/min)", v.vitals.pulse], ["Temp (°F)", v.vitals.temp], ["SpO₂ (%)", v.vitals.spo2], ["RBS (mg/dL)", v.vitals.rbs], ["Weight (kg)", v.vitals.weight],
          ["Last oral intake", oral], ["Handed over to OT by", v.handedOverBy],
        ]} />
      </Section>
      {/* What was ticked Yes, and in red what was marked No with its reason; the count shows what is left */}
      {groups.map((g) => {
        const is = (i: string, x: "YES" | "NO") => v.answers[i]?.value === x;
        const shown = g.items.filter((i) => is(i, "YES") || is(i, "NO"));
        const no = shown.filter((i) => is(i, "NO")).length;
        const na = g.items.filter((i) => v.answers[i]?.value === "NA").length;
        return (
          <Section key={g.key} icon={<ListChecks size={14} />} title={g.title} right={
            <span className="flex items-center gap-2">
              {no > 0 && <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">{no} marked No</span>}
              {na > 0 && <span className="text-xs text-[var(--color-ink-500)]">{na} not applicable</span>}
              <Count done={shown.length - no} total={g.items.length - na} word="checked" />
            </span>
          }>
            {shown.length === 0 ? <Nothing>None checked yet.</Nothing> : (
              <ol className="space-y-2">
                {shown.map((i, n) => (
                  <li key={i} className={`flex items-start gap-2 text-sm ${is(i, "NO") ? "text-red-800" : "text-[var(--color-ink-800)]"}`}>
                    <span className={`w-6 shrink-0 text-right font-semibold tabular-nums ${is(i, "NO") ? "" : "text-[var(--color-ink-500)]"}`}>{n + 1}.</span>
                    <span className="min-w-0">
                      {i}{is(i, "NO") && <b className="font-semibold">: No</b>}
                      {is(i, "NO") && v.answers[i].remark && <span className="block text-xs">{v.answers[i].remark}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Section>
        );
      })}
    </div>
  );
}

function NursePreview({ v, log }: { v: NurseData; log: LogEntry[] }) {
  const entries = [...(v.entries ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  const older = log.filter((e) => e.kind === "vitals" || e.kind === "note" || !e.kind).reverse();
  if (!entries.length && !older.length) return <Nothing>No nurse notes yet.</Nothing>;
  return (
    <Section icon={<Activity size={14} />} title="Nurse notes" right={<span className="text-xs text-[var(--color-ink-500)]">{entries.length + older.length} note{entries.length + older.length === 1 ? "" : "s"}, newest first</span>}>
      <ul className="flat-list">
        {entries.map((e) => {
          const vitals = VITAL_KEYS.filter((k) => e.vitals?.[k.key]);
          return (
            <li key={e.id} className="flat-row text-sm">
              <p className="text-xs text-[var(--color-ink-500)]"><b className="font-semibold text-[var(--color-ink-900)]">{dayTime(e.at)}</b> · {e.by}{e.ordersFollowed && <> · Orders followed: <b className={e.ordersFollowed === "No" ? "text-red-700" : "text-[var(--color-ink-800)]"}>{e.ordersFollowed}</b></>}</p>
              {vitals.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                  {vitals.map((k) => <span key={k.key}><span className="text-[var(--color-ink-500)]">{k.label}</span> <b className="font-semibold text-[var(--color-ink-900)]">{e.vitals[k.key]}</b></span>)}
                </p>
              )}
              {e.note && <div className="mt-1 text-[var(--color-ink-800)]"><Lines text={e.note} /></div>}
            </li>
          );
        })}
        {older.map((e, i) => (
          <li key={`l${i}`} className="flat-row text-sm">
            <p className="text-xs text-[var(--color-ink-500)]"><b className="font-semibold text-[var(--color-ink-900)]">{dayTime(e.at)}</b> · {e.by}</p>
            <p className="mt-1 text-[var(--color-ink-800)]">{e.text}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function OtNotesPreview({ v, d }: { v: OtNotesData; d: FileData }) {
  const texts: [string, string | undefined][] = [
    ["Intra-operative findings", v.findings], ["Events / complications", v.complications], ["Post-operative instructions", v.instructions], ["Abort, in view of", v.abortInViewOf],
  ];
  const filled = texts.filter(([, t]) => t?.trim());
  return (
    <div>
      <Section icon={<Users size={14} />} title="Operation details">
        {d.surgery && <div className="mb-3"><SurgeryChip size="lg" eye={d.laterality} surgery={d.surgery} implant={d.implant} anaesthesia={d.anaesthesia} /></div>}
        <Facts items={[["Surgeon", v.surgeon || d.ctx.doctor], ["Assistant", v.assistant || "Not entered"], ["Anaesthetist", v.anaesthetist || "Not entered"], ["Scrub nurse", v.scrubNurse || "Not entered"],
          ["Date of surgery", d.surgeryDate ? format(new Date(d.surgeryDate), "d MMM yyyy, EEE") : "Not set"],
          // When the file came back from OT to the ward
          ["Shifted to IPD", d.returnedFromOtAt ? dayTime(d.returnedFromOtAt) : "Not shifted yet"]]} />
      </Section>
      <Section icon={<ClipboardCheck size={14} />} title="Procedure steps" right={<span className="text-xs text-[var(--color-ink-500)]">{v.steps.length} step{v.steps.length === 1 ? "" : "s"}</span>}>
        {v.steps.length === 0 ? <Nothing>No steps yet.</Nothing> : (
          <ol className="flat-list">
            {v.steps.map((s, i) => (
              <li key={i} className="flat-row flex gap-3 text-sm leading-snug text-[var(--color-ink-800)]">
                <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-[var(--color-primary-700)]">{i + 1}.</span><span className="min-w-0">{s}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Section icon={<NotebookPen size={14} />} title="Findings, events and instructions">
        {filled.length === 0 ? <Nothing /> : (
          <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {filled.map(([k, t]) => (
              <div key={k}><dt className="text-xs text-[var(--color-ink-500)]">{k}</dt><dd className="mt-0.5 text-sm text-[var(--color-ink-900)]"><Lines text={t ?? ""} /></dd></div>
            ))}
          </dl>
        )}
      </Section>
    </div>
  );
}

/* eslint-disable @typescript-eslint/no-explicit-any -- the forms' saved JSON, as FormPanel holds it */
export function FormPreview({ keyName, part, value, d }: { keyName: string; part?: EducationPart; value: any; d: FileData }) {
  // Pre-op and Post-op as two sub-tabs, as in the form
  const [stage, setStage] = useState(() => openingStage(d));
  const sheet = d.counsellingSheet;
  const overview = (kind: "consents" | "education" | "diet") => (
    <CounsellingOverview
      sheet={kind} surgery={d.surgery ?? ""} laterality={d.laterality} anaesthesia={d.anaesthesia} surgeryNotes={null}
      implant="" dateOfSurgery={d.ctx.surgeryDate ?? ""} operatedOn={null} implantInfo={{} as CounsellingImplant}
      payment="" payerLabel="" payer="" idLabel="" payerId="" docs={[]} estimate="" advance="" fit={false} fitBy={null} fitAt={null} orders={[]} stage={stage}
      consents={kind === "consents" ? (value as ConsentsData).items ?? [] : []}
      education={kind === "consents" ? ({} as EducationData) : { ...(value as EducationData), pre: educationStage(value as EducationData, "pre", d.ctx) }}
    />
  );
  switch (keyName) {
    // The doctor's notes stay editable here too (the pencil beside each one)
    case "investigations": return <InvestigationsForm f={d} ordering={false} readOnly canReport={false} canNote={d.canNote} preview />;
    case "counselling": return sheet
      ? <div><CounsellingOverview sheet="sheet" {...sheet} orders={[]} consents={[]} education={{} as EducationData} /><VerifyList verify={value.verify ?? {}} /></div>
      : <Nothing>No counselling record for this admission.</Nothing>;
    case "implant": return <ImplantPreview v={value} d={d} />;
    case "consents": return overview("consents");
    case "checklist": return <ChecklistPreview v={value} />;
    case "education": {
      const food = part === "diet" && Array.isArray(value.log) ? (value.log as LogEntry[]).filter((e) => e.kind === "food" || !e.kind).reverse() : [];
      return (
        <div className="space-y-4">
          <StageTabs value={stage} onChange={setStage} icon={part === "diet" ? <Utensils size={11} /> : <BookOpen size={11} />}
            labels={part === "diet" ? { pre: "Pre-op diet", post: "Post-op diet" } : { pre: "Pre-op education", post: "Post-op education" }} />
          {overview(part === "diet" ? "diet" : "education")}
          {food.length > 0 && (
            <Section icon={<Utensils size={14} />} title="Food intake record">
              <ul className="flat-list">{food.map((e, i) => <li key={i} className="flat-row text-sm text-[var(--color-ink-800)]"><span className="mr-2 font-semibold tabular-nums text-[var(--color-ink-500)]">{i + 1}.</span><span className="mr-3 text-xs tabular-nums text-[var(--color-ink-500)]">{dayTime(e.at)}</span>{e.text} <span className="text-xs text-[var(--color-ink-500)]">· {e.by}</span></li>)}</ul>
            </Section>
          )}
        </div>
      );
    }
    case "nurse": return <NursePreview v={value} log={Array.isArray(value.log) ? value.log : []} />;
    case "otNotes": return <OtNotesPreview v={value} d={d} />;
    default: return (
      <Section icon={<FileText size={14} />} title="Notes">
        {typeof value.text === "string" && value.text.trim() ? <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--color-ink-800)]">{value.text}</p> : <Nothing />}
      </Section>
    );
  }
}
