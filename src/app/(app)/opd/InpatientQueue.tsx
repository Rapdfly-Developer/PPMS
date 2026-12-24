"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BedDouble, Scissors } from "lucide-react";
import { firstTab, IPD_TABS, IpdList, IpdTabBar, profileHref, tabOf, type IpdRow, type IpdTab } from "@/app/(app)/ipd/IpdClient";
import { OtAbortedList, OtTodayList, otOfToday, otToday, useOtOrder, type OtRow } from "@/app/(app)/ot/OtClient";

/* IPD patients due for review today, and today's operations, shown like the lists of their own modules. */

function Heading({ title, total, href, link }: { title: string; total: number; href: string; link: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
      <h2 className="text-heading-sm sm:text-base font-semibold text-[var(--color-ink-900)]">
        {title}
        <span className="ml-2 text-label sm:text-sm font-normal text-[var(--color-ink-400)]">{total} total</span>
      </h2>
      <Link href={href} className="text-caption sm:text-xs font-semibold text-[var(--color-primary-600)] hover:underline whitespace-nowrap">{link} →</Link>
    </div>
  );
}

function Empty({ icon, title, text, tabbed }: { icon: ReactNode; title: string; text: string; tabbed?: boolean }) {
  return (
    <div className={`rounded-xl ${tabbed ? "rounded-tl-none" : ""} border border-[var(--color-border)] bg-[var(--color-surface)] flex flex-col items-center gap-3 py-16 text-center`}>
      {icon}
      <p className="text-label sm:text-sm font-semibold text-[var(--color-ink-500)]">{title}</p>
      <p className="text-caption sm:text-xs text-[var(--color-ink-400)]">{text}</p>
    </div>
  );
}

export function IpdQueue({ rows, canViewPatient }: { rows: IpdRow[]; canViewPatient: boolean }) {
  const router = useRouter();
  // The tab is kept in the address, so Back from a patient returns to it
  const picked = useSearchParams().get("list");
  const inTab = (t: IpdTab) => (t === "Overall" ? rows : rows.filter((r) => tabOf(r) === t));
  const count = (t: IpdTab) => inTab(t).length;
  const tab = IPD_TABS.find((t) => t === picked) ?? firstTab(count);
  const list = inTab(tab);
  const here = (t: IpdTab) => `/opd?tab=ipd&list=${t}`;
  const href = canViewPatient ? (r: IpdRow) => profileHref(r, here(tab)) : undefined;
  return (
    <div>
      <Heading title="Today's IPD" total={rows.length} href="/ipd" link="View all IPD" />
      <IpdTabBar tab={tab} count={count} onTab={(t) => window.history.replaceState(null, "", here(t))} />
      {list.length === 0
        ? <Empty tabbed icon={<BedDouble size={36} className="text-[var(--color-ink-200)]" />}
            title={tab === "Overall" || rows.length === 0 ? "No IPD reviews today" : `No ${tab.toLowerCase()} reviews today`} text="Patients appear here on the follow up review date given in their latest doctor's note." />
        : <IpdList list={list} tab={tab} href={href} onOpen={href && ((r) => router.push(href(r)))} />}
    </div>
  );
}

export function OtQueue({ rows, canArrange, canIpd, canViewPatient }: { rows: OtRow[]; canArrange: boolean; canIpd: boolean; canViewPatient: boolean }) {
  const router = useRouter();
  const { rows: moved, order } = useOtOrder(rows);
  const { inOt, aborted, due } = otOfToday(moved);
  // The order is shared with the OT module: patients in OT from another day keep their places in it
  const inPlace = (ids: string[]) => {
    const all = otToday(moved).inOt.map((r) => r.id);
    if (!ids.every((id) => all.includes(id))) return ids;
    const next = [...ids];
    return all.map((id) => (ids.includes(id) ? next.shift()! : id));
  };
  const shared = { move: (ids: string[]) => order.move(inPlace(ids)), save: (ids: string[]) => order.save(inPlace(ids)) };
  const back = encodeURIComponent("/opd?tab=ot");
  const open = (r: OtRow) => router.push(`/ot/${r.id}`);
  // Still in the ward: opens the patient file in IPD, as in the OT module
  const openWaiting = (r: OtRow) => router.push(canIpd ? `/ipd/${r.id}?returnTo=${back}` : `/patients/${r.patient.udid}?source=ot&returnTo=${back}`);
  return (
    <div>
      <Heading title="Today's OT" total={inOt.length + aborted.length + due.length} href="/ot" link="View all OT" />
      {(aborted.length === 0 || inOt.length + due.length > 0) && (
        <OtTodayList inOt={inOt} due={due} canArrange={canArrange} order={shared} onOpen={open} onOpenWaiting={canIpd || canViewPatient ? openWaiting : undefined}
          empty={<Empty icon={<Scissors size={36} className="text-[var(--color-ink-200)]" />} title="No operations today" text="Patients appear here on the day of their surgery." />} />
      )}
      {aborted.length > 0 && <div className="mt-6"><OtAbortedList list={aborted} onOpen={open} /></div>}
    </div>
  );
}
