"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { MotionConfig, Reorder, useDragControls } from "framer-motion";
import { useRouter } from "next/navigation";
import { format, isSameDay, isSameMonth, startOfMonth } from "date-fns";
import {
  Scissors, Search, Filter, X, User, CalendarDays, Clock, GripVertical, AlertTriangle, CheckCircle2, OctagonX, CalendarClock,
} from "lucide-react";
import { TealSelect } from "@/components/ui/TealSelect";
import { CalendarPatientRow, PatientCalendar, type MarkStyle } from "@/components/ui/PatientCalendar";
import { fileHref } from "@/lib/file-href";
import { OT_STAGE_LABEL, OT_STAGE_PILL, OT_STOPS, type OtStage } from "@/lib/ot";
import { setOtOrder } from "./actions";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { NurseNames } from "@/components/ui/NurseNames";
import { drName } from "@/lib/doctor-name";
import { istTodayStr } from "@/lib/ist";

export interface OtRow {
  id: string;
  hospital: { id: string; name: string; logoUrl: string | null };
  patient: { id: string; name: string; udid: string; uhid: string | null; age: number; sex: string; photoUrl: string | null };
  doctor: string;
  surgery: string | null;
  laterality: string | null;
  implant: string | null;
  anaesthesia: string | null;
  surgeryDate: string | null;
  admittedOn: string;
  ward: string | null;
  fileNo: string | null;
  ipdStatus: string;
  upcoming: boolean;
  stage: OtStage | null;
  sequence: number;
  shiftedToOtAt: string | null;
  begunAt: string | null;
  endedAt: string | null;
  abortedAt: string | null;
  abortStep: string | null;
  abortReason: string | null;
  shiftedToWardAt: string | null;
  eventful: boolean;
  /** How far the timeline under the OT patient banner has come. */
  stop: { n: number; label: string; at: string | null };
  /** Forms frozen in IPD (Upcoming) or verified in OT, out of all the forms. */
  done: number;
  total: number;
  /** Who is nursing the patient; empty once discharged. */
  nurses: string[];
}

type Card = "TODAY" | "SCHEDULED" | "ABORTED" | "COMPLETED";
const SEX_SHORT: Record<string, string> = { MALE: "M", FEMALE: "F", OTHER: "O" };
const day = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE") : null);
const time = (iso: string | null) => (iso ? format(new Date(iso), "h:mm a") : null);
/** The day of the operation: begun, else shifted to OT. */
const otDate = (r: OtRow) => r.begunAt ?? r.shiftedToOtAt;

/** Custom order first (1, 2, 3…), then the rest by time. */
export function ordered(list: OtRow[], by: (r: OtRow) => string | null): OtRow[] {
  return [...list].sort((a, b) => {
    const sa = a.sequence || Number.MAX_SAFE_INTEGER, sb = b.sequence || Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return (by(a) ?? "9").localeCompare(by(b) ?? "9");
  });
}

/** Still in the ward with every form of the file frozen: ready to be shifted to OT. */
export const fileReady = (r: OtRow) => r.upcoming && r.total > 0 && r.done === r.total;

/**
 * Where each patient of the OT list is, the same in the OT module and the Today's Queue module's OT tab. Today: in OT now, and the
 * pre-op patients in the ward whose surgery is today. Aborted: still in OT after an abort. Scheduled: in the ward with
 * surgery on a later day, a date that has passed, or no date.
 */
export function otToday(rows: OtRow[], all: OtRow[] = rows): { inOt: OtRow[]; aborted: OtRow[]; due: OtRow[]; later: OtRow[]; passed: OtRow[]; undated: OtRow[] } {
  const here = new Set(all.filter((r) => r.ipdStatus === "IN_OT").map((r) => r.patient.id));
  // Never someone who is in OT now
  const waiting = ordered(rows.filter((r) => r.upcoming && !here.has(r.patient.id)), (r) => r.surgeryDate);
  const today = istTodayStr();
  const on = (r: OtRow) => (r.surgeryDate ? istTodayStr(new Date(r.surgeryDate)) : "");
  const byDate = [...waiting].sort((a, b) => on(a).localeCompare(on(b)));
  const inside = ordered(rows.filter((r) => r.ipdStatus === "IN_OT"), (r) => r.shiftedToOtAt);
  return {
    inOt: inside.filter((r) => r.stage !== "ABORTED"), aborted: inside.filter((r) => r.stage === "ABORTED"),
    due: waiting.filter((r) => on(r) === today),
    later: byDate.filter((r) => on(r) > today), passed: byDate.filter((r) => on(r) && on(r) < today), undated: byDate.filter((r) => !on(r)),
  };
}

