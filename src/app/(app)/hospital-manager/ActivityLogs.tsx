"use client";

// The Manager's two logs, read the same way: choose a day on the left, read the day on the right.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { addDays, format, isSameMonth, parseISO, startOfMonth } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { MonthCalendar, type DayMark, type MarkStyle } from "@/components/ui/PatientCalendar";
import type { ActivityRow, ActivityUser, UsersLog } from "@/lib/activity-log-types";
import { getMyLog, getMyMonth, getUsersLog } from "./actions";
import { AUTOMATIC, DayLog } from "./DayLog";
import { barParts, Initials, roleTint } from "./log-style";

const LOAD_ERROR = "The log could not be loaded. Check the connection and choose the day again.";
const keyOf = (d: Date) => format(d, "yyyy-MM-dd");

const MARKS: Record<string, MarkStyle> = {
  mine: { label: "Number of activities", cell: "bg-[var(--color-primary-100)] text-[var(--color-primary-800)] hover:bg-teal-200", count: "text-[var(--color-primary-700)]", dot: "bg-[var(--color-primary-400)]" },
};

type Loaded<T> = { day: string; data?: T; error?: string };

/** Loads again whenever the day changes; a slow answer for another day is ignored. */
function useDay<T extends object>(day: string, load: (day: string) => Promise<T | { error: string }>) {
  const [result, setResult] = useState<Loaded<T> | null>(null);
  useEffect(() => {
    let live = true;
    load(day).then(
      (r) => { if (live) setResult("error" in r ? { day, error: String(r.error) } : { day, data: r as T }); },
      () => { if (live) setResult({ day, error: LOAD_ERROR }); },
    );
    return () => { live = false; };
  }, [day, load]);
  return result?.day === day ? result : null;
}

/** The chosen day and the month on the calendar, which follows the day. */
function useDayAndMonth(today: string) {
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(() => startOfMonth(parseISO(today)));
  const pick = (d: string) => { setDay(d); if (!isSameMonth(parseISO(d), month)) setMonth(startOfMonth(parseISO(d))); };
  return { day, pick, month, setMonth };
}

function LogShell({ day, today, onDay, month, onMonth, marks, styles, below, children }: {
  day: string; today: string; onDay: (d: string) => void; month: Date; onMonth: (d: Date) => void;
  marks: DayMark[]; styles: Record<string, MarkStyle>; below?: ReactNode; children: ReactNode;
}) {
  const date = parseISO(day);
  const nav = "flex size-9 shrink-0 items-center justify-center rounded-full border border-[var(--color-border)] bg-white text-[var(--color-ink-700)] transition-colors enabled:hover:border-[var(--color-primary-400)] enabled:hover:text-[var(--color-primary-700)] disabled:opacity-35";
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg)] lg:flex-row">
      <aside className="shrink-0 space-y-3 border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)] p-3 lg:w-72 lg:border-b-0 lg:border-r xl:w-80">
        <MonthCalendar month={month} onMonth={onMonth} selected={date} onSelect={(d) => { if (d) onDay(keyOf(d)); }} marks={marks} styles={styles} />
        {below}
      </aside>
      <div className="min-w-0 flex-1 p-4 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button type="button" className={nav} onClick={() => onDay(keyOf(addDays(date, -1)))} aria-label="Previous day"><ChevronLeft size={16} /></button>
          <button type="button" className={nav} disabled={day >= today} onClick={() => onDay(keyOf(addDays(date, 1)))} aria-label="Next day"><ChevronRight size={16} /></button>
          <h2 className="min-w-0 flex-1 pl-1 text-lg font-bold leading-tight text-[var(--color-ink-900)] sm:text-xl">{format(date, "EEEE, d MMMM yyyy")}</h2>
          {day !== today && <button type="button" onClick={() => onDay(today)} className="shrink-0 rounded-full border border-[var(--color-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-primary-700)] transition-colors hover:bg-[var(--color-primary-50)]">Go to today</button>}
        </div>
        {children}
      </div>
    </div>
  );
}

/** Everything the signed-in doctor did, day by day, with the number of activities on each date. */
export function MyCalendarLog({ today }: { today: string }) {
  const { day, pick, month, setMonth } = useDayAndMonth(today);
  const log = useDay<{ rows: ActivityRow[] }>(day, getMyLog);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const monthKey = format(month, "yyyy-MM");
  useEffect(() => {
    let live = true;
    const [y, m] = monthKey.split("-").map(Number);
    getMyMonth(y, m).then((r) => { if (live) setCounts(r); }, () => { /* the day's list still works */ });
    return () => { live = false; };
  }, [monthKey]);
  const marks = useMemo<DayMark[]>(
    () => Object.entries(counts).flatMap(([d, n]) => Array.from({ length: n }, () => ({ date: `${d}T00:00:00`, kind: "mine" }))),
    [counts],
  );
  return (
    <LogShell day={day} today={today} onDay={pick} month={month} onMonth={setMonth} marks={marks} styles={MARKS}>
      <DayLog key={day} rows={log?.data?.rows ?? []} loading={!log} error={log?.error} mine roles={[]} />
    </LogShell>
  );
}

