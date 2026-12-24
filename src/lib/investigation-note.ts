/** Who may write the doctor's notes on an investigation, in every module that shows it. */
export const INV_NOTE_PERMS = ["emr.edit", "investigations.create", "investigations.edit", "ipd.edit"];

/** Who may see when the notes were edited: anyone who can open a page that shows them. */
export const INV_NOTE_VIEW_PERMS = [...INV_NOTE_PERMS, "investigations.view", "counselling.view", "ipd.view", "ot.view"];

/** One edit of the notes, for the time log. */
export type InvNoteEdit = { at: string; by: string };

/** Autosaves by the same person this close together are one edit. */
const SAME_EDIT_MS = 5 * 60_000;

type NoteAudit = { userId: string; by: string; timestamp: Date; oldValue: string | null; newValue: string | null };

const parse = (raw: string | null): unknown => {
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
};

/**
 * The time log, newest first, from the audit entries (oldest first).
 *
 * Entries with an old value are real edits. Earlier ones were also written each
 * time a card was only opened, so those count only when the text changed; the
 * ones from IPD did not keep the text, so they can't be told apart and are left out.
 */
export function noteEdits(entries: NoteAudit[]): InvNoteEdit[] {
  const edits: { userId: string; by: string; at: Date }[] = [];
  let text = "";
  let unsure = false;
  for (const e of entries) {
    const v = parse(e.newValue) as { doctorNotes?: unknown } | undefined;
    const next = typeof v?.doctorNotes === "string" ? v.doctorNotes.trim() : null;
    if (next === null) { unsure = true; continue; }
    const real = e.oldValue !== null || (next !== text && !unsure);
    text = next;
    unsure = false;
    if (!real) continue;
    const last = edits.at(-1);
    if (last && last.userId === e.userId && e.timestamp.getTime() - last.at.getTime() <= SAME_EDIT_MS) last.at = e.timestamp;
    else edits.push({ userId: e.userId, by: e.by, at: e.timestamp });
  }
  return edits.reverse().map((e) => ({ at: e.at.toISOString(), by: e.by }));
}
