"use client";

import { useState, type ReactNode } from "react";
import { Building2, CalendarClock, Users, type LucideIcon } from "lucide-react";
import { MyCalendarLog, UsersLogView } from "./ActivityLogs";
import { Initials, roleTint } from "./log-style";

type Card = "SCHEDULE" | "MINE" | "USERS";

/** Each card's own colour, in the style of the Analytics cards. */
const TONE = {
  teal: { from: "#0F766E", to: "#0D877D", tint: "#E6F6F4" },
  amber: { from: "#B45309", to: "#DB7C0B", tint: "#FEF3E2" },
  blue: { from: "#1D4ED8", to: "#4A8BF5", tint: "#EAF1FE" },
};

/** A top card: what it opens, today's figure, and a small picture of it. Filled with its colour while open. */
function TopCard({ title, icon: Icon, tone, figure, note, picture, active, onClick }: {
  title: string; icon: LucideIcon; tone: keyof typeof TONE; figure: number; note: string; picture?: ReactNode; active: boolean; onClick: () => void;
}) {
  const t = TONE[tone];
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`relative isolate flex w-full min-w-0 flex-col overflow-hidden rounded-2xl border p-3 text-left transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-primary-600)]
        ${active ? "border-transparent text-white shadow-[0_12px_26px_-14px_rgba(16,24,40,0.55)]" : "text-[var(--color-ink-900)] shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:shadow-[0_12px_24px_-16px_rgba(16,24,40,0.4)]"}`}
      style={active ? { background: `linear-gradient(135deg, ${t.from} 0%, ${t.to} 100%) border-box` } : { background: `linear-gradient(120deg, #fff 45%, ${t.tint} 100%)`, borderColor: `${t.from}26` }}>
      {active && (
        <>
          <span aria-hidden className="pointer-events-none absolute -right-10 -top-14 -z-10 size-36 rounded-full bg-white/[0.12]" />
          <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 opacity-[0.08]" style={{ backgroundImage: "radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)", backgroundSize: "14px 14px" }} />
        </>
      )}
      <span className="flex items-center gap-2">
        <span aria-hidden className={`flex size-7 shrink-0 items-center justify-center rounded-lg text-white sm:size-8 ${active ? "bg-white/20" : ""}`} style={active ? undefined : { background: `linear-gradient(140deg, ${t.from}, ${t.to})` }}>
          <Icon size={15} />
        </span>
        <span className="min-w-0 text-xs font-semibold leading-tight sm:text-sm">{title}</span>
      </span>
      <span className="mt-auto flex items-end justify-between gap-3 pt-2 sm:pt-3">
        <span className="min-w-0">
          <span className="block text-xl font-bold leading-none tracking-[-0.02em] tabular-nums sm:text-[28px]">{figure}</span>
          <span title={note} className={`mt-1 hidden truncate text-caption sm:block ${active ? "text-white" : "text-[var(--color-ink-500)]"}`}>{note}</span>
        </span>
        {picture && <span className="hidden shrink-0 md:block" style={{ color: active ? "#fff" : t.from }} aria-hidden>{picture}</span>}
      </span>
    </button>
  );
}

/** Manager: the hospital schedule and the two logs, opened from the top cards. Without `doctor` (staff), the Users log only. */
export function ManagerClient({ today, doctor, usersCount, activeUsers, roles, totalUsers, children }: {
  today: string; doctor?: { hospitals: string[]; myCount: number; myHours: number[] }; usersCount: number;
  activeUsers: { id: string; name: string; role: string }[]; roles: string[]; totalUsers: number; children?: ReactNode;
}) {
  const [card, setCard] = useState<Card>(doctor ? "SCHEDULE" : "USERS");
  const { hospitals, myCount, myHours } = doctor ?? { hospitals: [], myCount: 0, myHours: [] };
  const mine = card === "MINE";
  const most = Math.max(1, ...myHours);
  const used = myHours.flatMap((n, h) => (n ? [h] : []));
  const strip = myHours.slice(Math.min(8, ...used), Math.max(19, ...used) + 1);
  return (
    <div className="flex flex-col gap-5">
      <div className={`grid gap-2 sm:gap-3 ${doctor ? "grid-cols-3" : "sm:grid-cols-3"}`}>
        {doctor && <TopCard title="Hospital schedule" icon={Building2} tone="teal" active={card === "SCHEDULE"} onClick={() => setCard("SCHEDULE")}
          figure={hospitals.length} note={hospitals.length ? hospitals.join(", ") : "No hospitals added yet"} />}
        {doctor && <TopCard title="My calendar log" icon={CalendarClock} tone="amber" active={mine} onClick={() => setCard("MINE")}
          figure={myCount} note={myCount === 1 ? "Activity today" : "Activities today"}
          picture={myCount > 0 && (
            <span className="flex h-9 items-end gap-0.5">
              {strip.map((n, i) => (
                <span key={i} className={`w-1.5 rounded-t-sm bg-current ${n ? "opacity-90" : "opacity-25"}`} style={{ height: n ? `${Math.max(20, (n / most) * 100)}%` : 3 }} />
              ))}
            </span>
          )} />}
        <TopCard title="Users log" icon={Users} tone="blue" active={card === "USERS"} onClick={() => setCard("USERS")}
          figure={usersCount} note={`${activeUsers.length} of ${totalUsers} ${totalUsers === 1 ? "user" : "users"} active today`}
          picture={activeUsers.length > 0 && (
            <span className="flex -space-x-2">
              {activeUsers.slice(0, 4).map((u) => <span key={u.id} className="rounded-full ring-2 ring-white"><Initials name={u.name} tint={roleTint(u.role, roles)} /></span>)}
              {activeUsers.length > 4 && <span className="inline-flex size-8 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-700 ring-2 ring-white">+{activeUsers.length - 4}</span>}
            </span>
          )} />
      </div>
      {/* Kept in place while a log is open, so the month and tab chosen in it stay */}
      <div hidden={card !== "SCHEDULE"}>{children}</div>
      {mine && <MyCalendarLog today={today} />}
      {card === "USERS" && <UsersLogView today={today} />}
    </div>
  );
}
