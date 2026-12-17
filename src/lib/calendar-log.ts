// Server only: records a doctor's calendar changes for the Manager's logs.
import { format } from "date-fns";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/rbac";
import { writeAudit } from "@/lib/audit";

/** One line in the log: what changed, with its day, time and hospital. */
export async function logCalendar(action: string, detail: string, hospitalId?: string | null) {
  const user = await requireRole("DOCTOR");
  await writeAudit(user.id, "Calendar", user.profileId, action, { detail }, { moduleName: "Calendar", hospitalId: hospitalId ?? undefined, userName: user.name });
}

export const hospitalLabel = async (id: string) => (await prisma.hospital.findUnique({ where: { id }, select: { name: true } }))?.name ?? "";

const time12 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
export const slotLabel = (s: { startTime: string; endTime: string }) => `${time12(s.startTime)} to ${time12(s.endTime)}`;

/** "yyyy-MM-dd" as "5 Dec 2026". */
export const dayLabel = (d: string) => format(new Date(`${d}T00:00:00`), "d MMM yyyy");
export const monthLabel = (year: number, month: number) => format(new Date(year, month - 1, 1), "MMMM yyyy");
export function daysLabel(dates: string[]) {
  const days = [...dates].sort();
  return days.length <= 3 ? days.map(dayLabel).join(", ") : `${days.length} days, ${dayLabel(days[0])} to ${dayLabel(days[days.length - 1])}`;
}
