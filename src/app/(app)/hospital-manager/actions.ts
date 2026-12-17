"use server";

import { requirePermission, requireRole } from "@/lib/rbac";
import { getStaffHospitalId } from "@/lib/booking-scope";
import { loadHospitalLog, loadMyMonth, loadUsersLog } from "@/lib/activity-log";
import type { ActivityRow, UsersLog } from "@/lib/activity-log-types";

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

/** What everyone did on a day: in the doctor's practice, or at the staff member's hospital. */
export async function getUsersLog(day: string): Promise<UsersLog | { error: string }> {
  const user = await requirePermission("manager.usersLog");
  if (!isDay(day)) return { error: "Choose a valid date." };
  if (user.role !== "DOCTOR") {
    const hospitalId = await getStaffHospitalId(user.id);
    return hospitalId ? loadHospitalLog(hospitalId, day) : { error: "Your account is not linked to a hospital yet." };
  }
  return loadUsersLog(user.profileId, user.id, day);
}

/** What the signed-in doctor did on a day. */
export async function getMyLog(day: string): Promise<{ rows: ActivityRow[] } | { error: string }> {
  const user = await requireRole("DOCTOR");
  if (!isDay(day)) return { error: "Choose a valid date." };
  const { rows } = await loadUsersLog(user.profileId, user.id, day, true);
  return { rows };
}

/** How many activities the signed-in doctor has on each day of a month. */
export async function getMyMonth(year: number, month: number): Promise<Record<string, number>> {
  const user = await requireRole("DOCTOR");
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return {};
  return loadMyMonth(user.id, year, month);
}
