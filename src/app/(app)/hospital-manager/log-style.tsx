// Icons and tints shared by the Manager's top cards and its two logs.
import {
  Activity, BedDouble, BookHeart, CalendarClock, CalendarPlus, ClipboardList, Eye, KeyRound, MessagesSquare, RotateCcw, Scissors, Settings, type LucideIcon,
} from "lucide-react";

/** The colours of the logs, in the order they are stacked in a bar: fill, pale background, text. */
const COLOURS = {
  reception: { fill: "#0284C7", tint: "#E3F3FC", ink: "#075985" },
  counselling: { fill: "#B45309", tint: "#FCEFD9", ink: "#8A3F07" },
  emr: { fill: "#0D9488", tint: "#DDF5F1", ink: "#0F5F59" },
  ot: { fill: "#BE123C", tint: "#FDE7EC", ink: "#9F1239" },
  ipd: { fill: "#1D4ED8", tint: "#E4ECFE", ink: "#1E40AF" },
  library: { fill: "#65A30D", tint: "#EEF7DC", ink: "#3F6212" },
  calendar: { fill: "#DB2777", tint: "#FDE7F2", ink: "#9D174D" },
  account: { fill: "#64748B", tint: "#EEF2F6", ink: "#475569" },
};
type Colour = keyof typeof COLOURS;

/** One icon and colour per module, the same wherever the module is named. The front desk modules share one colour. */
const MODULES: Record<string, { icon: LucideIcon; colour: Colour }> = {
  Appointments: { icon: CalendarPlus, colour: "reception" },
  "Today's Queue": { icon: ClipboardList, colour: "reception" },
  "Follow Ups": { icon: RotateCcw, colour: "reception" },
  Counselling: { icon: MessagesSquare, colour: "counselling" },
  EMR: { icon: Eye, colour: "emr" },
  OT: { icon: Scissors, colour: "ot" },
  IPD: { icon: BedDouble, colour: "ipd" },
  "Patient Library": { icon: BookHeart, colour: "library" },
  Calendar: { icon: CalendarClock, colour: "calendar" },
  "Sign in": { icon: KeyRound, colour: "account" },
  Settings: { icon: Settings, colour: "account" },
};
const moduleOf = (m: string) => MODULES[m] ?? { icon: Activity, colour: "account" as Colour };
export const moduleStyle = (m: string) => { const x = moduleOf(m); return { icon: x.icon, ...COLOURS[x.colour] }; };

/** The parts of a bar: how many activities of each colour, in the fixed order. `only` keeps one module strong. */
export function barParts(modules: string[], only: string | null = null) {
  return (Object.keys(COLOURS) as Colour[]).flatMap((c) => {
    const n = modules.filter((m) => moduleOf(m).colour === c).length;
    return n ? [{ key: c, n, fill: COLOURS[c].fill, faded: !!only && moduleOf(only).colour !== c }] : [];
  });
}

/** Quiet circles for people, so that colour in the logs always means the module: the doctor darker teal, staff dark grey. */
export const roleTint = (role: string, roles: string[]) => (roles.indexOf(role) > 0 ? "bg-slate-700" : "bg-teal-900");

export function Initials({ name, tint }: { name: string; tint: string }) {
  const letters = name.replace(/^Dr\.?\s+/i, "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return <span aria-hidden className={`inline-flex size-8 shrink-0 select-none items-center justify-center rounded-full text-xs font-bold text-white ${tint}`}>{letters}</span>;
}
