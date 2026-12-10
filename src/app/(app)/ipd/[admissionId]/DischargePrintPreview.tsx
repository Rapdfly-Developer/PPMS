"use client";

// Print for the discharge summary: a preview of the A4 print (with the edits on
// screen, saved or not), and a Print button that prints exactly that preview.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import type { DischargeData } from "@/lib/ipd";
import { DischargeDocument, type DischargeHeader } from "./DischargeDocument";

const PREVIEW_ID = "dc-print-preview";

// While printing, only the preview prints, at full size
const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 10mm 0; }
  body.dc-printing > *:not(#${PREVIEW_ID}) { display: none !important; }
  body.dc-printing #${PREVIEW_ID} { position: static !important; display: block !important; background: none !important; padding: 0 !important; }
  body.dc-printing #${PREVIEW_ID} .dc-chrome { display: none !important; }
  body.dc-printing #${PREVIEW_ID} .dc-box { max-height: none !important; overflow: visible !important; box-shadow: none !important; border-radius: 0 !important; width: auto !important; }
  body.dc-printing #${PREVIEW_ID} .dc-scroll { overflow: visible !important; padding: 0 !important; background: none !important; }
  body.dc-printing #${PREVIEW_ID} .dc-fit { zoom: 1 !important; box-shadow: none !important; }
}`;

export function DischargePrintButton({ s, h, className }: { s: DischargeData; h: DischargeHeader; className: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}><Printer size={13} /> Print</button>
      {open && typeof document !== "undefined" && createPortal(<Preview s={s} h={h} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Preview({ s, h, onClose }: { s: DischargeData; h: DischargeHeader; onClose: () => void }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  // The A4 page (794px) shrinks to fit narrow screens; it prints at full size
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const fit = () => setZoom(Math.max(0.3, Math.min(1, (el.clientWidth - 32) / 794)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const done = () => document.body.classList.remove("dc-printing");
    document.addEventListener("keydown", onKey);
    window.addEventListener("afterprint", done);
    return () => { document.removeEventListener("keydown", onKey); window.removeEventListener("afterprint", done); done(); };
  }, [onClose]);
  const print = () => {
    document.body.classList.add("dc-printing");
    window.print();
  };
  return (
    <div id={PREVIEW_ID} className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3 sm:p-6" onClick={onClose}>
      <style>{PRINT_CSS}</style>
      <div className="dc-box flex max-h-full w-full max-w-[900px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="dc-chrome flex items-center justify-between gap-3 border-b border-[var(--color-border)] px-4 py-2.5">
          <p className="text-sm font-bold text-[var(--color-ink-900)]">Print preview · Discharge summary</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={print} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-primary-600)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--color-primary-700)]"><Printer size={13} /> Print</button>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-[var(--color-ink-400)] hover:bg-[var(--color-surface-sunken)]"><X size={16} /></button>
          </div>
        </div>
        <div ref={scroll} className="dc-scroll min-h-0 flex-1 overflow-auto bg-gray-100 p-4">
          <div className="dc-fit mx-auto w-fit bg-white shadow-md" style={{ zoom }}>
            <DischargeDocument s={s} h={h} />
          </div>
        </div>
      </div>
    </div>
  );
}
