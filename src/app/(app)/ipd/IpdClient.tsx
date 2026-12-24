"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format, isSameDay, isSameMonth, startOfMonth } from "date-fns";
import {
  BedDouble, LogOut, Search, Filter, X, User, CalendarDays, Scissors, Activity, Stethoscope, Clock, Layers,
} from "lucide-react";
import { TealSelect } from "@/components/ui/TealSelect";
import { SurgeryChip } from "@/components/ui/SurgeryChip";
import { CalendarPatientRow, PatientCalendar, type MarkStyle } from "@/components/ui/PatientCalendar";
import { fileHref } from "@/lib/file-href";
import { ADMISSION_TYPE_LABEL, IPD_STATUS_LABEL, admissionTypeText, backFromAbort } from "@/lib/ipd";
import { UpcomingList, type UpcomingRow } from "./UpcomingList";

export interface IpdRow {
  id: string;
  hospital: { id: string; name: string; logoUrl: string | null };
  patient: { id: string; name: string; udid: string; uhid: string | null; age: number; sex: string; mobile: string | null; photoUrl: string | null };
  doctor: string;
  diagnoses: { description: string; laterality: string | null }[];
  type: string;
  typeOther: string | null;
  reason: string | null;
  surgery: string | null;
  laterality: string | null;
  implant: string | null;
  anaesthesia: string | null;
  admittedOn: string;
  surgeryDate: string | null;
  expectedDischarge: string | null;
  dischargedAt: string | null;
  ward: string | null;
  wardType: string | null;
  floor: string | null;
  fileNo: string | null;
  status: string;
  /** The last operation was aborted and not done again yet. */
  aborted: boolean;
  /** In the ward (not in OT), or discharged and not yet in the Patient Library. */
  inIpd: boolean;
  done: number;
  total: number;
}

type Card = "TODAY" | "UPCOMING" | "DISCHARGED" | "OVERALL";
export const IPD_TABS = ["Pre-op", "Post-op", "Conservative", "Overall"] as const;
export type IpdTab = (typeof IPD_TABS)[number];

const TAB_META: Record<IpdTab, { glyph: React.ReactNode; hint: string; icon: string; count: string }> = {
  "Pre-op":  { glyph: <Scissors size={13} />,    hint: "Admitted for surgery, before OT or back after an abort",       icon: "bg-amber-100 text-amber-600",     count: "bg-amber-100 text-amber-700" },
  "Post-op": { glyph: <Activity size={13} />,    hint: "Back in the ward after surgery",        icon: "bg-emerald-100 text-emerald-600", count: "bg-emerald-100 text-emerald-700" },
  "Conservative":  { glyph: <Stethoscope size={13} />, hint: "Conservative management and others",    icon: "bg-[var(--color-primary-100)] text-[var(--color-primary-700)]", count: "bg-[var(--color-primary-100)] text-[var(--color-primary-700)]" },
  "Overall":       { glyph: <Layers size={13} />,      hint: "Every patient under this card",          icon: "bg-sky-100 text-sky-600",         count: "bg-sky-100 text-sky-700" },
};

const SEX_SHORT: Record<string, string> = { MALE: "M", FEMALE: "F", OTHER: "O" };
const day = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, EEE") : null);

/** Where the chosen card and tab are kept while moving between the list and a patient. */
const VIEW_KEY = "ipd-list-view";

/** Which tab a patient belongs to (Overall holds everyone). */
export function tabOf(r: IpdRow): IpdTab {
  // Aborted: the surgery was not done, so the patient still waits for it
  if (r.aborted) return r.type === "PRE_OP" ? "Pre-op" : "Conservative";
  if (r.status === "POST_OP") return "Post-op";
  if (r.status === "DISCHARGED" && r.type === "PRE_OP" && r.surgeryDate) return "Post-op";
  return r.type === "PRE_OP" ? "Pre-op" : "Conservative";
}