/**
 * Today's Queue, OT tab: only the operations of today. In the ward by the surgery date; in OT by the day the operation
 * began, and until it begins by the surgery date or the day of the shift to OT.
 */
export function otOfToday(rows: OtRow[]): { inOt: OtRow[]; aborted: OtRow[]; due: OtRow[] } {
  const today = istTodayStr();
  const is = (iso: string | null) => !!iso && istTodayStr(new Date(iso)) === today;
  const ofToday = (r: OtRow) => (r.begunAt ? is(r.begunAt) : is(r.surgeryDate) || is(r.shiftedToOtAt));
  const { inOt, aborted, due } = otToday(rows);
  return { inOt: inOt.filter(ofToday), aborted: aborted.filter(ofToday), due };
}

function Avatar({ r }: { r: OtRow }) {
  return (
    <div className="w-9 h-9 rounded-full bg-[var(--color-primary-100)] flex items-center justify-center shrink-0 overflow-hidden">
      {r.patient.photoUrl
        ? <img src={fileHref(r.patient.photoUrl)!} alt={r.patient.name} draggable={false} className="w-full h-full object-cover" />
        : <User size={15} className="text-[var(--color-primary-700)]" />}
    </div>
  );
}

function SurgeryLine({ r }: { r: OtRow }) {
  if (!r.surgery) return <span className="italic text-caption text-[var(--color-ink-300)]">Surgery not recorded</span>;
  return (
    <span className="block min-w-0 break-words">
      <SurgeryChip eye={r.laterality} surgery={r.surgery} anaesthesia={r.anaesthesia} />
      {r.implant && <span className="mt-1 block pl-2.5 text-caption text-[var(--color-ink-500)]">{r.implant}</span>}
    </span>
  );
}

function Bar({ label, n, total, hint, fill, className }: { label: React.ReactNode; n: number; total: number; hint: string; fill: string; className: string }) {
  return (
    <div className={className} title={hint}>
      <div className="flex items-center justify-between gap-2 text-micro font-semibold text-[var(--color-ink-500)] mb-1">
        <span className="truncate">{label}</span><span className="shrink-0 tabular-nums">{n}/{total}</span>
      </div>
      <div className="h-1.5 rounded-full bg-[var(--color-ink-200)]/50 overflow-hidden">
        <div className={`h-full rounded-full transition-[width] duration-500 ${fill}`} style={{ width: `${total ? Math.round((n / total) * 100) : 0}%` }} />
      </div>
    </div>
  );
}

/** In OT: the timeline under the OT patient banner, at its latest step. In the ward it has not started, so the forms of the file. */
function Progress({ r, className }: { r: OtRow; className: string }) {
  if (r.upcoming) {
    return <Bar className={className} label="Forms" n={r.done} total={r.total} hint={`${r.done} of ${r.total} forms frozen in IPD`}
      fill={r.done === r.total ? "bg-emerald-500" : "bg-[var(--color-primary-500)]"} />;
  }
  const { n, label, at } = r.stop;
  return <Bar className={className} label={n > 1 ? `${label} ${time(at)}` : label} n={n} total={OT_STOPS}
    hint={`${label}${at ? ` ${time(at)}` : ""} · ${r.done} of ${r.total} forms verified`}
    fill={r.abortedAt ? "bg-red-500" : n === OT_STOPS ? "bg-emerald-500" : "bg-[var(--color-primary-500)]"} />;
}

/*
 * Every card of a list has the same columns, so they line up: the place in the order, the patient, the surgery,
 * the progress, the status and the grip. On a narrow screen the surgery goes under them.
 */
