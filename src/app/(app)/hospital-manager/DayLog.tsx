"use client";

// One day of activity: the day in a sentence, how busy each hour was, then the activities
// themselves: the whole day as one timeline, or one module's, kept together per patient.
// Used by both of the Manager's logs.

import { Fragment, useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import { format } from "date-fns";
import { ChevronDown, Layers, Loader2, Moon, Search, Sun, Sunrise, X, type LucideIcon } from "lucide-react";
import type { ActivityRow } from "@/lib/activity-log-types";
import { barParts, Initials, moduleStyle, roleTint } from "./log-style";

/** Role of the entries the system makes on its own. */
export const AUTOMATIC = "Automatic";

const PAGE = 30;
/** The chip for everything. Dark, as it belongs to no module. */
const ALL = { fill: "#334155", tint: "#E2E8F0", ink: "#0F172A" };
const CHIP = "inline-flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary-600)]";
const chipStyle = (on: boolean, c: { tint: string; ink: string }) => (on ? { background: c.ink, borderColor: c.ink, color: "#fff" } : { background: c.tint, borderColor: "transparent", color: c.ink });
const time = (iso: string) => format(new Date(iso), "h:mm a");
const hourOf = (r: ActivityRow) => new Date(r.at).getHours();
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const activities = (n: number) => plural(n, "activity", "activities");
const patientKey = (r: ActivityRow) => (r.patient ? r.patient.udid ?? r.patient.uhid ?? r.patient.name : "");
/** Work on a patient whose record has since been deleted: no name is left to show. */
const isGone = (r: ActivityRow) => !r.patient && !["Sign in", "Settings", "Calendar", "Plugins"].includes(r.module) && !/template/i.test(r.text);
const partOf = (r: ActivityRow) => { const h = hourOf(r); return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening"; };

function DaySummary({ rows, mine }: { rows: ActivityRow[]; mine: boolean }) {
  const b = (x: ReactNode) => <strong className="font-bold text-[var(--color-ink-900)]">{x}</strong>;
  const patients = new Set(rows.map(patientKey).filter(Boolean)).size;
  const people = new Set(rows.filter((r) => r.role !== AUTOMATIC).map((r) => r.userId)).size;
  const first = rows.reduce((a, r) => (r.at < a ? r.at : a), rows[0].at);
  const last = rows.reduce((a, r) => ((r.until ?? r.at) > a ? r.until ?? r.at : a), rows[0].at);
  return (
    <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-ink-700)] sm:text-base">
      {b(activities(rows.length))}
      {mine ? " by you" : people > 0 && <> by {b(plural(people, "person", "people"))}</>}
      {patients > 0 && <> for {b(plural(patients, "patient"))}</>}
      {time(first) !== time(last) ? <>, between {time(first)} and {time(last)}.</> : <>, at {time(first)}.</>}
    </p>
  );
}

