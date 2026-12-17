import { requirePermission } from "@/lib/rbac";
import { getWeeklyAvailability, getHospitalsForDoctor, getCalendarData } from "../appointments/availability/actions";
import { AvailabilityClient } from "../appointments/availability/AvailabilityClient";
import { istTodayStr, toISTWall } from "@/lib/ist";
import { loadUsersLog } from "@/lib/activity-log";
import type { UsersLog } from "@/lib/activity-log-types";
import { ManagerClient } from "./ManagerClient";
import { getUsersLog } from "./actions";

/** The figures on the Users log card. */
function usersCard(log: UsersLog) {
  const active = new Set(log.rows.filter((r) => r.role !== "Automatic").map((r) => r.userId));
  return {
    usersCount: log.rows.length,
    activeUsers: log.users.filter((u) => active.has(u.id)).map((u) => ({ id: u.id, name: u.name, role: u.role })),
    roles: [...new Set(log.users.map((u) => u.role))],
    totalUsers: log.users.length,
  };
}

export default async function HospitalManagerPage() {
  const user = await requirePermission("manager.usersLog");

  // Current month in IST, not the server's timezone
  const today = istTodayStr();
  const [year, month] = today.split("-").map(Number);

  // Staff with the permission get the Users log; the schedule and the calendar log are the doctor's own
  if (user.role !== "DOCTOR") {
    const r = await getUsersLog(today);
    const log = "error" in r ? { rows: [], users: [] } : r;
    return <ManagerClient today={today} {...usersCard(log)} />;
  }

  const [weekly, hospitals, initialCalendarData, log] = await Promise.all([
    getWeeklyAvailability(),
    getHospitalsForDoctor(),
    getCalendarData(year, month),
    loadUsersLog(user.profileId, user.id, today),
  ]);

  // The small pictures on the top cards: the doctor's day by hour, and who was active
  const people = log.rows.filter((r) => r.role !== "Automatic");
  const mine = people.filter((r) => r.userId === user.id);
  const myHours = Array<number>(24).fill(0);
  for (const r of mine) myHours[toISTWall(new Date(r.at)).getHours()]++;

  return (
    <ManagerClient
      today={today}
      doctor={{ hospitals: hospitals.map((h) => h.name), myCount: mine.length, myHours }}
      {...usersCard(log)}
    >
      <AvailabilityClient
        weekly={weekly as any} // eslint-disable-line @typescript-eslint/no-explicit-any
        hospitals={hospitals}
        initialCalendarData={initialCalendarData}
        initialYear={year}
        initialMonth={month}
      />
    </ManagerClient>
  );
}