const COLS = "grid items-center gap-x-3 gap-y-2 p-3 sm:p-4 grid-cols-[minmax(0,1fr)_auto] @3xl:grid-cols-[14rem_minmax(0,1fr)_10rem] @4xl:grid-cols-[14rem_minmax(0,1fr)_10rem_10rem]";
const COLS_ORDER = "grid items-center gap-x-3 gap-y-2 p-3 sm:p-4 grid-cols-[2rem_minmax(0,1fr)_auto_auto] @3xl:grid-cols-[2rem_14rem_minmax(0,1fr)_10rem_1.75rem] @4xl:grid-cols-[2rem_14rem_minmax(0,1fr)_10rem_10rem_1.75rem]";
const SURGERY_COL = "order-last col-span-full hidden min-w-0 sm:block @3xl:order-none @3xl:col-span-1";
const WIDE_COL = "hidden @4xl:block";

function Who({ r, children }: { r: OtRow; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <Avatar r={r} />
      <div className="min-w-0 flex-1">
        <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-900)] truncate">{r.patient.name}</p>
        <p className="text-caption text-[var(--color-ink-400)] mt-0.5 truncate">{r.patient.uhid ?? r.patient.udid} · {r.patient.age}y/{SEX_SHORT[r.patient.sex] ?? r.patient.sex}</p>
        {children}
      </div>
    </div>
  );
}

/** The time, the status and the nurses, one under the other. */
function StatusCol({ when, pill, nurses }: { when?: React.ReactNode; pill: React.ReactNode; nurses?: string[] }) {
  return (
    <div className="flex w-min min-w-24 flex-col items-center gap-1 text-center @3xl:w-auto">
      {when && <span className="whitespace-nowrap text-caption text-[var(--color-ink-500)]">{when}</span>}
      {pill}
      {nurses && <NurseNames names={nurses} />}
    </div>
  );
}

