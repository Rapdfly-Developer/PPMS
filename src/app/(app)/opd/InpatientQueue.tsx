"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { BedDouble, Building2, Phone, Scissors } from "lucide-react";
import clsx from "clsx";
import { IPD_STATUS_LABEL, admissionTypeText, type IpdStatus } from "@/lib/ipd";
import { OT_STAGE_LABEL, OT_STAGE_PILL } from "@/lib/ot";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import type { IpdRow } from "@/app/(app)/ipd/IpdClient";
import { fileReady, otToday, type OtRow } from "@/app/(app)/ot/OtClient";

/* Today's IPD and OT, laid out like Today's Queue in the OPD tab:
   heading, one card per hospital, then numbered patient rows. */

interface Hospital { id: string; name: string; logoUrl: string | null }

interface QueueRow {
  id: string;
  hospital: Hospital;
  /** Null when the viewer may not open the record; the row then reads as plain text. */
  href: string | null;
  when: string;
  whenLabel: string;
  patient: { name: string; udid: string; age: number; sex: string; mobile?: string | null };
  chips: ReactNode;
  tag?: string;
  /** The patient's file is not ready for surgery yet. */
  dotted?: boolean;
  status: { label: string; color: string } | null;
  note?: string;
}

const IPD_STATUS_COLOR: Record<string, string> = {
  ADMITTED: "bg-sky-50 text-sky-700",
  IN_OT: "bg-violet-50 text-violet-700",
  POST_OP: "bg-emerald-50 text-emerald-700",
};

const NAV_CLS = "flex-1 min-w-0 hover:opacity-80 transition-opacity";
const time = (iso: string) => format(new Date(iso), "h:mm a");

function Row({ r, serial }: { r: QueueRow; serial: number }) {
  const info = (
    <>
      <p className="font-semibold text-[var(--color-ink-900)] text-label sm:text-sm truncate">{r.patient.name}</p>
      <div className="flex items-center gap-2 mt-0.5 flex-wrap">
        <span title="PPMS ID" className="font-mono text-micro sm:text-caption text-[#115E59] bg-[#F0F8F6] px-1.5 py-0.5 rounded">{r.patient.udid}</span>
        <span className="text-caption text-[var(--color-ink-400)]">{r.patient.age}y / {r.patient.sex ? r.patient.sex.charAt(0).toUpperCase() : ""}</span>
        {r.patient.mobile && (
          <span className="inline-flex items-center gap-0.5 text-caption text-[var(--color-ink-400)]"><Phone size={9} /> {r.patient.mobile}</span>
        )}
        {r.chips}
      </div>
    </>
  );
  return (
    <div className={clsx("flex items-center gap-3 px-4 py-3 rounded-xl border bg-white hover:bg-[var(--color-primary-50)] hover:border-[var(--color-primary-200)] transition-colors", r.dotted ? "border-dashed border-[var(--color-ink-300)]" : "border-[var(--color-border)]")}>
      <div className="w-6 shrink-0 flex items-center justify-center">
        <span className="text-caption sm:text-xs font-bold text-[var(--color-ink-400)] tabular-nums">{serial}</span>
      </div>
      <div className="w-px self-stretch bg-[var(--color-border)] hidden sm:block" />
      <div className="w-24 shrink-0 hidden sm:flex items-center justify-center">
        <span className="flex flex-col items-center leading-tight">
          <span className="whitespace-nowrap text-sm font-black text-[var(--color-ink-900)] tabular-nums tracking-tight">{r.when}</span>
          <span className="mt-0.5 whitespace-nowrap text-caption text-gray-400">{r.whenLabel}</span>
        </span>
      </div>
      <div className="w-px self-stretch bg-[var(--color-border)] hidden sm:block" />
      {r.href ? <Link href={r.href} className={NAV_CLS}>{info}</Link> : <div className="flex-1 min-w-0">{info}</div>}
      <div className="flex flex-col items-end gap-1 shrink-0">
        <div className="flex items-center gap-1.5">
          {r.tag && (
            <span className="hidden sm:inline text-caption font-medium px-2 py-0.5 rounded-full bg-[var(--color-surface-sunken)] text-[var(--color-ink-500)] whitespace-nowrap">{r.tag}</span>
          )}
          {r.status && (
            <span className={clsx("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-caption font-semibold whitespace-nowrap", r.status.color)}>
              <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-current" />
              {r.status.label}
            </span>
          )}
        </div>
        {r.note && <span className="text-caption text-[var(--color-ink-400)]">{r.note}</span>}
      </div>
    </div>
  );
}

