import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { userCan, type SessionUser } from "@/lib/rbac";
import { patientRecordScope, visitRecordScope } from "@/lib/patient-access";
import { VIEWER_BEAT_MS, viewerPage, type ViewerPageKind } from "@/lib/viewer-pages";
import { drName } from "@/lib/doctor-name";
import { getStaffHospitalId } from "@/lib/booking-scope";

export interface Viewer { userId: string; name: string; role: string }

/** Two missed beats and a little more: the page was closed without saying so. */
const STALE_MS = VIEWER_BEAT_MS * 2 + 10_000;

const PERMISSION: Record<ViewerPageKind, string> = {
  ipd: "ipd.view", ot: "ot.view", counselling: "counselling.view", emr: "emr.view", profile: "patients.view", visits: "patients.view",
};

/** Names are only given to someone who may open that page for that patient. */
async function mayOpen(user: SessionUser, page: string): Promise<boolean> {
  const at = page.indexOf(":");
  const kind = page.slice(0, at), id = page.slice(at + 1);
  if (!Object.hasOwn(PERMISSION, kind) || !id || !userCan(user, PERMISSION[kind as ViewerPageKind])) return false;
  if (kind === "emr" || kind === "profile" || kind === "visits") {
    const scope = await patientRecordScope(user);
    return !!scope && (await prisma.patient.count({ where: { AND: [{ udid: id }, scope] } })) > 0;
  }
  const scope = await visitRecordScope(user);
  if (!scope) return false;
  if (kind === "counselling") return (await prisma.visit.count({ where: { AND: [{ id }, scope] } })) > 0;
  return (await prisma.ipdAdmission.count({ where: { id, visit: scope } })) > 0;
}

/** The people of this user's own hospitals: lists and settings are the same address for every clinic, so only these are named there. */
async function colleagues(user: SessionUser): Promise<Prisma.UserWhereInput> {
  const own = user.role === "DOCTOR"
    ? (await prisma.doctorHospitalLink.findMany({ where: { doctorId: user.profileId, active: true }, select: { hospitalId: true } })).map((l) => l.hospitalId)
    : [await getStaffHospitalId(user.id)].filter((h): h is string => !!h);
  const at = { hospitalId: { in: own } };
  return { OR: [{ doctor: { is: { hospitalLinks: { some: { ...at, active: true } } } } }, { hospitalStaff: { is: at } }, { refractionist: { is: at } }] };
}

/** Marks the page as open for this user and returns everyone else who has it open, or null when they may not open it. */
export async function viewPage(user: SessionUser, id: string, page: string): Promise<Viewer[] | null> {
  // A page every clinic has ("page:/opd"), never a patient's page under that name
  const shared = page.startsWith("page:/");
  if (shared && viewerPage(page.slice(5)) !== page) return null;
  const now = new Date();
  const stale = new Date(now.getTime() - STALE_MS);
  const renewed = await prisma.patientViewer.updateMany({ where: { id, page, userId: user.id }, data: { seenAt: now } });
  if (renewed.count === 0) {
    if (!shared && !(await mayOpen(user, page))) return null;
    await prisma.patientViewer.deleteMany({ where: { seenAt: { lt: stale } } });
    const name = user.role === "DOCTOR" ? drName(user.name) : user.name;
    await prisma.patientViewer.create({ data: { id, page, userId: user.id, name, role: user.role, openedAt: now, seenAt: now } });
  }
  // The same person in two tabs is listed once
  return prisma.patientViewer.findMany({
    where: { page, userId: { not: user.id }, seenAt: { gte: stale }, ...(shared ? { user: await colleagues(user) } : {}) },
    orderBy: { openedAt: "asc" },
    distinct: ["userId"],
    select: { userId: true, name: true, role: true },
  });
}

/** Does someone else have this page open right now? */
export async function openedByOthers(userId: string, page: string): Promise<boolean> {
  return (await prisma.patientViewer.count({ where: { page, userId: { not: userId }, seenAt: { gte: new Date(Date.now() - STALE_MS) } } })) > 0;
}

export async function leavePage(user: SessionUser, id: string): Promise<void> {
  await prisma.patientViewer.deleteMany({ where: { id, userId: user.id } });
}
