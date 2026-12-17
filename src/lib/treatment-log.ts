// What the treatment chart's Administration history says when an order changes
// (dose ticks are logged on their own). Used on the server, so nothing is missed.
import type { DrugOrder, LogEntry } from "@/lib/ipd-forms";

export const drugLabel = (d: Pick<DrugOrder, "name"> & Partial<DrugOrder>) => [d.eye, d.name, d.dose, d.frequency].filter(Boolean).join(" ");

const FIELDS: [keyof DrugOrder, string][] = [
  ["name", "name"], ["dose", "dose"], ["route", "route"], ["eye", "eye"], ["frequency", "frequency"], ["start", "start date"], ["instructions", "instructions"],
];

/** One entry for every medicine added, stopped, resumed, changed or removed. `before` is null when the chart was not saved yet. */
export function drugChanges(before: DrugOrder[] | null, after: DrugOrder[], by: string, at: string, where = ""): LogEntry[] {
  const withIds = (list: DrugOrder[]) => list.map((d, i) => ({ ...d, id: d.id ?? `d${i}` }));
  const prev = before ? withIds(before) : null;
  const next = withIds(after);
  const tail = where ? ` ${where}` : "";
  const out: LogEntry[] = [];
  const add = (d: DrugOrder, action: string, text: string) => out.push({ at, by, text: text.slice(0, 2000), kind: "drug", meta: { drugId: d.id, action } });
  for (const d of next) {
    const p = prev?.find((x) => x.id === d.id);
    if (prev && !p) add(d, "add", `${drugLabel(d)} added${tail}`);
    const changed = p ? FIELDS.filter(([k]) => String(p[k] ?? "") !== String(d[k] ?? "")).map(([k, label]) => `${label} ${String(p[k] || "none")} to ${String(d[k] || "none")}`) : [];
    if (changed.length) add(d, "change", `${drugLabel(d)} changed: ${changed.join(", ")}${tail}`);
    if (d.stopped && !p?.stopped) add(d, "stop", `${drugLabel(d)} stopped${d.stoppedReason ? ` (reason: ${d.stoppedReason})` : ""}${tail}`);
    if (!d.stopped && p?.stopped) add(d, "resume", `${drugLabel(d)} resumed${tail}`);
  }
  for (const p of prev ?? []) if (!next.some((x) => x.id === p.id)) add(p, "remove", `${drugLabel(p)} removed${tail}`);
  return out;
}