function Queue({ title, countLabel, allHref, allLabel, rows, emptyIcon, emptyTitle, emptyText }: {
  title: string; countLabel: string; allHref: string; allLabel: string; rows: QueueRow[];
  emptyIcon: ReactNode; emptyTitle: string; emptyText: string;
}) {
  const groups = new Map<string, { hospital: Hospital; rows: QueueRow[] }>();
  for (const r of rows) {
    if (!groups.has(r.hospital.id)) groups.set(r.hospital.id, { hospital: r.hospital, rows: [] });
    groups.get(r.hospital.id)!.rows.push(r);
  }
  const list = [...groups.values()].sort((a, b) => a.hospital.name.localeCompare(b.hospital.name));
  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
        <h2 className="text-heading-sm sm:text-base font-semibold text-[var(--color-ink-900)]">
          {title}
          <span className="ml-2 text-label sm:text-sm font-normal text-[var(--color-ink-400)]">{rows.length} total</span>
        </h2>
        <Link href={allHref} className="text-caption sm:text-xs font-semibold text-[var(--color-primary-600)] hover:underline whitespace-nowrap">{allLabel} →</Link>
      </div>
      {list.length === 0 ? (
        <div className="surface-card flex flex-col items-center justify-center py-16 gap-4 text-center">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center bg-[var(--color-surface-sunken)]">{emptyIcon}</div>
          <div>
            <p className="text-heading-sm sm:text-base font-semibold text-[var(--color-ink-700)]">{emptyTitle}</p>
            <p className="text-label sm:text-sm text-[var(--color-ink-400)] mt-1 max-w-xs mx-auto">{emptyText}</p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {list.map(({ hospital: h, rows: hRows }) => (
            <div key={h.id} className="surface-card p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="shrink-0 w-8 h-8 rounded-lg bg-[var(--color-primary-50)] flex items-center justify-center overflow-hidden">
                    {h.logoUrl
                      ? <img src={h.logoUrl} alt={h.name} className="w-full h-full object-cover" />
                      : <Building2 size={15} className="text-[var(--color-primary-700)]" />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-label sm:text-sm font-bold text-[var(--color-ink-900)] truncate">{h.name}</p>
                    <p className="text-caption text-[var(--color-ink-400)]">{hRows.length} {countLabel}</p>
                  </div>
                </div>
                <span className="shrink-0 text-caption font-bold px-2.5 py-1 rounded-full bg-[var(--color-primary-50)] text-[var(--color-primary-700)]">{hRows.length}</span>
              </div>
              {hRows.length > 0 && <div className="space-y-2">{hRows.map((r, i) => <Row key={r.id} r={r} serial={i + 1} />)}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function IpdQueue({ rows, canViewPatient }: { rows: IpdRow[]; canViewPatient: boolean }) {
  return (
    <Queue
      title="Today's IPD" countLabel="in IPD" allHref="/ipd" allLabel="View all IPD"
      emptyIcon={<BedDouble size={28} className="text-[var(--color-ink-300)]" />}
      emptyTitle="No patients in IPD" emptyText="Admitted patients will appear here."
      rows={rows.map((r) => ({
        id: r.id,
        hospital: r.hospital,
        href: canViewPatient ? `/patients/${r.patient.udid}?source=ipd&returnTo=${encodeURIComponent("/opd?tab=ipd")}` : null,
        when: format(new Date(r.admittedOn), "d MMM"),
        whenLabel: "Admitted",
        patient: r.patient,
        // As in the IPD list: the surgery for pre-op admissions, else the diagnosis
        chips: r.type === "PRE_OP" && r.surgery
          ? <SurgeryChip eye={r.laterality} surgery={r.surgery} anaesthesia={r.anaesthesia} />
          : r.diagnoses.map((d, i) => (
            <span key={i} className="clinical-diagnosis-chip inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-caption">
              {d.laterality && <span className="clinical-laterality shrink-0">{d.laterality}</span>}
              <span className="break-words">{d.description}</span>
            </span>
          )),
        tag: admissionTypeText(r.type, r.typeOther),
        status: { label: IPD_STATUS_LABEL[r.status as IpdStatus] ?? r.status, color: IPD_STATUS_COLOR[r.status] ?? "bg-slate-100 text-slate-600" },
        note: [r.ward && `Ward ${r.ward}`, r.floor && `Floor ${r.floor}`].filter(Boolean).join(" · "),
      }))}
    />
  );
}

export function OtQueue({ rows, canIpd, canViewPatient }: { rows: OtRow[]; canIpd: boolean; canViewPatient: boolean }) {
  const { inOt, aborted, due } = otToday(rows);
  const back = encodeURIComponent("/opd?tab=ot");
  const day = (iso: string | null) => (iso ? format(new Date(iso), "d MMM") : "-");
  const base = (r: OtRow) => ({
    id: r.id, hospital: r.hospital, patient: r.patient,
    chips: r.surgery ? <SurgeryChip eye={r.laterality} surgery={r.surgery} anaesthesia={r.anaesthesia} /> : null,
  });
  // Still in the ward: opens the patient file in IPD, as in the OT module
  const waiting = (r: OtRow): QueueRow => ({
    ...base(r),
    href: canIpd ? `/ipd/${r.id}?returnTo=${back}` : canViewPatient ? `/patients/${r.patient.udid}?source=ot&returnTo=${back}` : null,
    when: day(r.surgeryDate),
    whenLabel: "Surgery",
    status: fileReady(r) ? { label: "In ward, ready", color: "bg-emerald-50 text-emerald-700" } : { label: "In ward, pre-op", color: "bg-slate-100 text-slate-600" },
    dotted: !fileReady(r),
    note: r.ward ? `Ward ${r.ward}` : undefined,
  });
  return (
    <Queue
      title="Today's OT" countLabel="in today's OT" allHref="/ot" allLabel="View all OT"
      emptyIcon={<Scissors size={28} className="text-[var(--color-ink-300)]" />}
      emptyTitle="No patients in OT today" emptyText="Patients in OT, and those with surgery today, will appear here."
      rows={[
        ...[...inOt, ...aborted].map((r): QueueRow => ({
          ...base(r),
          href: `/ot/${r.id}`,
          when: r.shiftedToOtAt ? time(r.shiftedToOtAt) : "-",
          whenLabel: "Shifted to OT",
          status: r.stage && {
            label: r.stage === "DONE" && r.ipdStatus === "DISCHARGED" ? "Discharged" : OT_STAGE_LABEL[r.stage],
            color: OT_STAGE_PILL[r.stage],
          },
          note: r.abortedAt ? `Aborted ${time(r.abortedAt)}` : r.endedAt ? `Ended ${time(r.endedAt)}` : r.begunAt ? `Begun ${time(r.begunAt)}` : undefined,
        })),
        ...due.map(waiting),
      ]}
    />
  );
}
