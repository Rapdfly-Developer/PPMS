"use client";

import { useState } from "react";
import { format, isSameDay, isSameMonth, startOfMonth } from "date-fns";
import { PatientCalendar, type MarkStyle } from "@/components/ui/PatientCalendar";
import { AppointmentRow, type ApptPerms } from "./AppointmentRow";

// Same colour as an upcoming appointment in Previous Visits
const MARKS: Record<string, MarkStyle> = {
  upcoming: { label: "Upcoming", cell: "bg-indigo-100 text-indigo-600 hover:bg-indigo-200", count: "text-indigo-400", dot: "bg-indigo-300" },
};

export function UpcomingCalendar({
  appts,
  role,
  perms,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  appts: any[];
  role: string;
  perms: ApptPerms;
}) {
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [day, setDay]     = useState<Date | null>(null);

  const list = appts
    .filter((a) => (day ? isSameDay(new Date(a.dateTime), day) : isSameMonth(new Date(a.dateTime), month)))
    .sort((a, b) => new Date(a.dateTime).getTime() - new Date(b.dateTime).getTime());
  // The number on each card restarts every day
  const tokens = new Map<string, number>();
  const seen: Record<string, number> = {};
  for (const a of list) {
    const dk = format(new Date(a.dateTime), "yyyy-MM-dd");
    seen[dk] = (seen[dk] ?? 0) + 1;
    tokens.set(a.id, seen[dk]);
  }

  return (
    <PatientCalendar
      month={month}
      onMonth={(d) => { setMonth(d); setDay(null); }}
      selected={day}
      onSelect={setDay}
      marks={appts.map((a) => ({ date: a.dateTime, kind: "upcoming" }))}
      styles={MARKS}
      title="Upcoming appointments"
      empty={day ? "No upcoming appointments on this date" : "No upcoming appointments in this month"}
      patients={list.map((a) => ({
        id: a.id,
        row: (
          <div>
            {!day && <p className="mb-1 text-caption font-semibold text-[var(--color-ink-500)]">{format(new Date(a.dateTime), "d MMM yyyy, EEE")}</p>}
            <AppointmentRow appt={a} role={role} perms={perms} token={tokens.get(a.id) ?? 1} hideAddToQueue />
          </div>
        ),
      }))}
    />
  );
}
