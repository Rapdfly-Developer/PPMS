// Where an IPD patient was on each day (IST) of the stay, from the admission to
// the discharge, or to today while admitted.

import { istTodayStr } from "@/lib/ist";
import { wardTypeText } from "@/lib/ipd";

export interface StayDay {
  /** YYYY-MM-DD */
  key: string;
  /** Short: "Admitted", "OT", "Ward", "Post-op ward", "Discharged" (joined when a day has more than one). */
  place: string;
  /** The day in full, with the times that were recorded. */
  detail: string;
}

export interface StayInput {
  admittedOn: Date; dischargedAt: Date | null; status: string;
  ward: string | null; wardType: string | null; floor: string | null;
  shiftedToOtAt: Date | null; returnedFromOtAt: Date | null;
  otCase: { begunAt: Date | null; endedAt: Date | null; abortedAt: Date | null; shiftedToWardAt: Date | null; dischargedFromOt: boolean } | null;
}

const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const isMidnight = (d: Date) => (d.getTime() + 5.5 * 3600_000) % 86_400_000 === 0;

export function stayDays(a: StayInput, now: Date = new Date()): StayDay[] {
  const from = istTodayStr(a.admittedOn);
  const end = istTodayStr(a.dischargedAt ?? now);
  const to = end < from ? from : end;
  const c = a.otCase;
  const inOtNow = a.status === "IN_OT";
  const otIn = a.shiftedToOtAt ?? c?.begunAt ?? null;
  // Without a recorded return, the end of the operation (or the abort) is the last known time in OT
  const otOut = inOtNow ? null : c?.shiftedToWardAt ?? a.returnedFromOtAt ?? c?.endedAt ?? c?.abortedAt ?? otIn;
  const otFrom = otIn ? istTodayStr(otIn) : null;
  const otTo = otIn ? (inOtNow ? to : otOut ? istTodayStr(otOut) : otFrom) : null;
  const wardName = [a.ward && `Ward ${a.ward.replace(/^ward\s+/i, "")}`, wardTypeText(a.wardType), a.floor && `Floor ${a.floor.replace(/^floor\s+/i, "")}`].filter(Boolean).join(", ");
  const inWard = wardName ? ` (${wardName})` : "";
  const on = (d: Date | null | undefined, key: string): d is Date => !!d && istTodayStr(d) === key;

  const out: StayDay[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const key = new Date(t).toISOString().slice(0, 10);
    const first = key === from, last = !!a.dischargedAt && key === to;
    const inOt = !!otFrom && !!otTo && otFrom <= key && key <= otTo;
    const postOp = !!otTo && !inOtNow && key > otTo && !c?.abortedAt;
    const ward = postOp ? "Post-op ward" : "Ward";
    const place: string[] = [], detail: string[] = [];
    if (first) {
      place.push("Admitted");
      detail.push(`Admitted${isMidnight(a.admittedOn) ? "" : ` at ${time(a.admittedOn)}`}${inOt ? "" : `, in the ward${inWard}`}`);
    }
    if (inOt) {
      place.push("OT");
      detail.push(`In OT${on(a.shiftedToOtAt, key) ? ` from ${time(a.shiftedToOtAt)}` : ""}`);
      if (on(c?.begunAt, key)) detail.push(`Operation started ${time(c.begunAt)}`);
      if (on(c?.endedAt, key)) detail.push(`Operation ended ${time(c.endedAt)}`);
      if (on(c?.abortedAt, key)) detail.push(`Operation aborted ${time(c.abortedAt)}`);
      const back = c?.shiftedToWardAt ?? a.returnedFromOtAt;
      if (!inOtNow && !c?.dischargedFromOt && on(back, key)) detail.push(`Back to the ward ${time(back)}${inWard}`);
    } else if (!first) {
      if (!last) place.push(ward);
      detail.push(`In the ${postOp ? "post-op ward" : "ward"}${inWard}`);
    }
    if (last && a.dischargedAt) {
      place.push("Discharged");
      detail.push(`Discharged at ${time(a.dischargedAt)}`);
    }
    out.push({ key, place: place.join(", "), detail: detail.join(" · ") });
  }
  return out;
}