function Completion({ r }: { r: IpdRow }) {
  const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
  return (
    <div className="w-full max-w-28 min-w-0">
      <div className="flex items-center justify-between text-micro font-semibold text-[var(--color-ink-500)] mb-1">
        <span>Forms</span><span className="tabular-nums">{r.done}/{r.total}</span>
      </div>
      <div className="h-1.5 rounded-full bg-[var(--color-surface-sunken)] overflow-hidden">
        <div className={`h-full rounded-full ${pct === 100 ? "bg-emerald-500" : "bg-[var(--color-primary-500)]"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Avatar({ r }: { r: IpdRow }) {
  return (
    <div className="w-8 h-8 rounded-full bg-[var(--color-primary-100)] flex items-center justify-center shrink-0 overflow-hidden">
      {r.patient.photoUrl
        ? <img src={fileHref(r.patient.photoUrl)!} alt={r.patient.name} className="w-full h-full object-cover" />
        : <User size={14} className="text-[var(--color-primary-700)]" />}
    </div>
  );
}

/** The surgery is shown only for Pre-op admissions; other types show the diagnosis. */
const shownSurgery = (r: IpdRow) => (r.type === "PRE_OP" ? r.surgery : null);

/** Surgery as a chip, with the laterality in bold (same as the Counselling list). */
function SurgeryText({ r }: { r: IpdRow }) {
  const surgery = shownSurgery(r);
  if (!surgery && r.diagnoses.length > 0) {
    // No surgery: the diagnosis, as the other modules show it
    return (
      <span className="flex min-w-0 flex-wrap gap-1">
        {r.diagnoses.map((d, i) => (
          <span key={i} className="clinical-diagnosis-chip inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-caption">
            {d.laterality && <span className="clinical-laterality shrink-0">{d.laterality}</span>}
            <span className="break-words">{d.description}</span>
          </span>
        ))}
      </span>
    );
  }
  if (!surgery) {
    return (
      <span className="block min-w-0">
        <span className="block text-label sm:text-sm text-[var(--color-ink-700)]">{admissionTypeText(r.type, r.typeOther)}</span>
        {r.reason && <span className="block text-caption text-[var(--color-ink-500)] mt-0.5 line-clamp-2">{r.reason}</span>}
      </span>
    );
  }
  return <SurgeryChip eye={r.laterality} surgery={surgery} anaesthesia={r.anaesthesia} />;
}

function Dates({ r, left }: { r: IpdRow; left?: boolean }) {
  const line = (label: string, v: string | null) => (
    <span className="block text-caption text-[var(--color-ink-500)] whitespace-nowrap">
      <span className="inline-block w-9 font-semibold text-[var(--color-ink-400)]">{label}</span>
      <span className={v ? "text-[var(--color-ink-800)] font-medium" : "italic text-[var(--color-ink-300)]"}>{v ?? "-"}</span>
    </span>
  );
  return (
    <span className="flex flex-col gap-0.5">
      {line("DOA", day(r.admittedOn))}
      {r.type === "PRE_OP" && line("DOS", day(r.surgeryDate))}
      {left && line("DOD", day(r.dischargedAt))}
    </span>
  );
}

function PatientCell({ r, left }: { r: IpdRow; left?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <Avatar r={r} />
      <div className="min-w-0">
        <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-900)] truncate">{r.patient.name}</p>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
          <span className="font-mono text-micro sm:text-caption bg-[#F0F8F6] text-[#115E59] px-1.5 py-0.5 rounded shrink-0">{r.patient.uhid ?? r.patient.udid}</span>
          <span className="text-micro sm:text-caption text-[var(--color-ink-400)]">
            {r.patient.age}y · {SEX_SHORT[r.patient.sex] ?? r.patient.sex}{r.patient.mobile ? ` · ${r.patient.mobile}` : ""}
          </span>
          {r.aborted && <span className="rounded-full bg-red-50 px-2 py-0.5 text-micro sm:text-caption font-semibold text-red-700 ring-1 ring-red-200">Aborted</span>}
          {!left && r.status === "DISCHARGED" && r.inIpd && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-micro sm:text-caption font-semibold text-slate-600">Discharged</span>}
        </div>
        {wardText(r) && <p className="text-caption text-[var(--color-ink-500)] mt-0.5">{wardText(r)}</p>}
      </div>
    </div>
  );
}

function wardText(r: IpdRow) {
  return [r.ward && `Ward ${r.ward}`, r.floor && `Floor ${r.floor}`].filter(Boolean).join(" · ");
}

export const profileHref = (r: IpdRow, returnTo = "/ipd") => `/patients/${r.patient.udid}?source=ipd&returnTo=${encodeURIComponent(returnTo)}`;

function ListCols() {
  return (
    <colgroup>
      <col className="w-[32%]" /><col className="w-[34%]" /><col className="w-[18%]" /><col className="w-[16%]" />
    </colgroup>
  );
}

/** left = the Discharged card: the date of discharge is shown. */
function Table({ list, onOpen, left }: { list: IpdRow[]; onOpen?: (r: IpdRow) => void; left?: boolean }) {
  return (
    <table className="w-full table-fixed">
      <ListCols />
      <thead>
        <tr className="border-b border-[var(--color-border)]">
          {["Patient", list.every((r) => !shownSurgery(r)) ? "Diagnosis" : list.some((r) => !shownSurgery(r)) ? "Surgery / Diagnosis" : "Surgery", "Dates", "Completion"].map((h) => (
            <th key={h} className="px-4 py-2.5 text-left text-micro sm:text-caption font-bold uppercase tracking-widest text-[var(--color-ink-400)]">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {list.map((r) => (
          <tr key={r.id} onClick={onOpen && (() => onOpen(r))} className={`border-b border-[var(--color-border)] last:border-0 ${onOpen ? "cursor-pointer transition-colors hover:bg-[var(--color-surface-sunken)]" : ""}`}>
            <td className="px-4 py-3"><PatientCell r={r} left={left} /></td>
            <td className="px-4 py-3"><SurgeryText r={r} /></td>
            <td className="px-4 py-3"><Dates r={r} left={left} /></td>
            <td className="px-4 py-3"><Completion r={r} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MobileCard({ r, href, left }: { r: IpdRow; href?: string; left?: boolean }) {
  const cls = "block rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3";
  const body = (
    <>
      <PatientCell r={r} left={left} />
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-caption sm:text-xs">
        <span className="text-[var(--color-ink-400)]">{shownSurgery(r) ? "Surgery" : "Diagnosis"}</span>
        <SurgeryText r={r} />
        <span className="text-[var(--color-ink-400)]">Dates</span>
        <Dates r={r} left={left} />
      </div>
      <Completion r={r} />
    </>
  );
  return href ? <Link href={href} className={`${cls} hover:border-[var(--color-primary-300)] transition-colors`}>{body}</Link> : <div className={cls}>{body}</div>;
}

function StatCard({ label, count, icon, accent, iconBg, onClick, active }: {
  label: string; count: number; icon: React.ReactNode; accent: string; iconBg: string; onClick: () => void; active: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center gap-1.5 px-2 py-3 rounded-xl border bg-[var(--color-surface)] transition-all text-center w-full
        sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:py-4 sm:text-left
        ${active ? "border-[var(--color-primary-400)] shadow-md ring-1 ring-[var(--color-primary-300)]" : "border-[var(--color-border)] hover:border-[var(--color-primary-300)] hover:shadow-sm hover:-translate-y-0.5"}`}
    >
      <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}>{icon}</div>
      <div>
        <p className={`text-lg sm:text-2xl font-bold leading-none tabular-nums ${count > 0 ? accent : "text-[var(--color-ink-300)]"}`}>{count}</p>
        <p className="text-micro sm:text-xs text-[var(--color-ink-500)] mt-0.5 leading-tight">{label}</p>
      </div>
    </button>
  );
}

