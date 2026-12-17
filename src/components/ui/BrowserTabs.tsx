"use client";

import type { ReactNode } from "react";
import clsx from "clsx";

export interface BrowserTab {
  key: string;
  label: string;
  glyph: ReactNode;
  /** Colours of the icon box and the count pill while the tab is open. */
  icon: string;
  pill: string;
  /** Left out when the tab is not a list. */
  count?: number;
  hint?: string;
}

/** Browser-style tabs, as in Counselling; the open tab joins the card placed right below. */
export function BrowserTabs({ label, tabs, active, onSelect }: {
  label: string; tabs: BrowserTab[]; active: string; onSelect: (key: string) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex items-end gap-1 overflow-x-auto px-1 -mb-px relative z-[1] [scrollbar-width:none]">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button key={t.key} type="button" role="tab" aria-selected={on} title={t.hint} onClick={() => onSelect(t.key)}
            style={on ? undefined : { borderColor: "transparent" }}
            className={clsx(
              "shrink-0 inline-flex items-center gap-2 h-10 pl-3 pr-3.5 rounded-t-xl border border-b-0 text-xs font-semibold whitespace-nowrap transition-colors",
              on
                ? "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-ink-900)] shadow-[0_-1px_4px_rgba(15,23,42,0.05)]"
                : "bg-transparent text-[var(--color-ink-500)] hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-ink-700)]",
            )}>
            <span className={clsx("w-5 h-5 rounded-md flex items-center justify-center", on ? t.icon : "text-[var(--color-ink-400)]")}>{t.glyph}</span>
            {t.label}
            {t.count != null && <span className={clsx("rounded-full px-1.5 py-px text-micro font-bold tabular-nums", on ? t.pill : "bg-white/70 text-[var(--color-ink-500)]")}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
