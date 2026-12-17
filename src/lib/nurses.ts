// The nurses handling a patient: whoever made the nursing entries in the patient file (nurse notes,
// doses given, diet given, surgery checklist) or handed the patient over to OT. Doctors are left out.

/** The forms the names are read from. */
export const NURSING_KEYS = ["nurse", "treatment", "education", "checklist"];

/** A name without a title in front ("Sr. Mary" is "Mary"). */
export const bareName = (n: string): string => {
  const x = n.trim().replace(/\s+/g, " ");
  return x.replace(/^(?:(?:sr|sis|dr|mr|mrs|ms|sister|nurse|staff nurse)(?:\.\s*|\s+))+/i, "").trim() || x;
};

type Row = Record<string, unknown>;
const rowsOf = (x: unknown): Row[] => (Array.isArray(x) ? x.filter((r): r is Row => !!r && typeof r === "object") : []);

/** Every nurse once, the latest to make an entry first. */
export function nursesOf(forms: { key: string; data: string }[], doctors: string[]): string[] {
  const isDoctor = new Set(doctors.map((d) => bareName(d).toLowerCase()));
  const found = new Map<string, { name: string; at: string }>();
  const add = (by: unknown, at: unknown) => {
    if (typeof by !== "string" || !by.trim()) return;
    const name = bareName(by), id = name.toLowerCase(), when = typeof at === "string" ? at : "";
    if (isDoctor.has(id)) return;
    const had = found.get(id);
    if (!had || when > had.at) found.set(id, { name: had?.name ?? name, at: when });
  };
  for (const f of forms) {
    let d: Row;
    try { const x: unknown = JSON.parse(f.data); if (!x || typeof x !== "object") continue; d = x as Row; } catch { continue; }
    if (f.key === "nurse") for (const e of [...rowsOf(d.entries), ...rowsOf(d.log), ...rowsOf(d.checks)]) add(e.by, e.editedAt ?? e.at);
    if (f.key === "treatment") for (const e of rowsOf(d.log)) if (e.kind === "dose") add(e.by, e.at);
    if (f.key === "education") for (const e of rowsOf(d.log)) if (e.kind === "food") add(e.by, e.at);
    if (f.key === "checklist") {
      if (d.answers && typeof d.answers === "object") for (const e of rowsOf(Object.values(d.answers))) add(e.by, e.at);
      add(d.handedOverBy, "");
    }
  }
  return [...found.values()].sort((a, b) => b.at.localeCompare(a.at)).map((x) => x.name);
}