function StagePill({ r }: { r: OtRow }) {
  if (!r.stage) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-micro sm:text-caption font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${OT_STAGE_PILL[r.stage]}`}>
      {r.stage === "DONE" && r.ipdStatus === "DISCHARGED" ? "Discharged" : OT_STAGE_LABEL[r.stage]}
      {r.eventful && r.stage !== "ABORTED" && <AlertTriangle size={11} />}
    </span>
  );
}

/** A list whose cards are dragged into order: the card lifts, the others slide out of its way, and the order is saved when it is dropped. */
function DragList({ list, canArrange, onOrder, onDrop, card }: {
  list: OtRow[]; canArrange: boolean; onOrder: (ids: string[]) => void; onDrop: (ids: string[]) => void;
  card: (r: OtRow, i: number, grip: React.ReactNode) => React.ReactNode;
}) {
  const ids = list.map((r) => r.id);
  // The order while a card is held; saved once, on drop
  const held = useRef<string[] | null>(null);
  if (!canArrange || list.length < 2) return <div className="@container space-y-2">{list.map((r, i) => <div key={r.id}>{card(r, i, null)}</div>)}</div>;
  const step = (i: number, by: number) => {
    if (i + by < 0 || i + by >= ids.length) return;
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onOrder(next);
    onDrop(next);
  };
  return (
    <MotionConfig reducedMotion="user">
      <Reorder.Group as="div" axis="y" values={ids} onReorder={(next: string[]) => { held.current = next; onOrder(next); }} className="@container space-y-2">
        {list.map((r, i) => (
          <DragRow key={r.id} id={r.id} name={r.patient.name} onStep={(by) => step(i, by)} onDropped={() => { if (held.current) onDrop(held.current); held.current = null; }}>
            {(grip) => card(r, i, grip)}
          </DragRow>
        ))}
      </Reorder.Group>
    </MotionConfig>
  );
}

/** With a mouse the whole card is dragged; on a touch screen the grip is, so the page still scrolls. The arrow keys move it from the grip. */
function DragRow({ id, name, onStep, onDropped, children }: {
  id: string; name: string; onStep: (by: number) => void; onDropped: () => void; children: (grip: React.ReactNode) => React.ReactNode;
}) {
  const controls = useDragControls();
  const [dragging, setDragging] = useState(false);
  const moved = useRef(false);
  const grip = (
    <button type="button" aria-label={`Move ${name}: drag, or use the up and down arrow keys`} title="Drag to change the order"
      onPointerDown={(e) => { e.stopPropagation(); moved.current = false; controls.start(e); }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); onStep(e.key === "ArrowUp" ? -1 : 1); }
      }}
      className={`shrink-0 touch-none rounded-md p-1.5 transition-colors hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-primary-700)] ${dragging ? "cursor-grabbing text-[var(--color-primary-700)]" : "cursor-grab text-[var(--color-ink-300)]"}`}>
      <GripVertical size={16} />
    </button>
  );
  return (
    <Reorder.Item as="div" value={id} dragListener={false} dragControls={controls}
      onPointerDown={(e) => { moved.current = false; if (e.pointerType === "mouse" && e.button === 0) controls.start(e); }}
      onDragStart={() => { moved.current = true; setDragging(true); }}
      onDragEnd={() => { setDragging(false); onDropped(); }}
      // Letting go of a dragged card does not open it
      onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); moved.current = false; } }}
      whileDrag={{ scale: 1.02, boxShadow: "0 14px 32px rgba(20, 36, 43, 0.18)" }}
      transition={{ type: "spring", stiffness: 520, damping: 42 }}
      style={{ borderRadius: 12, boxShadow: "0 0 0 rgba(20, 36, 43, 0)" }}
      className={`relative select-none ${dragging ? "cursor-grabbing bg-[var(--color-surface)] [&_*]:!cursor-grabbing" : ""}`}>
      {children(grip)}
    </Reorder.Item>
  );
}

function Position({ n }: { n: number }) {
  return (
    <span className="w-8 h-8 shrink-0 rounded-lg bg-[var(--color-primary-600)] text-white text-sm font-bold flex items-center justify-center tabular-nums">{n}</span>
  );
}

/** In OT now. Without a place in the order (Aborted) it says where and why the operation was aborted. */
function TodayCard({ r, i, onOpen, grip }: { r: OtRow; i?: number; onOpen: () => void; grip?: React.ReactNode }) {
  return (
    <div onClick={onOpen} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
      className={`${i == null ? COLS : COLS_ORDER} rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] cursor-pointer transition-colors hover:border-[var(--color-primary-300)] hover:shadow-sm`}>
      {i != null && <Position n={i + 1} />}
      <Who r={r}><Progress r={r} className="mt-1.5 @4xl:hidden" /></Who>
      <div className={SURGERY_COL}>
        <SurgeryLine r={r} />
        {r.abortedAt && <p className="mt-1 pl-2.5 text-caption text-red-700">At step: <b>{r.abortStep || "-"}</b> · {r.abortReason || "-"}</p>}
      </div>
      <Progress r={r} className={WIDE_COL} />
      <StatusCol when={`In OT ${time(r.shiftedToOtAt) ?? "-"}`} pill={<StagePill r={r} />} nurses={r.nurses} />
      {i != null && <div>{grip}</div>}
    </div>
  );
}

/** Still in the ward, so it opens the patient file in IPD: a normal card once the file is ready for surgery, dotted until then. */
function UpcomingCard({ r, i, onOpen, grip }: { r: OtRow; i?: number; onOpen?: () => void; grip?: React.ReactNode }) {
  const ready = fileReady(r);
  const stay = [`DOA ${day(r.admittedOn)}`, r.ward && `Ward ${r.ward}`, r.fileNo && `File ${r.fileNo}`].filter(Boolean).join(" · ");
  return (
    <div {...(onOpen ? { onClick: onOpen, role: "button", tabIndex: 0, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") onOpen(); } } : {})}
      className={`${i == null ? COLS : COLS_ORDER} rounded-xl border ${ready ? "border-[var(--color-border)] bg-[var(--color-surface)]" : "border-dashed border-[var(--color-ink-300)] bg-[var(--color-surface-sunken)]/40"} ${onOpen ? "cursor-pointer transition-colors hover:border-[var(--color-primary-300)] hover:shadow-sm" : ""}`}>
      {i == null ? null : ready ? <Position n={i + 1} /> : <span className="w-8 h-8 shrink-0 rounded-lg border-2 border-dashed border-[var(--color-ink-300)] text-[var(--color-ink-500)] text-sm font-bold flex items-center justify-center tabular-nums">{i + 1}</span>}
      <Who r={r}>
        <p className="text-caption text-[var(--color-ink-500)] mt-0.5">{stay}</p>
        <Progress r={r} className="mt-1.5 @4xl:hidden" />
      </Who>
      <div className={SURGERY_COL}><SurgeryLine r={r} /></div>
      <Progress r={r} className={WIDE_COL} />
      <StatusCol when={<>DOS <b className="text-[var(--color-ink-700)]">{day(r.surgeryDate) ?? "-"}</b></>} nurses={r.nurses}
        pill={<span title={ready ? "Every form is frozen: ready to shift to OT" : "The patient file is not prepared yet"} className={`text-micro sm:text-caption font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${ready ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-dashed border-[var(--color-ink-300)] text-[var(--color-ink-500)]"}`}>{ready ? "In ward · ready" : "In ward · pre-op"}</span>} />
      {i != null && <div>{grip}</div>}
    </div>
  );
}

