"use client";

// A month calendar for a list of patients (IPD, OT, Appointments): it floats over the page and can be
// dragged around; the list shows the patients of the chosen day or month.

import { useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig, motion, useDragControls } from "framer-motion";
import { addMonths, eachDayOfInterval, endOfMonth, format, getDay, isSameDay, startOfMonth } from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, GripHorizontal, User, Users, X } from "lucide-react";
import { fileHref } from "@/lib/file-href";

/** How a kind of day is coloured: the day's circle, its count, and the legend dot. */
export interface MarkStyle { label: string; cell: string; count: string; dot: string }
export interface DayMark { date: string; kind: string }

const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const keyOf = (d: string | Date) => format(new Date(d), "yyyy-MM-dd");

export function MonthCalendar({ month, onMonth, selected, onSelect, marks, styles, bare }: {
  month: Date; onMonth: (d: Date) => void; selected: Date | null; onSelect: (d: Date | null) => void;
  marks: DayMark[]; styles: Record<string, MarkStyle>;
  /** Inside a card that already has the border. */
  bare?: boolean;
}) {
  // day -> how many of each kind, in the legend's order
  const byDay = new Map<string, Record<string, number>>();
  for (const m of marks) {
    const k = keyOf(m.date);
    const day = byDay.get(k) ?? {};
    day[m.kind] = (day[m.kind] ?? 0) + 1;
    byDay.set(k, day);
  }
  const days = eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) });
  const navBtn = "size-6 flex items-center justify-center rounded-full hover:bg-[var(--color-surface-sunken)] text-[var(--color-ink-500)] transition-colors";
  return (
    <div className={`p-3 select-none ${bare ? "pt-1" : "bg-white rounded-xl border border-[var(--color-border)]"}`}>
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={() => onMonth(addMonths(month, -1))} className={navBtn} aria-label="Previous month"><ChevronLeft size={13} /></button>
        <span className="text-xs font-bold text-[var(--color-ink-800)]">{format(month, "MMM yyyy")}</span>
        <button type="button" onClick={() => onMonth(addMonths(month, 1))} className={navBtn} aria-label="Next month"><ChevronRight size={13} /></button>
      </div>
      <div className="grid grid-cols-7 mb-1.5">
        {DOW.map((d) => <span key={d} className="text-center text-[10px] font-bold text-[var(--color-ink-300)] tracking-wide">{d}</span>)}
      </div>
      <div className="grid grid-cols-7 gap-y-1">
        {Array.from({ length: getDay(days[0]) }).map((_, i) => <div key={`b-${i}`} />)}
        {days.map((day) => {
          const counts = byDay.get(keyOf(day)) ?? {};
          const kinds = Object.keys(styles).filter((k) => counts[k]);
          const isSel = !!selected && isSameDay(selected, day);
          const tone = isSel ? "bg-[var(--color-primary-700)] text-white shadow-sm" : kinds.length ? styles[kinds[0]].cell : "text-[var(--color-ink-400)] hover:bg-[var(--color-surface-sunken)]";
          const text = kinds.map((k) => `${counts[k]} ${styles[k].label}`).join(" · ");
          return (
            <button key={keyOf(day)} type="button" onClick={() => onSelect(isSel ? null : day)} aria-pressed={isSel}
              aria-label={`${format(day, "d MMMM yyyy")}${text ? `, ${text}` : ""}`} title={text || undefined}
              className={`mx-auto flex flex-col items-center justify-center rounded-full cursor-pointer transition-all duration-150 ${kinds.length ? "w-7 h-8" : "size-7"} ${tone} ${isSameDay(day, new Date()) && !isSel ? "ring-2 ring-[var(--color-primary-400)] ring-offset-1" : ""}`}>
              <span className="text-[11px] font-semibold leading-none">{format(day, "d")}</span>
              {kinds.length > 0 && (
                <span className="mt-0.5 flex gap-[3px] text-[8px] font-bold leading-none tabular-nums">
                  {kinds.map((k) => <span key={k} className={isSel ? "text-white/80" : styles[k].count}>{counts[k]}</span>)}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {Object.keys(styles).length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3 pt-2.5 border-t border-[var(--color-border)]">
          {Object.entries(styles).map(([k, s]) => (
            <span key={k} className="flex items-center gap-1.5 text-[10px] text-[var(--color-ink-500)]"><span className={`size-2 rounded-full inline-block ${s.dot}`} />{s.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

const noStore = () => () => {};

/**
 * The calendar as a small round button in the bottom right corner of the screen. It opens into a panel that can be
 * dragged anywhere by clicking and holding it; the cross shrinks it back into the button.
 */
function FloatingCalendar({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const controls = useDragControls();
  const moved = useRef(false);
  const [dragging, setDragging] = useState(false);
  // Drawn over the page itself, so only in the browser
  const inBrowser = useSyncExternalStore(noStore, () => true, () => false);
  if (!inBrowser) return null;
  return createPortal(
    <MotionConfig reducedMotion="user">
      <div ref={area} className="pointer-events-none fixed inset-x-3 top-3 bottom-20 z-40 lg:inset-x-6 lg:bottom-6 print:hidden">
        <AnimatePresence initial={false}>
          {open ? (
            <motion.div key="calendar" role="dialog" aria-label="Calendar"
              drag dragListener={false} dragControls={controls} dragConstraints={area} dragElastic={0} dragMomentum={false}
              onPointerDown={(e) => { moved.current = false; if (e.button === 0) controls.start(e); }}
              onDragStart={() => { moved.current = true; setDragging(true); }}
              onDragEnd={() => setDragging(false)}
              // Letting go after a drag does not pick the day under the pointer
              onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); moved.current = false; } }}
              onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
              initial={{ opacity: 0, scale: 0.2 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.2, x: 0, y: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 36 }}
              style={{ transformOrigin: "bottom right" }}
              className={`pointer-events-auto absolute bottom-0 right-0 w-72 max-w-full max-h-full touch-none select-none overflow-y-auto rounded-2xl border border-[var(--color-border)] bg-white shadow-xl ${dragging ? "cursor-grabbing [&_*]:!cursor-grabbing" : "cursor-grab"}`}>
              <div className="flex items-center justify-between pl-3 pr-2 pt-2 text-[var(--color-ink-400)]">
                <span className="inline-flex items-center gap-1 text-caption" title="Click and hold to move"><GripHorizontal size={16} /> Drag to move</span>
                <button type="button" autoFocus onClick={() => setOpen(false)} aria-label="Close the calendar" title="Close"
                  className="flex size-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-ink-700)]"><X size={15} /></button>
              </div>
              {children}
            </motion.div>
          ) : (
            <motion.button key="button" type="button" onClick={() => setOpen(true)} aria-label="Open the calendar" title="Open the calendar"
              initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={{ duration: 0.15 }}
              className="pointer-events-auto absolute bottom-0 right-0 flex size-12 items-center justify-center rounded-full bg-[var(--color-primary-600)] text-white shadow-lg transition-colors hover:bg-[var(--color-primary-700)]">
              <CalendarDays size={20} />
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>,
    document.body,
  );
}

export interface CalendarPatient { id: string; row: React.ReactNode }

/** The patients of the chosen day (or month), with the calendar floating over the page. */
export function PatientCalendar({ month, onMonth, selected, onSelect, marks, styles, title, patients, tabs, empty }: {
  month: Date; onMonth: (d: Date) => void; selected: Date | null; onSelect: (d: Date | null) => void;
  marks: DayMark[]; styles: Record<string, MarkStyle>;
  /** What the list shows, e.g. "Operations" (the day or month is added). */
  title: string;
  patients: CalendarPatient[];
  /** Tabs over the list (IPD). */
  tabs?: React.ReactNode;
  empty: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-white p-3 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <p className="text-sm font-bold text-[var(--color-ink-900)]">{selected ? format(selected, "dd MMM yyyy, EEEE") : format(month, "MMMM yyyy")}</p>
        <span className="rounded-full bg-[var(--color-primary-50)] px-2.5 py-0.5 text-xs font-bold text-[var(--color-primary-700)]">{patients.length} patient{patients.length === 1 ? "" : "s"}</span>
        {selected && <button type="button" onClick={() => onSelect(null)} className="text-xs font-medium text-[var(--color-primary-600)] hover:underline">Show the whole month</button>}
        <p className="w-full text-caption sm:text-xs text-[var(--color-ink-400)]">{title} {selected ? `on ${format(selected, "d MMM yyyy, EEE")}` : `in ${format(month, "MMMM yyyy")}`}</p>
      </div>
      {tabs}
      {patients.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Users size={32} className="text-[var(--color-ink-200)]" />
          <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-500)]">{empty}</p>
          <p className="text-caption sm:text-xs text-[var(--color-ink-400)]">Pick another day or month in the calendar.</p>
        </div>
      ) : (
        <div className="@container space-y-2">{patients.map((p) => <div key={p.id}>{p.row}</div>)}</div>
      )}
      <FloatingCalendar>
        <MonthCalendar bare month={month} onMonth={onMonth} selected={selected} onSelect={onSelect} marks={marks} styles={styles} />
      </FloatingCalendar>
    </div>
  );
}

/** A patient's row in the IPD and OT calendars; every row has the same columns, so they line up. */
export function CalendarPatientRow({ patient, date, middle, right, onOpen }: {
  patient: { name: string; udid: string; uhid: string | null; age: number; sex: string; photoUrl: string | null };
  date?: React.ReactNode; middle: React.ReactNode; right?: React.ReactNode; onOpen: () => void;
}) {
  return (
    <div role="button" tabIndex={0} onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 transition-colors hover:border-[var(--color-primary-300)] hover:shadow-sm @3xl:grid-cols-[14rem_minmax(0,1fr)_10rem_10rem]">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-9 h-9 rounded-full bg-[var(--color-primary-100)] flex items-center justify-center shrink-0 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {patient.photoUrl ? <img src={fileHref(patient.photoUrl)!} alt="" className="w-full h-full object-cover" /> : <User size={15} className="text-[var(--color-primary-700)]" />}
        </div>
        <div className="min-w-0">
          <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-900)] truncate">{patient.name}</p>
          <p className="text-caption text-[var(--color-ink-400)] mt-0.5 truncate">{patient.uhid ?? patient.udid} · {patient.age}y/{patient.sex.charAt(0)}</p>
        </div>
      </div>
      <div className="order-3 col-span-full min-w-0 @3xl:order-none @3xl:col-span-1">{middle}</div>
      <div className="order-4 col-span-full text-caption text-[var(--color-ink-500)] @3xl:order-none @3xl:col-span-1">{date}</div>
      <div className="flex justify-center">{right}</div>
    </div>
  );
}