/** How busy each hour was, in the colours of the modules worked in. Choosing a bar keeps only that hour in the list. */
function HourStrip({ rows, module, hour, onHour }: { rows: ActivityRow[]; module: string | null; hour: number | null; onHour: (h: number | null) => void }) {
  const counts = Array<number>(24).fill(0);
  for (const r of rows) counts[hourOf(r)]++;
  const used = counts.flatMap((n, h) => (n ? [h] : []));
  // A working day at least, wider when something happened earlier or later
  const from = Math.min(8, ...used), to = Math.max(19, ...used);
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const most = Math.max(1, ...counts);
  return (
    <div className="flex" role="group" aria-label="Activities by hour">
      {hours.map((h, i) => {
        const n = counts[h], on = hour === h;
        return (
          <button key={h} type="button" disabled={!n} aria-pressed={on} onClick={() => onHour(on ? null : h)}
            aria-label={`${hourLabel(h)}, ${activities(n)}`}
            className="group flex min-w-0 flex-1 flex-col rounded-md px-px pt-5 transition-colors enabled:cursor-pointer enabled:hover:bg-[var(--color-surface-sunken)] focus-visible:outline-2 focus-visible:outline-[var(--color-primary-600)]">
            <span className="flex h-14 w-full items-end justify-center border-b border-[var(--color-border)]">
              {n > 0 && (
                <span className={`relative flex w-full max-w-6 flex-col-reverse gap-0.5 transition-opacity ${hour === null || on ? "" : "opacity-25"}`} style={{ height: `${Math.max(8, (n / most) * 100)}%` }}>
                  {barParts(rows.filter((r) => hourOf(r) === h).map((r) => r.module), module).map((p) => (
                    <span key={p.key} className={`min-h-[3px] w-full [&:nth-last-child(2)]:rounded-t transition-opacity ${p.faded ? "opacity-20" : ""}`} style={{ flex: `${p.n} 1 0`, background: p.fill }} />
                  ))}
                  <span className={`absolute -top-4 left-1/2 -translate-x-1/2 text-caption font-semibold leading-none tabular-nums text-[var(--color-ink-700)] ${n === most || on ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}>{n}</span>
                </span>
              )}
            </span>
            <span className={`mt-1 flex h-4 justify-center whitespace-nowrap text-[10px] leading-4 tabular-nums ${on ? "font-bold text-[var(--color-primary-700)]" : "text-[var(--color-ink-500)]"}`}>
              <span className="hidden sm:inline">{i % 2 === 0 ? hourLabel(h) : ""}</span>
              <span className="sm:hidden">{i % 4 === 0 ? hourLabel(h) : ""}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

type Block = { key: string; rows: ActivityRow[] };

/** What one person did for one patient, one thing after the other, stays together. */
function blocksOf(rows: ActivityRow[]): Block[] {
  const out: Block[] = [];
  for (const r of rows) {
    const last = out[out.length - 1]?.rows[0];
    if (last && last.userId === r.userId && last.role === r.role && patientKey(last) === patientKey(r) && isGone(last) === isGone(r) && partOf(last) === partOf(r)) out[out.length - 1].rows.push(r);
    else out.push({ key: r.id, rows: [r] });
  }
  return out;
}

/** The delays of one stop: past the first stops the rest come together, so a long list keeps nobody waiting. */
const stopDelay = (i: number, open: boolean) => {
  const wait = open ? 80 + Math.min(i, 9) * 75 : 0;
  return { "--wait": `${wait}ms`, "--line-wait": `${open ? wait + 90 : 0}ms` } as CSSProperties;
};
const stopCls = (open: boolean) => `relative flex gap-3 pb-3.5 last:pb-0 before:absolute before:bottom-0 before:left-[13px] before:top-7 before:w-px before:origin-top before:bg-[var(--color-ink-300)] before:transition-transform before:duration-200 before:ease-out before:[transition-delay:var(--line-wait)] last:before:hidden motion-reduce:before:transition-none ${open ? "before:scale-y-100" : "before:scale-y-0"}`;
const circleCls = (open: boolean) => `z-10 flex size-[27px] shrink-0 items-center justify-center rounded-full transition-[scale,opacity] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] [transition-delay:var(--wait)] motion-reduce:transition-none ${open ? "scale-100 opacity-100" : "scale-50 opacity-0"}`;
const wordsCls = (open: boolean) => `min-w-0 flex-1 pt-0.5 transition-[translate,opacity] duration-300 ease-out [transition-delay:var(--wait)] motion-reduce:transition-none ${open ? "translate-x-0 opacity-100" : "-translate-x-2 opacity-0"}`;

/**
 * One stop on the timeline. On opening, the stops arrive one after the other: the circle pops in,
 * then the line runs down to the next one. Closing has no delays, so the card shuts at once.
 */
function Step({ r, i, open, lead }: { r: ActivityRow; i: number; open: boolean; lead?: ReactNode }) {
  const { icon: Icon, fill, tint, ink } = moduleStyle(r.module);
  const until = r.until && time(r.until) !== time(r.at) ? time(r.until) : null;
  return (
    <li style={stopDelay(i, open)} className={stopCls(open)}>
      <span style={{ background: fill }} className={`${circleCls(open)} text-white`}><Icon size={13} aria-hidden /></span>
      <div className={wordsCls(open)}>
        {lead && <p className="break-words text-sm text-[var(--color-ink-500)]">{lead}</p>}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <p className="min-w-0 break-words text-sm font-medium text-[var(--color-ink-800)]">{r.text}</p>
          <p className="flex shrink-0 items-center gap-2 text-caption tabular-nums text-[var(--color-ink-500)]">
            <span className="rounded-full px-2 py-px font-semibold" style={{ background: tint, color: ink }}>{r.module}</span>
            {time(r.at)}{until && ` to ${until}`}
          </p>
        </div>
        {r.detail && <p className="mt-0.5 line-clamp-3 break-words text-caption text-[var(--color-ink-500)]" title={r.detail}>{r.detail}</p>}
      </div>
    </li>
  );
}

const PART_ICON: Record<string, LucideIcon> = { Morning: Sunrise, Afternoon: Sun, Evening: Moon };

/**
 * The whole day as one timeline, from its first activity to its last. The patient (and the user) is
 * named where the story moves on to them, not again on every stop.
 */
function Story({ rows, withUser }: { rows: ActivityRow[]; withUser: boolean }) {
  const [open, setOpen] = useState(false);
  // Drawn closed first, so the stops have something to arrive from
  useEffect(() => { const f = requestAnimationFrame(() => setOpen(true)); return () => cancelAnimationFrame(f); }, []);
  const strong = "font-bold text-[var(--color-ink-900)]";
  const leadOf = (r: ActivityRow) => {
    const id = r.patient?.uhid ?? r.patient?.udid;
    const about = r.patient
      ? <><strong className={strong}>{r.patient.name}</strong>{id && <span className="ml-2 text-caption tabular-nums">{id}</span>}</>
      : isGone(r) ? <strong className={strong}>Record no longer available</strong> : null;
    if (!withUser) return about;
    return <><strong className={strong}>{r.by}</strong>, {r.role}{r.patient && " for "}{!r.patient && about && ", "}{about}</>;
  };
  const stops = blocksOf(rows).flatMap((b, n, all) => b.rows.map((r, k) => {
    const part = partOf(r);
    return { r, lead: k === 0 ? leadOf(r) : null, part: k === 0 && (n === 0 || partOf(all[n - 1].rows[0]) !== part) ? part : null };
  }));
  return (
    <ol className="rounded-2xl border border-[var(--color-border)] bg-white p-4">
      {stops.map(({ r, lead, part }, i) => {
        const PartIcon = part && PART_ICON[part];
        return (
          <Fragment key={r.id}>
            {PartIcon && (
              <li style={stopDelay(i, open)} className={stopCls(open)}>
                <span className={`${circleCls(open)} border border-[var(--color-border)] bg-white text-[var(--color-ink-700)]`}><PartIcon size={14} aria-hidden /></span>
                <h3 className={`${wordsCls(open)} text-sm font-bold text-[var(--color-ink-900)]`}>{part}</h3>
              </li>
            )}
            <Step r={r} i={i} open={open} lead={lead} />
          </Fragment>
        );
      })}
    </ol>
  );
}

/** Closed: who, which patient, what was done in a few words, and when. A click unrolls the timeline. */
function BlockCard({ block, withUser, roles }: { block: Block; withUser: boolean; roles: string[] }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const { rows } = block;
  const r = rows[0];
  const id = r.patient?.uhid ?? r.patient?.udid;
  const modules = [...new Set(rows.map((x) => x.module))];
  const places = [...new Set(rows.map((x) => x.hospital).filter(Boolean))].join(", ");
  const said = [...new Set(rows.map((x) => x.text))];
  const inShort = said.slice(0, 2).join(", ") + (said.length > 2 ? ` and ${said.length - 2} more` : "");
  // Newest first, so the block runs from its last row to its first
  const start = time(rows[rows.length - 1].at), end = time(r.until ?? r.at);
  const strong = "font-bold text-[var(--color-ink-900)]";
  const subject = r.patient
    ? <><strong className={strong}>{r.patient.name}</strong>{id && <span className="ml-2 text-caption tabular-nums">{id}</span>}</>
    : <strong className={strong}>{isGone(r) ? "Record no longer available" : modules.join(", ")}</strong>;
  return (
    <section className={`rounded-2xl border bg-white transition-[border-color,box-shadow] duration-200 ${open ? "border-[var(--color-primary-400)] shadow-[0_10px_24px_-18px_rgba(16,24,40,0.45)]" : "border-[var(--color-border)] hover:border-[var(--color-primary-400)]"}`}>
      <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm text-[var(--color-ink-500)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary-600)]">
        {withUser && <Initials name={r.by} tint={r.role === AUTOMATIC ? "bg-slate-500" : roleTint(r.role, roles)} />}
        <span className="min-w-0 flex-1">
          {withUser && <span className="block truncate"><strong className={strong}>{r.by}</strong>, {r.role}</span>}
          <span className="block truncate">{withUser && r.patient && "for "}{subject}</span>
          <span className="block truncate text-caption">{inShort}</span>
          <span className="block text-caption tabular-nums sm:hidden">{start !== end ? `${start} to ${end}` : end}</span>
        </span>
        <span className="hidden shrink-0 -space-x-1.5 sm:flex" aria-hidden>
          {modules.slice(0, 4).map((m) => {
            const { icon: Icon, fill } = moduleStyle(m);
            return <span key={m} title={m} className="flex size-6 items-center justify-center rounded-full text-white ring-2 ring-white" style={{ background: fill }}><Icon size={11} /></span>;
          })}
        </span>
        <span className="hidden shrink-0 text-right text-caption sm:block">
          <span className="block font-semibold text-[var(--color-ink-700)]">{activities(rows.length)}</span>
          <span className="block tabular-nums">{start !== end ? `${start} to ${end}` : end}</span>
        </span>
        <ChevronDown size={16} aria-hidden className={`shrink-0 transition-transform duration-300 motion-reduce:transition-none ${open ? "rotate-180 text-[var(--color-primary-700)]" : ""}`} />
      </button>
      <div id={bodyId} inert={!open} className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="min-h-0 overflow-hidden">
          <div className="px-4 pb-4 pt-1">
            {places && <p className="mb-2.5 text-caption text-[var(--color-ink-500)]">{places}</p>}
            <ol>{rows.map((x, i) => <Step key={x.id} r={x} i={i} open={open} />)}</ol>
          </div>
        </div>
      </div>
    </section>
  );
}

export function DayLog({ rows, loading, error, mine, roles, person, onClear }: {
  rows: ActivityRow[]; loading: boolean; error?: string; mine: boolean; roles: string[];
  /** The user or role chosen on the left, named above the list. */
  person?: string; onClear?: () => void;
}) {
  const [module, setModule] = useState<string | null>(null);
  const [hour, setHour] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  if (loading) return <p className="flex items-center justify-center gap-2 py-20 text-sm text-[var(--color-ink-500)]"><Loader2 size={16} className="animate-spin" aria-hidden /> Loading the day</p>;
  if (error) return <p role="alert" className="py-20 text-center text-sm text-[var(--color-danger-600)]">{error}</p>;

  const personChip = person && onClear && (
    <button type="button" onClick={onClear} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-primary-700)] px-3 py-1 text-caption font-semibold text-white transition-colors hover:bg-[var(--color-primary-800)]">
      {person}<X size={12} aria-hidden /><span className="sr-only">, show everyone</span>
    </button>
  );
  if (!rows.length) return (
    <div className="flex flex-col items-center gap-3 py-20 text-center">
      <p className="text-sm font-semibold text-[var(--color-ink-700)]">{person ? `Nothing recorded for ${person} on this day` : "Nothing recorded on this day"}</p>
      {personChip || <p className="text-sm text-[var(--color-ink-500)]">Choose another date on the calendar.</p>}
    </div>
  );

  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.module, (counts.get(r.module) ?? 0) + 1);
  // A choice with nothing on the day now shown no longer applies
  const mod = module && counts.has(module) ? module : null;
  const hr = hour !== null && rows.some((r) => hourOf(r) === hour) ? hour : null;
  const q = search.trim().toLowerCase();
  const list = rows.filter((r) => (!mod || r.module === mod) && (hr === null || hourOf(r) === hr)
    && (!q || [r.by, r.role, r.module, r.text, r.detail, r.patient?.name, r.patient?.uhid, r.patient?.udid, r.hospital].some((x) => x?.toLowerCase().includes(q))));
  const blocks = blocksOf(list);
  // With no module chosen the day is told in order, earliest first
  const story = mod ? [] : [...list].sort((a, b) => a.at.localeCompare(b.at));
  const storyShown = shown * 2;
  const reset = () => { setModule(null); setHour(null); setSearch(""); setShown(PAGE); };
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        {personChip}
        <DaySummary rows={rows} mine={mine} />
        <HourStrip rows={rows} module={mod} hour={hr} onHour={(h) => { setHour(h); setShown(PAGE); }} />
      </div>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by module">
          <button type="button" aria-pressed={!mod} onClick={() => { setModule(null); setShown(PAGE); }}
            className={`${CHIP} ${mod ? "hover:brightness-95" : ""}`} style={chipStyle(!mod, ALL)}>
            <span className="flex size-6 items-center justify-center rounded-full text-white" style={{ background: ALL.fill }}><Layers size={12} aria-hidden /></span>
            All<span className="tabular-nums">{rows.length}</span>
          </button>
          {[...counts].sort((a, b) => b[1] - a[1]).map(([m, n]) => {
            const { icon: Icon, fill, tint, ink } = moduleStyle(m);
            const on = mod === m;
            return (
              <button key={m} type="button" aria-pressed={on} onClick={() => { setModule(on ? null : m); setShown(PAGE); }}
                className={`${CHIP} ${on ? "" : "hover:brightness-95"}`} style={chipStyle(on, { tint, ink })}>
                <span className="flex size-6 items-center justify-center rounded-full text-white" style={{ background: fill }}><Icon size={12} aria-hidden /></span>
                {m}<span className="tabular-nums">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-400)]" aria-hidden />
          <input type="text" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} aria-label="Search this day"
            placeholder={mine ? "Search a patient or an activity" : "Search a user, a patient or an activity"}
            className="w-full rounded-xl border border-[var(--color-border)] bg-white py-2 pl-9 pr-4 text-sm focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)]" />
        </div>
        {(mod || hr !== null || q) && (
          <p className="flex flex-wrap items-center gap-x-3 text-caption text-[var(--color-ink-500)]" aria-live="polite">
            Showing {list.length} of {rows.length}{hr !== null && `, from ${hourLabel(hr)} to ${hourLabel((hr + 1) % 24)}`}
            <button type="button" onClick={reset} className="font-semibold text-[var(--color-primary-700)] hover:underline">Clear filters</button>
          </p>
        )}
      </div>
      {blocks.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--color-ink-500)]">No activity matches these filters.</p>
      ) : !mod ? (
        <div className="space-y-3">
          <Story rows={story.slice(0, storyShown)} withUser={!mine} />
          {story.length > storyShown && <button type="button" onClick={() => setShown((n) => n + PAGE)} className="w-full rounded-xl border border-[var(--color-border)] bg-white py-2.5 text-sm font-semibold text-[var(--color-primary-700)] transition-colors hover:bg-[var(--color-primary-50)]">Show later activities</button>}
        </div>
      ) : (
        <div className="space-y-3">
          {blocks.slice(0, shown).map((b, i) => {
            const part = partOf(b.rows[0]);
            return (
              <div key={b.key} className="space-y-3">
                {(i === 0 || partOf(blocks[i - 1].rows[0]) !== part) && <h3 className={`text-sm font-bold text-[var(--color-ink-900)] ${i ? "pt-3" : ""}`}>{part}</h3>}
                <BlockCard block={b} withUser={!mine} roles={roles} />
              </div>
            );
          })}
          {blocks.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="w-full rounded-xl border border-[var(--color-border)] bg-white py-2.5 text-sm font-semibold text-[var(--color-primary-700)] transition-colors hover:bg-[var(--color-primary-50)]">Show earlier activities</button>
          )}
        </div>
      )}
    </div>
  );
}
