"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  format, startOfMonth, endOfMonth, eachDayOfInterval,
  getDay, isSameDay, addMonths, subMonths,
} from "date-fns";
import { ChevronLeft, ChevronRight, Building2, Clock, CheckCheck, LogIn, LogOut, Scissors, FolderOpen } from "lucide-react";
import { EmrViewerButton, VisitDownloadButton } from "../EmrViewerModal";
import { VisitSummaryTabs } from "../VisitSummaryTabs";
import { IpdSummaryCard } from "../IpdSummaryCard";
import type { IpdNoteSummary, IpdProfileSummary } from "@/lib/ipd-profile-summary";
import type { StayDay } from "@/lib/ipd-stay-days";
import type { StayEvent } from "@/lib/ipd-stay-events";
import { NO_SHOW_KIND_LABEL, type NoShowKind } from "@/lib/noShowKinds";
import { waitingMinutes } from "@/lib/visit-durations";

/* ── types ──────────────────────────────────────────────────────────────────── */
export interface VisitTimestamps {
  bookedAt:                string | null;
  scheduledAt:             string | null;
  arrivedAt:               string | null;
  seenAt:                  string | null;
  consultationCompletedAt: string | null;
  investigationOrderedAt:  string | null;
  reportUploadedAt:        string | null;
  refractionStartedAt:     string | null;
  refractionCompletedAt:   string | null;
  refractionPassedOverAt:  string | null;
  partialDispenseAt:       string | null;
  /** When the patient left Partial Dispense. */
  partialDispenseEndedAt:  string | null;
  /** How they left it: "QUEUE" (back to the OPD queue) or "FINALIZED" (finalized directly). */
  partialDispenseEndedBy:  string | null;
  finalizedAt:             string | null;
  dispensedAt:             string | null;
}

export interface VisitRow {
  id:          string;
  visitNumber: number;
  date:        string;
  status:      string;
  visitType:   string | null;
  isWalkIn:    boolean;
  hospital:    { name: string } | null;
  doctor:      { name: string } | null;
  generalExam: { chiefComplaint: string | null } | null;
  diagnoses:   { description: string; laterality: string | null }[];
  refractionByName?: string | null;
  timestamps:  VisitTimestamps;
}

/** One No Show Registry record, numbered oldest first (same as the profile drawer). */
export interface NoShowDay {
  number:  number;
  date:    string;
  kind:    NoShowKind;
  /** Saved but unfinalized visit — selectable like a completed visit. */
  visitId: string | null;
}

/** An IPD stay (IST days, both included): one visit from the admission to the discharge, or to today while admitted. */
export interface IpdStay {
  admissionId: string;
  visitId:    string;
  from:       string;
  to:         string;
  discharged: boolean;
  /** The day the operation was performed (none while waiting, or when it was aborted). */
  opDay:      string | null;
  /** Where the patient was on each day. */
  days:       StayDay[];
  /** False without IPD access: the days then keep the OPD visit's summary. */
  canView:    boolean;
  /** The stay's milestones with their times, oldest first. */
  events:     StayEvent[];
  /** Every doctor's note, last written or edited first. */
  notes:      IpdNoteSummary[];
  discharge:  Extract<IpdProfileSummary, { kind: "discharge" }> | null;
}

/** The day a stay opens on: the discharge; while admitted, the day of the latest doctor's note, or the OPD visit when there is no note yet. */
const openingDay = (s: IpdStay, visitDay: string) => {
  if (s.discharged) return s.to;
  const noted = s.notes[0]?.day;
  if (noted && s.from <= noted && noted <= s.to) return noted;
  return visitDay <= s.to ? visitDay : s.to;
};

const keyDay = (key: string, f: string) => format(new Date(`${key}T00:00:00`), f);

/** An incomplete visit row, labelled by its No Show number. */
export type IncompleteVisitRow = VisitRow & { noShowNumber: number };

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata",
  });
}

