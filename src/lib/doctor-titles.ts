// Server-only: who did what is saved as a plain name, for doctors and staff alike.
// Before it is shown, the names of this hospital's doctors get their "Dr."; staff names stay as they are.
import { prisma } from "@/lib/prisma";
import { bareName, drName } from "@/lib/doctor-name";

const WHO_KEY = /^(by|me)$|By(Name)?$/;

/** A copy of the data with "Dr." before every doctor's name in a "by" field (by, frozenBy, fitByName, me...). */
export async function withDoctorTitles<T>(visitId: string, data: T): Promise<T> {
  const doctors = await prisma.doctor.findMany({
    where: { OR: [{ visits: { some: { id: visitId } } }, { hospitalLinks: { some: { hospital: { visits: { some: { id: visitId } } } } } }] },
    select: { name: true },
  });
  const names = new Set(doctors.map((d) => bareName(d.name).toLowerCase()));

  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    // Dates and decimals are values, not objects to look into
    if (!x || typeof x !== "object" || typeof (x as { toJSON?: unknown }).toJSON === "function") return x;
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [
      k, typeof v === "string" ? (WHO_KEY.test(k) && names.has(bareName(v).toLowerCase()) ? drName(v) : v) : walk(v),
    ]));
  };
  return walk(data) as T;
}