type Who = { role: string; user?: string } | null;

/** Everything the practice's users did on a day. The people, under their roles, are the filter. */
export function UsersLogView({ today }: { today: string }) {
  const { day, pick, month, setMonth } = useDayAndMonth(today);
  const [who, setWho] = useState<Who>(null);
  // The people stay listed while another day loads
  const [people, setPeople] = useState<ActivityUser[]>([]);
  const log = useDay<UsersLog>(day, getUsersLog);
  const loaded = log?.data?.users;
  if (loaded && loaded !== people) setPeople(loaded);

  const all = log?.data?.rows ?? [];
  const roles = [...new Set(people.map((u) => u.role))];
  // The modules each person worked in, one entry per activity
  const worked = new Map<string, string[]>();
  for (const r of all) if (r.role !== AUTOMATIC) worked.set(r.userId, [...(worked.get(r.userId) ?? []), r.module]);
  const most = Math.max(1, ...[...worked.values()].map((x) => x.length));
  const rows = !who ? all : all.filter((r) => (who.user ? r.userId === who.user && r.role !== AUTOMATIC : r.role === who.role));
  const name = who ? (who.user ? people.find((u) => u.id === who.user)?.name : who.role) : undefined;
  const on = "bg-[var(--color-primary-50)] text-[var(--color-primary-800)]";
  const off = "hover:bg-[var(--color-surface-sunken)]";
  return (
    <LogShell day={day} today={today} onDay={pick} month={month} onMonth={setMonth} marks={[]} styles={{}}
      below={people.length > 0 && (
        <div className="rounded-xl border border-[var(--color-border)] bg-white p-2">
          <button type="button" aria-pressed={!who} onClick={() => setWho(null)}
            className={`flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-sm font-bold transition-colors ${!who ? on : `text-[var(--color-ink-900)] ${off}`}`}>
            Everyone<span className="tabular-nums">{all.length}</span>
          </button>
          <div className="max-h-64 overflow-y-auto lg:max-h-[26rem]">
            {roles.map((role) => {
              const roleOn = !!who && !who.user && who.role === role;
              return (
                <div key={role} className="mt-1.5">
                  <button type="button" aria-pressed={roleOn} title={`Show only this role: ${role}`} onClick={() => setWho(roleOn ? null : { role })}
                    className={`w-full rounded-lg px-2 py-1 text-left text-caption font-semibold transition-colors ${roleOn ? on : `text-[var(--color-ink-500)] ${off}`}`}>{role}</button>
                  {people.filter((u) => u.role === role).map((u) => {
                    const n = worked.get(u.id)?.length ?? 0, picked = who?.user === u.id;
                    return (
                      <button key={u.id} type="button" aria-pressed={picked} onClick={() => setWho(picked ? null : { role, user: u.id })}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${picked ? on : off}`}>
                        <Initials name={u.name} tint={n ? roleTint(role, roles) : "bg-slate-400"} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2 text-xs">
                            <span className={`truncate font-semibold ${n ? "text-[var(--color-ink-900)]" : "text-[var(--color-ink-500)]"}`}>{u.name}</span>
                            <span className={`shrink-0 font-bold tabular-nums ${n ? "text-[var(--color-ink-900)]" : "text-[var(--color-ink-500)]"}`}>{n}</span>
                          </span>
                          {!u.active ? <span className="block text-caption text-[var(--color-ink-500)]">Account turned off</span> : (
                            <span aria-hidden className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--color-surface-sunken)]">
                              {n > 0 && (
                                <span className="flex h-full gap-px overflow-hidden rounded-full" style={{ width: `${Math.max(6, (n / most) * 100)}%` }}>
                                  {barParts(worked.get(u.id) ?? []).map((p) => <span key={p.key} className="h-full min-w-0.5" style={{ flex: `${p.n} 1 0`, background: p.fill }} />)}
                                </span>
                              )}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}>
      <DayLog key={day} rows={rows} loading={!log} error={log?.error} mine={false} roles={roles} person={name} onClear={() => setWho(null)} />
    </LogShell>
  );
}