interface OtOrder { move: (ids: string[]) => void; save: (ids: string[]) => void }

/** The rows with the order being dragged, so the list moves at once while it is saved. */
export function useOtOrder(rows: OtRow[]): { rows: OtRow[]; order: OtOrder } {
  const router = useRouter();
  const [orderOverride, setOrderOverride] = useState<Record<string, number>>({});
  const [, start] = useTransition();
  const moved = useMemo(() => rows.map((r) => (orderOverride[r.id] != null ? { ...r, sequence: orderOverride[r.id] } : r)), [rows, orderOverride]);
  return {
    rows: moved,
    order: {
      move: (ids) => setOrderOverride((o) => ({ ...o, ...Object.fromEntries(ids.map((id, i) => [id, i + 1])) })),
      save: (ids) => start(async () => { await setOtOrder(ids); router.refresh(); }),
    },
  };
}

const CAPTION = "text-caption sm:text-xs text-[var(--color-ink-400)] mb-3";

/** Today's OT list, the same in the OT module and Today's Queue: in OT now, then in the ward with surgery today. */
export function OtTodayList({ inOt, due, canArrange, order, onOpen, onOpenWaiting, empty }: {
  inOt: OtRow[]; due: OtRow[]; canArrange: boolean; order: OtOrder;
  onOpen: (r: OtRow) => void; onOpenWaiting?: (r: OtRow) => void; empty: React.ReactNode;
}) {
  return (
    <>
      <p className={`${CAPTION} mt-2`}>
        In OT now, in the order set{canArrange ? " (drag a card to change who goes first)" : ""} · showing {inOt.length}
      </p>
      {inOt.length > 0
        ? <DragList list={inOt} canArrange={canArrange} onOrder={order.move} onDrop={order.save} card={(r, i, grip) => <TodayCard r={r} i={i} onOpen={() => onOpen(r)} grip={grip} />} />
        : due.length === 0 && empty}
      {due.length > 0 && (
        <>
          <p className={`${CAPTION} mt-6`}>
            In the ward, surgery today. Dotted: the patient file is not prepared yet{canArrange ? " · drag a card to arrange the order" : ""} · showing {due.length}
          </p>
          <DragList list={due} canArrange={canArrange} onOrder={order.move} onDrop={order.save} card={(r, i, grip) => <UpcomingCard r={r} i={i} onOpen={onOpenWaiting && (() => onOpenWaiting(r))} grip={grip} />} />
        </>
      )}
    </>
  );
}

/** Aborted and still in OT. */
export function OtAbortedList({ list, onOpen, empty }: { list: OtRow[]; onOpen: (r: OtRow) => void; empty?: React.ReactNode }) {
  return (
    <>
      <p className={`${CAPTION} mt-2`}>
        Operation aborted, still in OT. Open one to shift it to the ward or operate again · showing {list.length}
      </p>
      {list.length === 0 ? empty : <div className="@container space-y-2">{list.map((r) => <TodayCard key={r.id} r={r} onOpen={() => onOpen(r)} />)}</div>}
    </>
  );
}

