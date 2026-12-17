/** A consent is locked only after Freeze is clicked (uploading the signed copy does not lock it); Unlock needs a password. */
export const isConsentLocked = (c: { signedFile?: unknown; frozen?: unknown }) => !!c.signedFile && !!c.frozen;

/** Titles of the consents without a signature. `stored` is a consents sheet, or its JSON; with none recorded, all of them. */
export function unsignedConsents(stored: unknown): string[] {
  let x = stored;
  if (typeof x === "string") { try { x = JSON.parse(x); } catch { x = null; } }
  const items = (x as { items?: unknown } | null)?.items;
  if (!Array.isArray(items) || !items.length) return ["all consents"];
  return (items as { title?: string; signed?: boolean; signedFile?: unknown }[]).filter((i) => i && !i.signed && !i.signedFile).map((i) => i.title?.trim() || "Consent");
}

export const unsignedText = (titles: string[]) => (titles.length ? `Consents not signed: ${titles.join(", ")}` : "");
