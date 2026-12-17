import { cache } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import type { Role } from "@/lib/constants";
import { getUserPermissions } from "@/lib/role-permissions";

export type SessionUser = {
  id: string;
  name: string;
  username: string;
  role: Role;
  profileId: string;
  hospitalId?: string;
  doctorId?: string;
  permissions?: string[];
};

/**
 * Fetches fresh permissions from DB so role-manager changes apply immediately.
 * Each doctor configures roles for their own staff, so the set comes from the
 * account's doctor, falling back to the shared defaults.
 */
async function freshPermissions(userId: string, role: string): Promise<string[]> {
  return getUserPermissions(userId, role);
}

/**
 * Resolves the session user once per server request.
 *
 * requireUser() is called from the app layout and again from every page, action
 * and API route beneath it — 200+ call sites. Without this each call repeated
 * both the session decode and the permission query, so a single page render
 * issued the same DB round-trip several times over.
 *
 * React's cache() memoises for the lifetime of one request only, so permissions
 * are still re-read on every navigation and Role Manager changes still apply
 * immediately — exactly as before, just once instead of N times.
 */
const loadSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  if (!session?.user) return null;

  // Copy rather than mutate the session object, since this result is now shared.
  const user = { ...(session.user as unknown as SessionUser) };
  user.permissions = await freshPermissions(user.id, user.role);
  return user;
});

export async function requireUser(): Promise<SessionUser> {
  const user = await loadSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** Restricts a route to the Super Admin only (username in SETUP_ADMIN_USERNAME env var). */
export async function requireSuperAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  const adminUsername = process.env.SETUP_ADMIN_USERNAME ?? "developer";
  if (user.username !== adminUsername) redirect("/");
  return user;
}

/** Returns true for any role not built into the system (Receptionist, Nurse, etc.). */
export function isCustomRole(role: string): boolean {
  return !["DOCTOR", "HOSPITAL"].includes(role);
}

export async function requireRole(...roles: Role[]): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role === "DOCTOR" || roles.includes(user.role)) return user;
  // Custom roles are hospital-affiliated staff — pass through when HOSPITAL is an accepted role
  if (isCustomRole(user.role) && (roles as string[]).includes("HOSPITAL")) return user;
  redirect(homeFor(user));
}

/** True if the user holds the given permission (or is super-admin with "*"). */
export function userCan(user: SessionUser, permission: string): boolean {
  const perms = user.permissions ?? [];
  return perms.includes("*") || perms.includes(permission);
}

/** Redirects to the role's home page if the user lacks the given permission. */
export async function requirePermission(permission: string): Promise<SessionUser> {
  const user = await requireUser();
  if (userCan(user, permission)) return user;
  redirect(homeFor(user));
}

/** Throws (instead of redirecting) unless the user holds at least one of the permissions — for server actions. */
export async function requireAnyPermission(...permissions: string[]): Promise<SessionUser> {
  const user = await requireUser();
  if (permissions.some((p) => userCan(user, p))) return user;
  throw new Error("You do not have permission to do this.");
}

/**
 * Where to send a user who can't open the page they asked for: the first
 * module their permissions allow. Falls back to /dashboard, which shows a
 * no-access message instead of redirecting again, so this never loops.
 */
const HOME_CANDIDATES: [string, string][] = [
  ["/dashboard",    "dashboard.view"],
  ["/opd",          "opd.view"],
  ["/appointments", "appointments.view"],
  ["/follow-ups",   "followups.view"],
  ["/counselling",  "counselling.view"],
  ["/ipd",          "ipd.view"],
  ["/ot",           "ot.view"],
  ["/patients",     "patients.view"],
  ["/analytics",    "reports.view"],
  ["/hospital-manager", "manager.usersLog"],
  ["/settings",     "settings.view"],
];

export function homeFor(user: SessionUser): string {
  if (user.role === "REFRACTIONIST" && userCan(user, "opd.view")) return "/opd";
  return HOME_CANDIDATES.find(([, p]) => userCan(user, p))?.[0] ?? "/dashboard";
}

export function scopeDoctorId(user: SessionUser): string {
  if (user.role === "DOCTOR") return user.profileId;
  if (user.doctorId) return user.doctorId;
  throw new Error("No doctor scope resolvable for this user");
}

export function roleHome(role: Role): string {
  if (role === "DOCTOR") return "/dashboard";
  if (role === "HOSPITAL") return "/dashboard";
  if (role === "REFRACTIONIST") return "/opd";
  return "/dashboard";
}