function StatCard({ label, count, icon, accent, iconBg, onClick, active }: {
  label: string; count: number; icon: React.ReactNode; accent: string; iconBg: string; onClick: () => void; active: boolean;
}) {
  return (
    <button onClick={onClick}
      className={`flex flex-col items-center gap-1.5 px-2 py-3 rounded-xl bg-[var(--color-surface)] transition-all text-center w-full
        sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:py-4 sm:text-left border
        ${active ? "border-[var(--color-primary-400)] shadow-md ring-1 ring-[var(--color-primary-300)]" : "border-[var(--color-border)] hover:border-[var(--color-primary-300)] hover:shadow-sm hover:-translate-y-0.5"}`}>
      <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}>{icon}</div>
      <div>
        <p className={`text-lg sm:text-2xl font-bold leading-none tabular-nums ${count > 0 ? accent : "text-[var(--color-ink-300)]"}`}>{count}</p>
        <p className="text-micro sm:text-xs text-[var(--color-ink-500)] mt-0.5 leading-tight">{label}</p>
      </div>
    </button>
  );
}

const MARKS: Record<string, MarkStyle> = {
  scheduled: { label: "Scheduled", cell: "bg-sky-100 text-sky-700 hover:bg-sky-200", count: "text-sky-500", dot: "bg-sky-300" },
  ot: { label: "Operation", cell: "bg-violet-100 text-violet-700 hover:bg-violet-200", count: "text-violet-500", dot: "bg-violet-300" },
};

