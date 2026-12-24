"use client";

// The Link patient icon among the buttons of every patient banner.

import { useState } from "react";
import { Link2 } from "lucide-react";
import type { RelatedPatient } from "@/lib/relations";
import { LinkPatientDialog } from "./LinkPatientDialog";

const ROUND = "grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-white/15 text-white ring-1 ring-white/25 transition-[background-color,color] duration-200 hover:bg-white hover:text-[#0A6C6C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white print:hidden";

export function LinkPatientButton({ patientId, name, people, className = ROUND, size = 13 }: {
  patientId: string; name: string; people: RelatedPatient[] | undefined;
  /** The look of the buttons it sits beside. */
  className?: string; size?: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true); }} title="Link patient" aria-label="Link patient" className={className}>
        <Link2 size={size} aria-hidden />
      </button>
      {open && <LinkPatientDialog patientId={patientId} patientName={name} people={people ?? []} onClose={() => setOpen(false)} />}
    </>
  );
}
