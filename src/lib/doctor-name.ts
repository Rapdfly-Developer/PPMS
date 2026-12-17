/** "Dr. Name": one prefix only, also when the saved name already has it. Empty stays empty. */
export const drName = (name: string | null | undefined): string => {
  const n = bareName(name);
  return n ? `Dr. ${n}` : "";
};

/** The name without a leading "Dr." (names that only start with those letters are left alone). */
export const bareName = (name: string | null | undefined): string => (name ?? "").trim().replace(/^dr(\.\s*|\s+)/i, "");