export function OtClient({ rows, canArrange, canProfile, canIpd }: { rows: OtRow[]; canArrange: boolean; canProfile: boolean; canIpd: boolean }) {
  const router = useRouter();
  const [card, setCard] = useState<Card>("TODAY");
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [calDay, setCalDay] = useState<Date | null>(null);
  const { rows: withOrder, order } = useOtOrder(rows);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withOrder.filter((r) => {
      if (stageFilter !== "ALL") {
        if (stageFilter === "UPCOMING" ? !r.upcoming : r.stage !== stageFilter) return false;
      }
      const d = r.upcoming ? r.surgeryDate : otDate(r);
      const key = d ? format(new Date(d), "yyyy-MM-dd") : "";
      if (dateFrom && (!key || key < dateFrom)) return false;
      if (dateTo && (!key || key > dateTo)) return false;
      if (q) {
        const hay = [r.patient.name, r.patient.udid, r.patient.uhid ?? "", r.surgery ?? "", r.implant ?? "", r.ward ?? "", r.fileNo ?? "", r.doctor].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [withOrder, search, stageFilter, dateFrom, dateTo]);

  // Today: patients in OT now, then the ones in the ward with surgery today. Once shifted to the ward they are in IPD, and their operation is under Completed (or the calendar)
  const { inOt: todayList, aborted: abortedList, due: dueList, later: laterList, passed: passedList, undated: undatedList } = useMemo(() => otToday(filtered, rows), [filtered, rows]);
  const reached = useMemo(() => filtered.filter((r) => !r.upcoming), [filtered]);
  const overallList = useMemo(() => {
    const list = reached.filter((r) => {
      const d = otDate(r); if (!d) return false;
      return calDay ? isSameDay(new Date(d), calDay) : isSameMonth(new Date(d), month);
    });
    return [...list].sort((a, b) => (otDate(b) ?? "").localeCompare(otDate(a) ?? ""));
  }, [reached, calDay, month]);
  // On a chosen day the calendar also lists who is scheduled for it (for the month they are in the lists above it)
  const waiting = useMemo(() => [...dueList, ...laterList, ...passedList], [dueList, laterList, passedList]);
  const waitingOnDay = calDay ? waiting.filter((r) => isSameDay(new Date(r.surgeryDate!), calDay)) : [];
  // Completed: operations finished (not aborted), newest first; they open on their counselling
  const completedList = useMemo(() => [...reached.filter((r) => r.stage === "DONE")]
    .sort((a, b) => (b.endedAt ?? otDate(b) ?? "").localeCompare(a.endedAt ?? otDate(a) ?? "")), [reached]);

  const open = (r: OtRow) => router.push(`/ot/${r.id}`);
  // Completed: its counselling, OT notes and discharge notes on one page
  const openCompleted = (r: OtRow) => router.push(`/ot/${r.id}?tab=counselling`);
  // Upcoming: the patient file in IPD, or the patient profile for someone without IPD
  const openUpcoming = (r: OtRow) => router.push(canIpd ? `/ipd/${r.id}?returnTo=${encodeURIComponent("/ot")}` : `/patients/${r.patient.udid}?source=ot&returnTo=${encodeURIComponent("/ot")}`);
  const filtersActive = !!(search || stageFilter !== "ALL" || dateFrom || dateTo);
  const dateInputCls = "px-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent";
  const inOtNow = rows.filter((r) => r.ipdStatus === "IN_OT").length;

  const empty = (title: string, sub: string) => (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] flex flex-col items-center gap-3 py-16 text-center">
      <Scissors size={36} className="text-[var(--color-ink-200)]" />
      <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-500)]">{filtersActive ? "No results match your filters" : title}</p>
      <p className="text-caption sm:text-xs text-[var(--color-ink-400)]">{sub}</p>
    </div>
  );

  return (
    <div className="fade-in pb-24">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--color-primary-100)] flex items-center justify-center shrink-0">
            <Scissors size={20} className="text-[var(--color-primary-700)]" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[var(--color-ink-900)]">OT Schedule</h1>
            <p className="text-caption sm:text-xs text-[var(--color-ink-400)] mt-0.5">{inOtNow} in OT · {format(new Date(), "d MMMM yyyy, EEEE")}</p>
          </div>
        </div>
        <button onClick={() => setShowFilters((v) => !v)}
          className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-label sm:text-sm font-medium transition-colors shrink-0 ${showFilters ? "border-[var(--color-primary-400)] bg-[var(--color-primary-50)] text-[var(--color-primary-700)]" : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink-600)] hover:bg-[var(--color-surface-sunken)]"}`}>
          <Filter size={14} /> Filters
          {filtersActive && <span className="w-2 h-2 rounded-full bg-[var(--color-primary-500)] absolute -top-0.5 -right-0.5" />}
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <StatCard label="Today · OT list" count={todayList.length + dueList.length} icon={<Clock size={17} className="text-violet-600" />} accent="text-violet-700" iconBg="bg-violet-50" onClick={() => setCard("TODAY")} active={card === "TODAY"} />
        <StatCard label="Scheduled" count={laterList.length + passedList.length + undatedList.length} icon={<CalendarClock size={17} className="text-[var(--color-primary-600)]" />} accent="text-[var(--color-primary-700)]" iconBg="bg-[var(--color-primary-50)]" onClick={() => setCard("SCHEDULED")} active={card === "SCHEDULED"} />
        <StatCard label="Aborted" count={abortedList.length} icon={<OctagonX size={17} className="text-red-600" />} accent="text-red-700" iconBg="bg-red-50" onClick={() => setCard("ABORTED")} active={card === "ABORTED"} />
        <StatCard label="Completed OT" count={completedList.length} icon={<CheckCircle2 size={17} className="text-emerald-600" />} accent="text-emerald-700" iconBg="bg-emerald-50" onClick={() => setCard("COMPLETED")} active={card === "COMPLETED"} />
      </div>

      {showFilters && (
        <div className="flex flex-wrap gap-2 items-center mb-2 p-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]">
          <div className="relative flex-1 min-w-40">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-400)] pointer-events-none" />
            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by patient, ID, surgery, implant, ward, file no…"
              className="w-full pl-9 pr-4 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent" />
          </div>
          <TealSelect value={stageFilter} onChange={setStageFilter}
            options={[{ value: "ALL", label: "All Stages" }, { value: "UPCOMING", label: "Upcoming (in ward)" }, ...Object.entries(OT_STAGE_LABEL).map(([value, label]) => ({ value, label }))]} />
          <div className="flex items-center gap-1.5">
            <CalendarDays size={14} className="text-[var(--color-ink-400)]" />
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={dateInputCls} aria-label="From" />
            <span className="text-caption text-[var(--color-ink-400)]">to</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={dateInputCls} aria-label="To" />
          </div>
          {filtersActive && (
            <button onClick={() => { setSearch(""); setStageFilter("ALL"); setDateFrom(""); setDateTo(""); }}
              className="inline-flex items-center gap-1 text-caption sm:text-xs font-medium px-2.5 py-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink-500)] hover:bg-white transition-colors">
              <X size={12} /> Reset
            </button>
          )}
        </div>
      )}

      {card === "TODAY" && (
        <>
          <OtTodayList inOt={todayList} due={dueList} canArrange={canArrange} order={order} onOpen={open} onOpenWaiting={canIpd || canProfile ? openUpcoming : undefined}
            empty={empty("No patients in OT today", "Files arrive here when IPD clicks Shift to OT.")} />
        </>
      )}

      {card === "ABORTED" && (
        <>
          <OtAbortedList list={abortedList} onOpen={open} empty={empty("No aborted patients in OT", "A patient stays here after an abort until shifted to the ward.")} />
        </>
      )}

      {card === "SCHEDULED" && (
        <>
        {([
          ["Surgery date has passed, not operated yet: set a new date", passedList],
          ["In the ward, surgery on a later day", laterList],
          ["In the ward, no surgery date set", undatedList],
        ] as [string, OtRow[]][]).map(([title, list]) => list.length > 0 && (
          <div key={title} className="mb-6">
            <p className={`text-caption sm:text-xs mb-3 mt-2 ${list === passedList ? "font-semibold text-amber-700" : "text-[var(--color-ink-400)]"}`}>{title} · showing {list.length}</p>
            <div className="@container space-y-2">{list.map((r) => <UpcomingCard key={r.id} r={r} onOpen={canIpd || canProfile ? () => openUpcoming(r) : undefined} />)}</div>
          </div>
        ))}
        <PatientCalendar
          month={month} onMonth={(d) => { setMonth(d); setCalDay(null); }} selected={calDay} onSelect={setCalDay}
          marks={[...waiting.map((r) => ({ date: r.surgeryDate!, kind: "scheduled" })), ...reached.flatMap((r) => { const d = otDate(r); return d ? [{ date: d, kind: "ot" }] : []; })]}
          styles={MARKS} title="Operations"
          empty={filtersActive ? "No results match your filters" : "No operations on these dates"}
          patients={[...waitingOnDay, ...overallList].map((r) => ({
            id: r.id,
            row: <CalendarPatientRow patient={r.patient} middle={<SurgeryLine r={r} />} date={day(r.upcoming ? r.surgeryDate : otDate(r))}
              onOpen={() => (r.upcoming ? openUpcoming(r) : open(r))}
              right={r.upcoming ? <span className="text-micro sm:text-caption font-bold px-2 py-0.5 rounded-full border border-sky-200 bg-sky-50 text-sky-700 whitespace-nowrap">Scheduled</span> : <StagePill r={r} />} />,
          }))}
        />
        </>
      )}

      {card === "COMPLETED" && (
        <>
          <p className="text-caption sm:text-xs text-[var(--color-ink-400)] mb-3 mt-2">
            Completed operations, newest first. Open one for its counselling, OT notes and discharge notes · showing {completedList.length}
          </p>
          {completedList.length === 0
            ? empty("No completed operations", "Patients show here once their operation is completed.")
            : (
              <div className="@container space-y-2">
                {completedList.map((r) => (
                  <div key={r.id} onClick={() => openCompleted(r)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") openCompleted(r); }}
                    className={`${COLS} rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] cursor-pointer hover:border-[var(--color-primary-300)] hover:shadow-sm transition-colors`}>
                    <Who r={r} />
                    <div className={SURGERY_COL}><SurgeryLine r={r} /></div>
                    <div className={`${WIDE_COL} text-caption text-[var(--color-ink-500)] [&>span]:block`}>
                      <span className="font-semibold text-[var(--color-ink-700)]">{day(otDate(r))}</span>
                      {r.begunAt && r.endedAt ? <span>{time(r.begunAt)} to {time(r.endedAt)}</span> : r.endedAt ? <span>Ended {time(r.endedAt)}</span> : null}
                      <span>{drName(r.doctor)}</span>
                    </div>
                    <StatusCol pill={<StagePill r={r} />} nurses={r.ipdStatus !== "DISCHARGED" ? r.nurses : undefined} />
                  </div>
                ))}
              </div>
            )}
        </>
      )}
    </div>
  );
}
