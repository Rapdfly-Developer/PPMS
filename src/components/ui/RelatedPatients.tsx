"use client";

// Patients linked to this one, with what each is to them. One style for every patient banner
// (tone "dark") and for lists (tone "light"). A name opens that patient's profile.

import { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { UsersRound } from "lucide-react";
import type { RelatedPatient } from "@/lib/relations";

const TONE = {
  dark: {
    chip: "bg-white/10 ring-1 ring-white/20 text-white", link: "hover:bg-white/20 focus-visible:outline-white",
    relation: "text-teal-100/90", more: "text-white/75 hover:text-white", icon: "text-teal-200",
  },
  light: {
    chip: "bg-[var(--color-primary-50)] ring-1 ring-[var(--color-primary-100)] text-[var(--color-primary-800)]", link: "hover:bg-[var(--color-primary-100)] focus-visible:outline-[var(--color-primary-600)]",
    relation: "text-[var(--color-ink-500)]", more: "text-[var(--color-primary-700)] hover:underline", icon: "text-[var(--color-primary-600)]",
  },
};

export function RelatedPatients({ people, tone = "dark", canOpen = true, limit = 3, className = "" }: {
  people: RelatedPatient[] | undefined; tone?: keyof typeof TONE; canOpen?: boolean; limit?: number; className?: string;
}) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [all, setAll] = useState(false);
  if (!people?.length) return null;
  const t = TONE[tone];
  // The profile's Back returns here; a long chain of visits between relatives is cut to the page itself
  const here = `${pathname}${query ? `?${query}` : ""}`;
  const returnTo = encodeURIComponent(here.length > 600 ? pathname : here);
  const shown = all ? people : people.slice(0, limit);
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`} role="group" aria-label="Related patients">
      {shown.map((p) => {
        const body = (
          <>
            <UsersRound size={11} className={`shrink-0 ${t.icon}`} aria-hidden />
            <span className="truncate font-semibold">{p.name}</span>
            {p.relation && <span className={`shrink-0 ${t.relation}`}>{p.relation}</span>}
          </>
        );
        const cls = `inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-caption ${t.chip}`;
        const title = p.relation ? `Related patient: ${p.name} (${p.relation})` : `Related patient: ${p.name}`;
        return canOpen && p.udid ? (
          <Link key={p.id} href={`/patients/${p.udid}?returnTo=${returnTo}`} title={title} onClick={(e) => e.stopPropagation()}
            className={`${cls} ${t.link} transition-colors focus-visible:outline-2 focus-visible:outline-offset-2`}>{body}</Link>
        ) : <span key={p.id} title={title} className={cls}>{body}</span>;
      })}
      {people.length > limit && (
        <button type="button" aria-expanded={all} onClick={(e) => { e.stopPropagation(); setAll(!all); }} className={`text-caption font-semibold transition-colors ${t.more}`}>
          {all ? "Show less" : `${people.length - limit} more`}
        </button>
      )}
    </div>
  );
}