/** Pre-op / Post-op / Conservative / Overall tabs under every card, and in Today's Queue. */
export function IpdTabBar({ tab, count, onTab, left }: { tab: IpdTab; count: (t: IpdTab) => number; onTab: (t: IpdTab) => void; left?: boolean }) {
  return (
    <div role="tablist" aria-label="Patients" className="flex items-end gap-1 overflow-x-auto px-1 -mb-px relative z-[1] [scrollbar-width:none]">
      {IPD_TABS.map((t) => {
        const m = TAB_META[t];
        const on = t === tab;
        return (
          <button key={t} type="button" role="tab" aria-selected={on} onClick={() => onTab(t)}
            title={left ? `Discharged: ${t}` : m.hint} style={on ? undefined : { borderColor: "transparent" }}
            className={`shrink-0 inline-flex items-center gap-2 h-10 pl-3 pr-3.5 rounded-t-xl border border-b-0 text-xs font-semibold whitespace-nowrap transition-colors ${
              on
                ? "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-ink-900)] shadow-[0_-1px_4px_rgba(15,23,42,0.05)]"
                : "bg-transparent text-[var(--color-ink-500)] hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-ink-700)]"
            }`}>
            <span className={`w-5 h-5 rounded-md flex items-center justify-center ${on ? m.icon : "text-[var(--color-ink-400)]"}`}>{m.glyph}</span>
            {t}
            <span className={`rounded-full px-1.5 py-px text-micro font-bold tabular-nums ${on ? m.count : "bg-white/70 text-[var(--color-ink-500)]"}`}>{count(t)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The patients of a tab: a table, or cards on a narrow screen. Without onOpen the rows are plain text. */
export function IpdList({ list, tab, href, onOpen, left }: { list: IpdRow[]; tab: IpdTab; href?: (r: IpdRow) => string; onOpen?: (r: IpdRow) => void; left?: boolean }) {
  return (
    <>
      <div className="hidden lg:block rounded-xl rounded-tl-none border border-[var(--color-border)] bg-[var(--color-surface)] overflow-hidden">
        <p className="px-4 pt-2.5 text-micro font-medium text-[var(--color-ink-400)]">{left ? "Discharged from the hospital" : TAB_META[tab].hint}</p>
        <Table list={list} onOpen={onOpen} left={left} />
      </div>
      <div className="lg:hidden rounded-xl rounded-tl-none border border-[var(--color-border)] bg-[var(--color-surface)] p-2 space-y-2">
        {list.map((r) => <MobileCard key={r.id} r={r} href={href?.(r)} left={left} />)}
      </div>
    </>
  );
}

/** The tab opened first: the first one that has patients. */
export const firstTab = (count: (t: IpdTab) => number): IpdTab => IPD_TABS.find((t) => count(t) > 0) ?? "Pre-op";

/* ── Overall: month calendar by admission (DOA) and discharge (DOD) ───── */
const MARKS: Record<string, MarkStyle> = {
  in: { label: "Admission", cell: "bg-sky-100 text-sky-700 hover:bg-sky-200", count: "text-sky-500", dot: "bg-sky-300" },
  out: { label: "Discharge (expected until discharged)", cell: "bg-slate-200/70 text-slate-600 hover:bg-slate-200", count: "text-slate-500", dot: "bg-slate-400" },
};
const dod = (r: IpdRow) => r.dischargedAt ?? r.expectedDischarge;

export function IpdClient({ rows, upcoming, canViewCounselling }: { rows: IpdRow[]; upcoming: UpcomingRow[]; canViewCounselling: boolean }) {
  const router = useRouter();
  const [card, setCard]               = useState<Card>("TODAY");
  const [pickedTab, setTab]           = useState<IpdTab | null>(null);
  // The card and tab come back as they were when returning from a patient (kept for this browser tab only)
  useEffect(() => {
    try {
      const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") as { card?: Card; tab?: IpdTab | null } | null;
      if (v?.card) setCard(v.card);
      if (v && v.tab !== undefined) setTab(v.tab);
    } catch { /* storage unavailable */ }
  }, []);
  // Saved only once a card or tab is clicked, so opening the page never overwrites what was kept
  const picked = useRef(false);
  useEffect(() => {
    if (!picked.current) return;
    try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ card, tab: pickedTab })); } catch { /* storage unavailable */ }
  }, [card, pickedTab]);
  const [search, setSearch]           = useState("");
  const [typeFilter, setTypeFilter]   = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dateFrom, setDateFrom]       = useState("");
  const [dateTo, setDateTo]           = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [month, setMonth]             = useState(() => startOfMonth(new Date()));
  const [calDay, setCalDay]           = useState<Date | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeFilter !== "ALL" && r.type !== typeFilter) return false;
      if (statusFilter !== "ALL" && (backFromAbort(r) ? "ADMITTED" : r.status) !== statusFilter) return false;
      const doa = format(new Date(r.admittedOn), "yyyy-MM-dd");
      if (dateFrom && doa < dateFrom) return false;
      if (dateTo && doa > dateTo) return false;
      if (q) {
        const hay = [r.patient.name, r.patient.udid, r.patient.uhid ?? "", r.surgery ?? "", r.typeOther ?? "", r.reason ?? "", r.fileNo ?? "", r.ward ?? "", r.doctor].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, search, typeFilter, statusFilter, dateFrom, dateTo]);

  // Today = everyone in the ward (patients in OT are in the OT list until they are shifted back), and those discharged who have not gone to the Patient Library yet
  const inHouse = useMemo(() => filtered.filter((r) => r.inIpd), [filtered]);
  // Discharged = every discharged patient, the latest first
  const dischargedList = useMemo(() => filtered.filter((r) => r.status === "DISCHARGED").sort((a, b) => (b.dischargedAt ?? "").localeCompare(a.dischargedAt ?? "")), [filtered]);
  const overallList = useMemo(() => {
    if (!calDay) return filtered.filter((r) => {
      const a = new Date(r.admittedOn); const d = r.dischargedAt ?? r.expectedDischarge;
      return isSameMonth(a, month) || (!!d && isSameMonth(new Date(d), month));
    });
    return filtered.filter((r) => {
      const d = r.dischargedAt ?? r.expectedDischarge;
      return isSameDay(new Date(r.admittedOn), calDay) || (!!d && isSameDay(new Date(d), calDay));
    });
  }, [filtered, calDay, month]);

  // Upcoming: counselling partially completed, not yet admitted (search filter only)
  const upcomingList = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return upcoming;
    return upcoming.filter((u) => [u.patient.name, u.patient.udid, u.patient.uhid ?? "", u.surgery ?? "", u.doctor].join(" ").toLowerCase().includes(q));
  }, [upcoming, search]);

  // Tabs under every card: Pre-op / Post-op / Conservative / Overall.
  // Upcoming patients are all waiting for surgery, so they are Pre-op.
  const left = card === "DISCHARGED";
  const cardList = card === "TODAY" ? inHouse : left ? dischargedList : overallList;
  const byTab = useMemo(() => Object.fromEntries(IPD_TABS.map((t) => [t, t === "Overall" ? cardList : cardList.filter((r) => tabOf(r) === t)])) as Record<IpdTab, IpdRow[]>, [cardList]);
  const upcomingByTab: Record<IpdTab, UpcomingRow[]> = { "Pre-op": upcomingList, "Post-op": [], "Conservative": [], "Overall": upcomingList };
  const tabCount = (t: IpdTab) => (card === "UPCOMING" ? upcomingByTab[t] : byTab[t]).length;
  // Selected tab; until one is picked, the first tab that has patients (as in Counselling). Discharged opens on everyone.
  const tab: IpdTab = pickedTab ?? (left ? "Overall" : undefined) ?? firstTab(tabCount);

  const filtersActive = !!(search || typeFilter !== "ALL" || statusFilter !== "ALL" || dateFrom || dateTo);
  const dateInputCls = "px-3 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent";
  const open = (r: IpdRow) => router.push(profileHref(r));
  const activeList = byTab[tab];

  const tabBar = <IpdTabBar tab={tab} count={tabCount} onTab={(t) => { picked.current = true; setTab(t); }} left={left} />;

  return (
    <div className="fade-in pb-24">
      {/* Page header */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[var(--color-primary-100)] flex items-center justify-center shrink-0">
            <BedDouble size={20} className="text-[var(--color-primary-700)]" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[var(--color-ink-900)]">IPD</h1>
            <p className="text-caption sm:text-xs text-[var(--color-ink-400)] mt-0.5">
              {rows.filter((r) => r.inIpd).length} in IPD · {format(new Date(), "d MMMM yyyy, EEEE")}
            </p>
          </div>
        </div>
        <button
          onClick={() => setShowFilters((v) => !v)}
          className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-label sm:text-sm font-medium transition-colors shrink-0
            ${showFilters
              ? "border-[var(--color-primary-400)] bg-[var(--color-primary-50)] text-[var(--color-primary-700)]"
              : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink-600)] hover:bg-[var(--color-surface-sunken)]"}`}
        >
          <Filter size={14} />
          Filters
          {filtersActive && <span className="w-2 h-2 rounded-full bg-[var(--color-primary-500)] absolute -top-0.5 -right-0.5" />}
        </button>
      </div>

      {/* Top cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <StatCard
          label="Today · in IPD" count={inHouse.length}
          icon={<Clock size={17} className="text-sky-600" />} accent="text-sky-700" iconBg="bg-sky-50"
          onClick={() => { picked.current = true; setCard("TODAY"); }} active={card === "TODAY"}
        />
        <StatCard
          label="Upcoming · counselling partial" count={upcomingList.length}
          icon={<CalendarDays size={17} className="text-amber-600" />} accent="text-amber-700" iconBg="bg-amber-50"
          onClick={() => { picked.current = true; setCard("UPCOMING"); }} active={card === "UPCOMING"}
        />
        <StatCard
          label="Discharged" count={dischargedList.length}
          icon={<LogOut size={17} className="text-emerald-600" />} accent="text-emerald-700" iconBg="bg-emerald-50"
          onClick={() => { picked.current = true; if (!left) setTab(null); setCard("DISCHARGED"); }} active={left}
        />
        <StatCard
          label="Overall · calendar" count={filtered.length}
          icon={<Layers size={17} className="text-[var(--color-primary-600)]" />} accent="text-[var(--color-primary-700)]" iconBg="bg-[var(--color-primary-50)]"
          onClick={() => { picked.current = true; setCard("OVERALL"); }} active={card === "OVERALL"}
        />
      </div>

      {/* Filter panel */}
      {showFilters && (
        <div className="flex flex-wrap gap-2 items-center mb-2 p-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-sunken)]">
          <div className="relative flex-1 min-w-40">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-400)] pointer-events-none" />
            <input
              type="text" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by patient, ID, surgery, ward, file no…"
              className="w-full pl-9 pr-4 py-2 text-sm rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--color-primary-400)] focus:border-transparent"
            />
          </div>
          <TealSelect
            value={typeFilter} onChange={setTypeFilter}
            options={[{ value: "ALL", label: "All Admission Types" }, ...Object.entries(ADMISSION_TYPE_LABEL).map(([value, label]) => ({ value, label }))]}
          />
          <TealSelect
            value={statusFilter} onChange={setStatusFilter}
            options={[{ value: "ALL", label: "All Statuses" }, ...Object.entries(IPD_STATUS_LABEL).map(([value, label]) => ({ value, label }))]}
          />
          <div className="flex items-center gap-1.5">
            <CalendarDays size={14} className="text-[var(--color-ink-400)]" />
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={dateInputCls} aria-label="Admitted from" />
            <span className="text-caption text-[var(--color-ink-400)]">to</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={dateInputCls} aria-label="Admitted to" />
          </div>
          {filtersActive && (
            <button
              onClick={() => { setSearch(""); setTypeFilter("ALL"); setStatusFilter("ALL"); setDateFrom(""); setDateTo(""); }}
              className="inline-flex items-center gap-1 text-caption sm:text-xs font-medium px-2.5 py-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-ink-500)] hover:bg-white transition-colors"
            >
              <X size={12} /> Reset
            </button>
          )}
        </div>
      )}

      {card === "OVERALL" ? (
        <PatientCalendar
          month={month} onMonth={(d) => { setMonth(d); setCalDay(null); }} selected={calDay} onSelect={setCalDay}
          marks={filtered.flatMap((r) => { const out = dod(r); return [{ date: r.admittedOn, kind: "in" }, ...(out ? [{ date: out, kind: "out" }] : [])]; })}
          styles={MARKS} title="Admitted or discharging"
          tabs={<div className="mb-2 border-b border-[var(--color-border)]">{tabBar}</div>}
          empty={filtersActive ? "No results match your filters" : tab !== "Overall" ? `No ${tab.toLowerCase()} patients on these dates` : "No patients on these dates"}
          patients={activeList.map((r) => ({
            id: r.id,
            row: <CalendarPatientRow patient={r.patient} middle={<SurgeryText r={r} />} date={<Dates r={r} />} onOpen={() => open(r)}
              right={r.status === "DISCHARGED" ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-micro sm:text-caption font-semibold text-slate-600">Discharged</span>
                : r.status === "IN_OT" ? <span className="rounded-full bg-violet-50 px-2 py-0.5 text-micro sm:text-caption font-semibold text-violet-700">In OT</span> : undefined} />,
          }))}
        />
      ) : (<>
      <p className="text-caption sm:text-xs text-[var(--color-ink-400)] mb-3 mt-2">
        {card === "UPCOMING"
          ? "Counselling partially completed, not yet admitted"
          : left ? `${dischargedList.length} discharged, latest first` : `${inHouse.length} in IPD`}
        {" · "}showing {tabCount(tab)}
      </p>

      {tabBar}

      {card === "UPCOMING" ? (
        <div className="[&>div]:rounded-tl-none">
          <UpcomingList list={upcomingByTab[tab]} canView={canViewCounselling} />
        </div>
      ) : (<>
      {activeList.length === 0 ? (
        <div className={`rounded-xl rounded-tl-none border border-[var(--color-border)] bg-[var(--color-surface)] flex flex-col items-center gap-3 py-16 text-center`}>
          <BedDouble size={36} className="text-[var(--color-ink-200)]" />
          <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-500)]">
            {rows.length === 0 ? "No admitted patients" : filtersActive ? "No results match your filters" : left ? (tab !== "Overall" ? `No discharged ${tab.toLowerCase()} patients` : "No discharged patients") : tab !== "Overall" ? `No ${tab.toLowerCase()} patients` + " in the hospital" : "No patients in the hospital"}
          </p>
          <p className="text-caption sm:text-xs text-[var(--color-ink-400)]">
            {rows.length === 0 ? "Save the Admit tab in the EMR Patient Disposition card, then Finalize & Sign the visit." : left ? "Patients appear here once they are discharged." : TAB_META[tab].hint}
          </p>
        </div>
      ) : (
        <IpdList list={activeList} tab={tab} href={(r) => profileHref(r)} onOpen={open} left={left} />
      )}
      </>)}
      </>)}
    </div>
  );
}
