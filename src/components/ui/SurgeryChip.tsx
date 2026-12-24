import clsx from "clsx";

const NO_IMPLANT = /^(none|nil|na|-)$/i;

/**
 * The one surgery design used across the app, beside ComplaintChips and the diagnosis chip:
 * "RE Phacoemulsification with IOL • Topical", eye in bold. `tone="dark"` is for the teal
 * patient banners, where it is a heading without a box; `size="lg"` is for where the surgery is the heading. Printed documents
 * use SurgeryInline (plain text).
 */
export function SurgeryChip({ eye, surgery, anaesthesia, implant, tone = "light", size = "sm", className }: {
  eye?: string | null; surgery?: string | null; anaesthesia?: string | null; implant?: string | null;
  tone?: "light" | "dark"; size?: "sm" | "lg"; className?: string;
}) {
  const name = surgery?.trim();
  if (!name) return null;
  const imp = implant && !NO_IMPLANT.test(implant.trim()) ? implant.trim() : null;
  if (tone === "dark") {
    return (
      <span className={clsx("clinical-surgery-banner inline-block max-w-full text-left break-words", size === "lg" ? "text-lg sm:text-xl leading-snug" : "text-sm leading-snug", className)}>
        {eye && <><span className="clinical-surgery-banner-eye">{eye}</span>{" "}</>}
        {name}
        {(imp || anaesthesia?.trim()) && (
          <span className="clinical-surgery-banner-more">{imp && <> + {imp}</>}{anaesthesia?.trim() && <> • {anaesthesia.trim()}</>}</span>
        )}
      </span>
    );
  }
  return (
    <span className={clsx(
      "clinical-surgery-chip",
      "inline-block max-w-full border text-left break-words",
      size === "lg" ? "rounded-[18px] px-3.5 py-1 text-sm sm:text-base leading-snug" : "rounded-[13px] px-2.5 py-0.5 text-caption leading-[18px]",
      className,
    )}>
      {eye && <><span className="clinical-laterality">{eye}</span>{" "}</>}
      {name}
      {imp && <> + {imp}</>}
      {anaesthesia?.trim() && <> • {anaesthesia.trim()}</>}
    </span>
  );
}