/* ── Mini calendar ──────────────────────────────────────────────────────────── */
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function MiniCalendar({
  visits, noShows, futureApptDates, ipdStays, selectedId, selectedDay, selectedDate, onSelect,
}: {
  visits: VisitRow[];
  noShows: NoShowDay[];
  futureApptDates: string[];
  ipdStays: IpdStay[];
  selectedId: string | null;
  /** The day picked in a visit with an IPD stay. */
  selectedDay: string | null;
  selectedDate: string | null;
  onSelect: (visitId: string, day: string) => void;
}) {
  const anchorDate = selectedDate ?? noShows[noShows.length - 1]?.date ?? new Date().toISOString();
  const [calMonth, setCalMonth] = useState(() => startOfMonth(new Date(anchorDate)));

  useEffect(() => {
    setCalMonth(startOfMonth(new Date(anchorDate)));
  }, [anchorDate]);

  const visitDateMap = useMemo(() => {
    const m = new Map<string, number>();
    visits.forEach((v, idx) => m.set(format(new Date(v.date), "yyyy-MM-dd"), idx));
    return m;
  }, [visits]);

  // date → no-show records that day (oldest first)
  const noShowMap = useMemo(() => {
    const m = new Map<string, NoShowDay[]>();
    noShows.forEach((n) => {
      const key = format(new Date(n.date), "yyyy-MM-dd");
      m.set(key, [...(m.get(key) ?? []), n]);
    });
    return m;
  }, [noShows]);

  const futureSet = useMemo(() => {
    const s = new Set<string>();
    futureApptDates.forEach((d) => s.add(format(new Date(d), "yyyy-MM-dd")));
    return s;
  }, [futureApptDates]);

  const days = eachDayOfInterval({ start: startOfMonth(calMonth), end: endOfMonth(calMonth) });
  const leadingBlanks = getDay(days[0]);
  const today = new Date();

  return (
    <div className="bg-white rounded-xl border border-[var(--color-border)] p-3 select-none">
      {/* month nav */}
      <div className="flex items-center justify-between mb-3">
        <button
          onClick={() => setCalMonth((m) => subMonths(m, 1))}
          className="size-6 flex items-center justify-center rounded-full hover:bg-[var(--color-surface-sunken)] text-[var(--color-ink-500)] transition-colors"
        >
          <ChevronLeft size={13} />
        </button>
        <span className="text-xs font-bold text-[var(--color-ink-800)]">
          {format(calMonth, "MMM yyyy")}
        </span>
        <button
          onClick={() => setCalMonth((m) => addMonths(m, 1))}
          className="size-6 flex items-center justify-center rounded-full hover:bg-[var(--color-surface-sunken)] text-[var(--color-ink-500)] transition-colors"
        >
          <ChevronRight size={13} />
        </button>
      </div>

      {/* dow header */}
      <div className="grid grid-cols-7 mb-1.5">
        {DOW.map((d) => (
          <span key={d} className="text-center text-[10px] font-bold text-[var(--color-ink-300)] tracking-wide">
            {d}
          </span>
        ))}
      </div>

      {/* days */}
      <div className="grid grid-cols-7 gap-y-1">
        {Array.from({ length: leadingBlanks }).map((_, i) => <div key={`b-${i}`} />)}
        {days.map((day) => {
          const key      = format(day, "yyyy-MM-dd");
          const dayNoShows = noShowMap.get(key) ?? [];
          // The latest stay covering this day (ipdStays is oldest first)
          const stay     = ipdStays.filter((s) => s.from <= key && key <= s.to).pop() ?? null;
          const ownIdx   = visitDateMap.get(key);
          // A separate visit or a No Show during the stay keeps its own colour, so it can still be opened
          const ownDay   = ownIdx !== undefined ? visits[ownIdx].id !== stay?.visitId : dayNoShows.length > 0;
          const isStay   = !!stay && !ownDay;
          const visitIdx = isStay ? visits.findIndex((v) => v.id === stay.visitId) : ownIdx;
          const hasVisit = visitIdx !== undefined && visitIdx >= 0;
          const isNoShow = dayNoShows.length > 0;
          const latestNoShow = dayNoShows[dayNoShows.length - 1];
          // An incomplete visit has saved EMR data — selectable to view its summary
          const openVisitId = dayNoShows.find((n) => n.visitId)?.visitId ?? null;
          const isFuture = futureSet.has(key);
          const isSel    = hasVisit && visits[visitIdx!].id === selectedId && (!selectedDay || selectedDay === key);
          const isNoShowSel = !hasVisit && !!openVisitId && openVisitId === selectedId;
          const isToday  = isSameDay(day, today);

          // The stay is one ribbon: only the admission, operation and discharge days stand out on it
          const place    = isStay ? stay.days.find((d) => d.key === key)?.place ?? "" : "";
          const admitted = isStay && key === stay.from;
          const operated = isStay && key === stay.opDay;
          const left     = isStay && stay.discharged && key === stay.to;
          const keyDate  = admitted || operated || left;
          const stayOpen = !!stay && stay.visitId === selectedId;

          let cls = "mx-auto flex flex-col items-center justify-center rounded-full transition-all duration-150 ";
          if (hasVisit || isNoShow) {
            cls += "w-7 h-8 ";
          } else {
            cls += "size-7 ";
          }
          if (isStay) {
            cls += "relative cursor-pointer outline-blue-500 outline-offset-2 ";
            cls += operated ? "bg-gradient-to-b from-fuchsia-500 to-fuchsia-600 text-white shadow-sm "
              : keyDate ? "bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-sm "
              : isSel ? "bg-white text-blue-800 shadow-md " : "text-blue-800 hover:bg-white/80 ";
            if (isSel) cls += keyDate ? "ring-2 ring-blue-900 ring-offset-2 ring-offset-white" : "ring-2 ring-blue-500";
          }
          else if (isSel)    cls += "relative bg-[var(--color-primary-700)] text-white shadow-sm";
          else if (isNoShowSel) cls += "relative bg-red-500 text-white shadow-sm";
          else if (hasVisit) cls += "relative bg-[var(--color-primary-100)] text-[var(--color-primary-700)] hover:bg-[var(--color-primary-200)] cursor-pointer";
          else if (isFuture) cls += "bg-indigo-100 text-indigo-600 cursor-default";
          else if (isNoShow) cls += `relative bg-red-100 text-red-500 ${openVisitId ? "hover:bg-red-200 cursor-pointer" : "cursor-default"}`;
          else               cls += "text-[var(--color-ink-300)] cursor-default";
          if (isToday && !isSel && !isNoShowSel) cls += isStay ? " ring-1 ring-inset ring-blue-400" : " ring-2 ring-[var(--color-primary-400)] ring-offset-1";

          return (
            <div
              key={key}
              className="relative"
            >
            {/* The ribbon hugs the first and last day; while still admitted it fades out after today */}
            {stay && (
              <span
                aria-hidden
                className={`absolute inset-y-0 transition-colors ${
                  key === stay.to && !stay.discharged
                    ? `bg-gradient-to-r to-transparent ${stayOpen ? "from-blue-200" : "from-blue-100"}`
                    : stayOpen ? "bg-blue-200" : "bg-blue-100"
                } ${
                  key === stay.from ? "left-[calc(50%-14px)] rounded-l-full" : getDay(day) === 0 ? "left-0 rounded-l-lg" : "left-0"
                } ${
                  key === stay.to && stay.discharged ? "right-[calc(50%-14px)] rounded-r-full" : getDay(day) === 6 ? "right-0 rounded-r-lg" : "right-0"
                }`}
              />
            )}
            <button
              disabled={!hasVisit && !openVisitId}
              onClick={() => {
                if (hasVisit) onSelect(visits[visitIdx!].id, key);
                else if (openVisitId) onSelect(openVisitId, key);
              }}
              className={cls}
              title={
                isStay && hasVisit ? `Visit #${visits[visitIdx!].visitNumber} · IPD · ${place}${operated ? " (operation performed)" : ""} · ${format(day, "dd MMM yyyy")}` :
                hasVisit ? `Visit #${visits[visitIdx!].visitNumber} · ${format(day, "dd MMM yyyy")}` :
                isNoShow ? dayNoShows.map((n) => `No Show #${n.number} · ${NO_SHOW_KIND_LABEL[n.kind]}`).join("\n") + (openVisitId ? "\nClick to view the summary" : "") :
                isFuture ? "Upcoming Appointment" : undefined
              }
            >
              <span className="text-[11px] font-semibold leading-none">{format(day, "d")}</span>
              {keyDate && (
                <span className="mt-0.5 flex items-center gap-px">
                  {admitted && <LogIn size={8} strokeWidth={2.75} />}
                  {operated && <Scissors size={8} strokeWidth={2.75} />}
                  {left && <LogOut size={8} strokeWidth={2.75} />}
                </span>
              )}
              {hasVisit && !isStay && (
                <span className={`text-[8px] font-bold leading-none mt-0.5 ${isSel ? "text-white/80" : "text-[var(--color-primary-500)]"}`}>
                  #{visits[visitIdx!].visitNumber}
                </span>
              )}
              {!hasVisit && isNoShow && (
                <span className={`text-[8px] font-bold leading-none mt-0.5 ${isNoShowSel ? "text-white/80" : "text-red-400"}`}>
                  #{latestNoShow.number}
                </span>
              )}
            </button>
            </div>
          );
        })}
      </div>

      {/* legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3 pt-2.5 border-t border-[var(--color-border)]">
        <LegendDot color="bg-[var(--color-primary-400)]" label="Visit" />
        {ipdStays.length > 0 && (
          <>
            <LegendDot color="bg-blue-200 w-4" label="IPD stay" />
            <LegendIcon color="bg-blue-600" icon={<LogIn size={8} strokeWidth={2.75} />} label="Admitted" />
            <LegendIcon color="bg-fuchsia-600" icon={<Scissors size={8} strokeWidth={2.75} />} label="Operation" />
            <LegendIcon color="bg-blue-600" icon={<LogOut size={8} strokeWidth={2.75} />} label="Discharged" />
          </>
        )}
        <LegendDot color="bg-red-300"    label="No Show" />
        {futureApptDates.length > 0 && <LegendDot color="bg-indigo-300" label="Upcoming" />}
      </div>
    </div>
  );
}

function LegendIcon({ color, icon, label }: { color: string; icon: React.ReactNode; label: string }) {
  return (
    <span className="flex items-center gap-1 text-[10px] text-[var(--color-ink-500)]">
      <span className={`flex size-3.5 items-center justify-center rounded-full text-white ${color}`}>{icon}</span>
      {label}
    </span>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[10px] text-[var(--color-ink-500)]">
      <span className={`h-2 min-w-2 rounded-full inline-block ${color}`} />
      {label}
    </span>
  );
}

/* ── Timestamp timeline ─────────────────────────────────────────────────────── */
type TsGroup = "booking" | "clinical" | "dispense";
type TsStep  = { key: keyof VisitTimestamps; label: string; group: TsGroup };

const TS_STEPS: TsStep[] = [
  { key: "bookedAt",                label: "Booked",            group: "booking"  },
  { key: "scheduledAt",             label: "Appt. Time",        group: "booking"  },
  { key: "arrivedAt",               label: "Arrival Time",      group: "clinical" },
  { key: "seenAt",                  label: "Consult. Start",    group: "clinical" },
  { key: "refractionStartedAt",     label: "Refraction Start",  group: "clinical" },
  { key: "refractionCompletedAt",   label: "Refraction Done",   group: "clinical" },
  { key: "investigationOrderedAt",  label: "Inv. Ordered",      group: "clinical" },
  { key: "reportUploadedAt",        label: "Report Upload",     group: "clinical" },
  { key: "partialDispenseAt",       label: "Partial Dispense",  group: "dispense" },
  { key: "partialDispenseEndedAt",  label: "Back to Queue",     group: "dispense" },
  { key: "consultationCompletedAt", label: "Consult. End",      group: "clinical" },
];

function fmtDuration(fromIso: string | null, toIso: string | null): string | null {
  if (!fromIso || !toIso) return null;
  return fmtMins((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60000);
}

function fmtMins(raw: number | null): string | null {
  if (raw === null) return null;
  const mins = Math.round(raw);
  if (mins <= 0) return null;
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

const DURATION_METRICS: { label: string; from: keyof VisitTimestamps; to: keyof VisitTimestamps }[] = [
  { label: "Consultation",    from: "seenAt",              to: "consultationCompletedAt"  },
  { label: "Refraction",      from: "refractionStartedAt", to: "refractionCompletedAt"   },
  // Partial dispense: how long the consultation ran before it, and how long until the visit was finalized after it.
  { label: "Before Partial Dispense", from: "seenAt",            to: "partialDispenseAt" },
  { label: "In Partial Dispense",     from: "partialDispenseAt", to: "partialDispenseEndedAt" },
  { label: "After Partial Dispense",  from: "partialDispenseAt", to: "finalizedAt"       },
  { label: "Total Visit",     from: "arrivedAt",           to: "finalizedAt"             },
];

function TimestampSection({ ts: raw, isWalkIn }: { ts: VisitTimestamps; isWalkIn: boolean }) {
  // "Passed over" happens at the same moment as "Refraction done", so only one tile is shown;
  // when done was not recorded, the pass-over time stands in for it.
  const ts: VisitTimestamps = { ...raw, refractionCompletedAt: raw.refractionCompletedAt ?? raw.refractionPassedOverAt };
  const active = TS_STEPS
    .filter((s) => ts[s.key])
    .filter((s) => isWalkIn ? s.group !== "booking" : true)
    .map((s) => ({
      ...s,
      label: isWalkIn && s.key === "arrivedAt" ? "Walk-in Time"
        // Finalized & signed straight from Partial Dispense, without going back to the queue
        : s.key === "partialDispenseEndedAt" && raw.partialDispenseEndedBy === "FINALIZED" ? "Finalized (Partial)"
        : s.label,
    }))
    .sort((a, b) => new Date(ts[a.key]!).getTime() - new Date(ts[b.key]!).getTime());
  if (active.length === 0) return null;

  const durations = [
    {
      label: "Waiting Time",
      value: fmtMins(waitingMinutes({
        arrivedAt: ts.arrivedAt, consultationStartedAt: ts.seenAt,
        refractionStartedAt: ts.refractionStartedAt, refractionCompletedAt: ts.refractionCompletedAt,
        refractionPassedOverAt: ts.refractionPassedOverAt,
      })),
    },
    ...DURATION_METRICS.map((d) => ({ label: d.label, value: fmtDuration(ts[d.from], ts[d.to]) })),
  ].filter((d) => d.value);

  return (
    <div className="bg-white rounded-xl border border-[var(--color-border)] p-3">
      {/* heading */}
      <div className="flex items-center gap-1.5 mb-3">
        <Clock size={12} className="text-[var(--color-ink-400)]" />
        <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-ink-500)]">
          Time Stamps
        </span>
      </div>

      {/* clean grid of chips */}
      <div className="grid grid-cols-2 gap-2">
        {active.map(({ key, label }) => (
          <div key={key} className="rounded-lg bg-[var(--color-surface-sunken)] px-2.5 py-2">
            <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--color-ink-400)] leading-tight mb-0.5">{label}</p>
            <p className="text-[12px] font-bold tabular-nums text-[var(--color-ink-800)] leading-none">{fmtTime(ts[key]!)}</p>
          </div>
        ))}
      </div>

      {/* durations */}
      {durations.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-[var(--color-border)] grid grid-cols-2 gap-2">
          {durations.map(({ label, value }) => (
            <div key={label} className="rounded-lg bg-[var(--color-primary-50)] px-2.5 py-2">
              <p className="text-[9px] font-bold uppercase tracking-wider text-[var(--color-primary-400)] leading-tight mb-0.5">{label}</p>
              <p className="text-[12px] font-bold tabular-nums text-[var(--color-primary-700)] leading-none">{value}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── IPD stay: the picked day's milestones ───────────────────────────────────── */
const EVENT_DOT: Record<StayEvent["kind"], string> = {
  move: "bg-blue-600", ot: "bg-fuchsia-600", note: "bg-[var(--color-primary-500)]", order: "bg-amber-500", report: "bg-emerald-600",
};

function DayTimestamps({ events }: { events: StayEvent[] }) {
  return (
    <div className="bg-white rounded-xl border border-[var(--color-border)] p-3">
      <div className="flex items-center gap-1.5 mb-3">
        <Clock size={12} className="text-[var(--color-ink-400)]" />
        <span className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-ink-500)]">
          Time Stamps
        </span>
      </div>
      {events.length === 0 ? (
        <p className="text-xs text-[var(--color-ink-500)]">Nothing was recorded on this day.</p>
      ) : (
        <ol className="space-y-2.5">
          {events.map((e, i) => (
            <li key={i} className="flex gap-2.5">
              <span className="w-14 shrink-0 text-right text-[11px] font-bold tabular-nums leading-4 text-[var(--color-ink-800)]">{fmtTime(e.at)}</span>
              <span className={`mt-1 size-2 shrink-0 rounded-full ${EVENT_DOT[e.kind]}`} />
              <span className="min-w-0">
                <span className="block text-xs font-semibold leading-4 text-[var(--color-ink-900)]">{e.label}</span>
                {e.detail && <span className="block break-words text-[11px] leading-4 text-[var(--color-ink-500)]">{e.detail}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/* ── IPD stay: where the patient was on the picked day ───────────────────────── */
function StayPlace({ stay, day }: { stay: IpdStay; day: string }) {
  const idx = stay.days.findIndex((d) => d.key === day);
  if (idx < 0) return null;
  return (
    <p className="mb-4 pb-4 border-b border-[var(--color-border)] text-caption text-[var(--color-ink-700)]">
      <span className="font-semibold text-[var(--color-ink-900)]">{keyDay(day, "dd MMM yyyy, EEEE")}, day {idx + 1}: </span>
      {stay.days[idx].detail}
    </p>
  );
}

/* ── Main component ─────────────────────────────────────────────────────────── */
export function VisitsListClient({
  visits, udid, initialVisitId, returnTo, incompleteVisits = [], noShows = [], futureApptDates = [], ipdStays = [],
}: {
  visits: VisitRow[];
  udid: string;
  initialVisitId?: string;
  /** Where this page's own Back goes, kept while the patient file is open. */
  returnTo: string;
  incompleteVisits?: IncompleteVisitRow[];
  noShows?: NoShowDay[];
  futureApptDates?: string[];
  ipdStays?: IpdStay[];
}) {
  // Read from the address, which Open File updates, so Back returns to the visit and day that were open
  const query = useSearchParams();
  const queryDay = query.get("day");
  const findRow = (id: string | null | undefined) =>
    (id && (visits.find((r) => r.id === id) ?? incompleteVisits.find((r) => r.id === id))) || null;
  // Default: the requested visit, else the latest completed visit, else the latest incomplete one
  const [selectedId, setSelectedId] = useState<string | null>(
    () => findRow(query.get("visitId") ?? initialVisitId)?.id ?? visits[0]?.id ?? incompleteVisits[incompleteVisits.length - 1]?.id ?? null
  );
  // The day picked in an IPD stay; until one is picked the stay follows its latest update
  const [pickedDay, setPickedDay] = useState<string | null>(queryDay && /^\d{4}-\d{2}-\d{2}$/.test(queryDay) ? queryDay : null);
  const pick = (id: string, day: string) => { setSelectedId(id); setPickedDay(day); };
  const v = findRow(selectedId);

  if (!v) {
    return (
      <div className="flex flex-col items-center gap-4">
        <p className="text-center pt-10 text-sm sm:text-base text-[var(--color-ink-400)]">No visits recorded yet.</p>
        {noShows.length > 0 && (
          <div className="w-full max-w-xs">
            <MiniCalendar
              visits={visits}
              noShows={noShows}
              futureApptDates={futureApptDates}
              ipdStays={ipdStays}
              selectedId={null}
              selectedDay={null}
              selectedDate={null}
              onSelect={pick}
            />
          </div>
        )}
      </div>
    );
  }

  const incomplete = incompleteVisits.find((r) => r.id === v.id) ?? null;
  const completedIdx = visits.findIndex((r) => r.id === v.id);
  const isClosed = v.status === "CLOSED";
  const stay = ipdStays.find((s) => s.visitId === v.id) ?? null;
  const stayDay = (key: string) => keyDay(key, "dd MMM yyyy");
  const visitDay = format(new Date(v.date), "yyyy-MM-dd");
  const activeDay = stay ? (pickedDay && (pickedDay === visitDay || (stay.from <= pickedDay && pickedDay <= stay.to)) ? pickedDay : openingDay(stay, visitDay)) : null;
  const inStay = !!stay && !!activeDay && stay.from <= activeDay;
  const onVisitDay = !inStay || activeDay === visitDay;
  const dayPlace = inStay ? stay.days.find((d) => d.key === activeDay)?.place : undefined;
  const dayNotes = inStay ? stay.notes.filter((n) => n.day === activeDay).sort((a, b) => b.writtenAt.localeCompare(a.writtenAt)) : [];
  const dayDischarge = inStay && stay.discharged && activeDay === stay.to ? stay.discharge : null;
  // On an IPD day the patient file takes the place of the EMR; the OPD visit's own day has both
  const hereHref = `/patients/${udid}/visits?visitId=${v.id}&day=${activeDay ?? ""}&returnTo=${encodeURIComponent(returnTo)}`;
  const fileHref = inStay && stay.canView ? `/ipd/${stay.admissionId}?returnTo=${encodeURIComponent(hereHref)}` : null;
  const opdSummary = (
    <VisitSummaryTabs
      key={v.id}
      visitId={v.id}
      complaint={v.generalExam?.chiefComplaint ?? null}
      diagnoses={v.diagnoses}
      bare
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-[var(--color-border)] bg-white overflow-hidden shadow-sm">
        <div className="flex flex-col lg:flex-row">

          {/* ── Left grey panel ─────────────────────────────────────── */}
          <div className="lg:w-72 xl:w-80 shrink-0 flex flex-col border-b lg:border-b-0 lg:border-r border-[var(--color-border)] bg-[var(--color-surface-sunken)]">

            {/* Visit header */}
            <div className="px-4 py-3.5 border-b border-[var(--color-border)]">
              <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
                {incomplete ? (
                  <>
                    <span className="text-xs font-bold text-red-700 bg-red-50 px-2.5 py-0.5 rounded-full">
                      No Show #{incomplete.noShowNumber}
                    </span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                      Incomplete
                    </span>
                  </>
                ) : (
                <span className="text-xs font-bold text-[var(--color-primary-700)] bg-[var(--color-primary-50)] px-2.5 py-0.5 rounded-full">
                  Visit #{v.visitNumber}
                </span>
                )}
                {/* The OPD status and type belong to the OPD visit's own day, IPD and the place to the days of the stay */}
                {incomplete || !onVisitDay ? null : isClosed ? (
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                    Completed
                  </span>
                ) : (
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
                    In Progress
                  </span>
                )}
                {onVisitDay && v.visitType && (
                  <span className="text-xs text-[var(--color-ink-500)]">{v.visitType}</span>
                )}
                {inStay && (
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                    IPD
                  </span>
                )}
                {inStay && dayPlace && (
                  <span className="text-xs text-[var(--color-ink-500)]">{dayPlace}</span>
                )}
              </div>
              <p className="text-sm font-bold text-[var(--color-ink-900)] mb-1">
                {format(new Date(activeDay ? `${activeDay}T00:00:00` : v.date), "dd MMM yyyy, EEEE")}
              </p>
              {stay && (
                <p className="text-xs font-semibold text-blue-700 mb-1">
                  {!stay.discharged ? `Admitted ${stayDay(stay.from)}, still in IPD`
                    : stay.from === stay.to ? `IPD stay: ${stayDay(stay.from)}`
                    : `IPD stay: ${stayDay(stay.from)} to ${stayDay(stay.to)}`}
                </p>
              )}
              {v.hospital && (
                <div className="flex items-center gap-1.5 text-xs text-[var(--color-ink-500)]">
                  <Building2 size={11} className="text-[var(--color-ink-300)] shrink-0" />
                  <span className="truncate">{v.hospital.name}</span>
                </div>
              )}
              {v.refractionByName && (
                <div className="flex items-center gap-1.5 mt-1 text-xs text-[var(--color-ink-500)]">
                  <CheckCheck size={11} className="text-emerald-600 shrink-0" />
                  <span className="truncate">Refraction by {v.refractionByName}</span>
                </div>
              )}
            </div>

            {/* Calendar + Timestamps */}
            <div className="flex-1">
              <div className="p-3">
                <MiniCalendar
                  visits={visits}
                  noShows={noShows}
                  futureApptDates={futureApptDates}
                  ipdStays={ipdStays}
                  selectedId={v.id}
                  selectedDay={activeDay}
                  selectedDate={activeDay ? `${activeDay}T00:00:00` : v.date}
                  onSelect={pick}
                />
              </div>
              <div className="px-3 pb-3 space-y-3">
                {inStay && stay?.canView && <DayTimestamps events={stay.events.filter((e) => e.day === activeDay)} />}
                {/* The OPD visit's own times belong to its day */}
                {(!inStay || !stay?.canView || activeDay === visitDay) && <TimestampSection ts={v.timestamps} isWalkIn={v.isWalkIn} />}
              </div>
            </div>

            {/* Actions */}
            <div className="px-4 py-3 border-t border-[var(--color-border)] flex flex-wrap items-center gap-2">
              {fileHref && (
                <Link
                  href={fileHref}
                  onClick={() => window.history.replaceState(null, "", hereHref)}
                  className="shrink-0 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-100 text-blue-700 hover:bg-blue-600 hover:text-white transition-colors"
                >
                  <FolderOpen size={12} />
                  Open File
                </Link>
              )}
              {v.generalExam ? (
                <>
                  {(!fileHref || activeDay === visitDay) && <EmrViewerButton visitId={v.id} visitNumber={v.visitNumber} udid={udid} visitDate={v.date} />}
                  <VisitDownloadButton visitId={v.id} udid={udid} />
                </>
              ) : fileHref ? null : (
                <span className="inline-flex items-center text-xs font-semibold px-3 py-1.5 rounded-lg bg-white border border-[var(--color-border)] text-[var(--color-ink-400)] cursor-not-allowed">
                  No EMR
                </span>
              )}
            </div>
          </div>

          {/* ── Right panel: visit summary ───────────────────────────── */}
          <div className="flex-1 min-w-0 p-5">
            {stay && activeDay && <StayPlace stay={stay} day={activeDay} />}
            {!inStay || !stay?.canView ? opdSummary
              : dayDischarge ? <IpdSummaryCard key={`${v.id}-discharge`} summary={dayDischarge} bare />
              : dayNotes.length > 0 ? (
                <div className="space-y-6">
                  {dayNotes.map((n) => <IpdSummaryCard key={n.id} summary={n} bare dayNote />)}
                </div>
              )
              // Admitted straight from the OPD visit of the same day: that visit is the day's record
              : activeDay === visitDay ? opdSummary
              : <p className="text-sm text-[var(--color-ink-500)]">{stay.discharged && activeDay === stay.to ? "No discharge summary was saved for this stay." : "No doctor's note was written on this day."}</p>}
          </div>

        </div>
      </div>

      <p className="text-center text-xs text-[var(--color-ink-400)]">
        {incomplete
          ? `Showing incomplete visit · No Show #${incomplete.noShowNumber}`
          : `Showing visit ${visits.length - completedIdx} of ${visits.length}`}
      </p>
    </div>
  );
}
