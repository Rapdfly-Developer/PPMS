import clsx from "clsx";

/** The nurses handling a patient: every name, small, wrapping under each other and never in the middle of one. */
export function NurseNames({ names, className }: { names: string[]; className?: string }) {
  return (
    <p className={clsx("text-micro sm:text-caption leading-snug text-balance text-[var(--color-ink-600)]", className)} title={names.length ? `Nursing care: ${names.join(", ")}` : undefined}>
      {names.length === 0 ? <span className="italic text-[var(--color-ink-300)]">No nurse yet</span>
        : names.map((n, i) => <span key={n}><span className="inline-block max-w-full break-words">{n}{i < names.length - 1 ? "," : ""}</span>{" "}</span>)}
    </p>
  );
}
