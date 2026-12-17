"use server";

import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { requireRole, scopeDoctorId } from "@/lib/rbac";
import { doctorManagesUser, doctorHospitalIds } from "@/lib/staff-scope";
import { revalidatePath } from "next/cache";
import bcrypt from "bcryptjs";
import { isEmailTaken, isMobileTaken } from "@/lib/uniqueness";

export async function createUser(formData: FormData): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");

  const username  = (formData.get("username") as string)?.trim();
  const password  = formData.get("password") as string;
  const userType  = (formData.get("userType") as string)?.trim().toUpperCase(); // HOSPITAL | RECEPTIONIST | REFRACTIONIST | STAFF
  const name      = (formData.get("name") as string)?.trim();
  const email     = (formData.get("email") as string)?.trim() || undefined;
  const mobile    = (formData.get("mobile") as string)?.trim() || null;
  const hospitalId= (formData.get("hospitalId") as string)?.trim() || null;
  const doctorId  = (formData.get("doctorId") as string)?.trim() || null;
  const active    = formData.get("active") !== "false";

  if (!username || !password || !userType || !name) {
    return { error: "All required fields must be filled." };
  }
  if (mobile && !/^\d{10}$/.test(mobile)) {
    return { error: "Mobile number must be exactly 10 digits." };
  }
  if (password.length < 6) {
    return { error: "Password must be at least 6 characters." };
  }

  // All non-doctor users need a hospital association
  if (!hospitalId) {
    return { error: "Hospital is required for this user type." };
  }

  if (hospitalId) {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId } });
    if (!hospital) return { error: "Selected hospital not found." };
  }

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return { error: "Username already taken." };

  if (email && await isEmailTaken(email)) return { error: "This email address is already registered to another account." };
  if (mobile && await isMobileTaken(mobile)) return { error: "This mobile number is already registered to another account." };

  const role = userType;

  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const user = await prisma.user.create({
      data: { username, passwordHash, role, email: email || null, active },
    });

    if (hospitalId) {
      await (prisma.hospitalStaff as any).create({
        data: { userId: user.id, hospitalId, name, mobile },
      });
    }
    // If HOSPITAL type with no hospitalId: standalone hospital-level account (no staff record)
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { error: `Failed to create user: ${msg}` };
  }

  const made = await prisma.user.findUnique({ where: { username }, select: { id: true } });
  await writeAudit(me.id, "User", made?.id ?? username, "USER_CREATED", { detail: `${name} (${username})` }, { moduleName: "Settings", hospitalId: hospitalId ?? undefined });
  revalidatePath("/users");
  revalidatePath("/settings");
  return {};
}

export async function updateUser(userId: string, formData: FormData): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");
  if (!(await doctorManagesUser(scopeDoctorId(me), userId))) return { error: "User not found." };

  const name = (formData.get("name") as string)?.trim();
  const email = (formData.get("email") as string)?.trim() || null;
  const mobile = (formData.get("mobile") as string)?.trim() || null;
  const newPassword = (formData.get("password") as string)?.trim() || null;
  const hospitalId = (formData.get("hospitalId") as string)?.trim() || undefined;
  const active = formData.get("active") === "true";

  if (!name) return { error: "Name is required." };
  if (hospitalId && !(await doctorHospitalIds(scopeDoctorId(me))).includes(hospitalId)) {
    return { error: "Choose one of your own hospitals." };
  }
  if (mobile && !/^\d{10}$/.test(mobile)) {
    return { error: "Mobile number must be exactly 10 digits." };
  }

  if (email && await isEmailTaken(email, { excludeUserId: userId }))
    return { error: "This email address is already registered to another account." };
  if (mobile && await isMobileTaken(mobile, { excludeUserId: userId }))
    return { error: "This mobile number is already registered to another account." };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      hospitalStaff: true,
      refractionist: true,
    },
  });
  if (!user) return { error: "User not found." };

  // Update User record
  const userUpdate: Record<string, unknown> = { email, active };
  if (newPassword) userUpdate.passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({ where: { id: userId }, data: userUpdate });

  // Update profile
  if ((user as any).hospitalStaff) {
    const resolvedHospitalId = hospitalId ?? (user as any).hospitalStaff.hospitalId;
    await (prisma.hospitalStaff as any).update({
      where: { userId },
      data: { name, mobile, hospitalId: resolvedHospitalId },
    });
  } else if ((user as any).refractionist) {
    const resolvedHospitalId = hospitalId ?? (user as any).refractionist.hospitalId;
    await (prisma.refractionist as any).update({
      where: { userId },
      data: { name, mobile, hospitalId: resolvedHospitalId },
    });
  }

  await writeAudit(me.id, "User", userId, "USER_UPDATED", { detail: [name, newPassword && "password changed"].filter(Boolean).join(" · ") }, { moduleName: "Settings" });
  revalidatePath("/users");
  return {};
}

export async function deleteUser(userId: string): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");
  if (!(await doctorManagesUser(scopeDoctorId(me), userId))) return { error: "User not found." };

  try {
    await prisma.hospitalStaff.deleteMany({ where: { userId } });
    await prisma.refractionist.deleteMany({ where: { userId } });
    // Remove audit log references so the RESTRICT FK doesn't block deletion
    await prisma.auditLog.deleteMany({ where: { userId } });
    await prisma.user.delete({ where: { id: userId } });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { error: `Failed to delete user: ${msg}` };
  }

  revalidatePath("/users");
  return {};
}

export async function toggleUserActive(userId: string, active: boolean): Promise<void> {
  const me = await requireRole("DOCTOR");
  if (!(await doctorManagesUser(scopeDoctorId(me), userId))) throw new Error("User not found.");
  await prisma.user.update({ where: { id: userId }, data: { active } });
  await writeAudit(me.id, "User", userId, active ? "USER_ON" : "USER_OFF", {}, { moduleName: "Settings" });
  revalidatePath("/users");
}

export async function validateUserFields(data: {
  username: string;
  email?: string;
  mobile?: string;
}): Promise<{ errors: Record<string, string> }> {
  await requireRole("DOCTOR");
  const errors: Record<string, string> = {};

  const taken = await prisma.user.findUnique({ where: { username: data.username }, select: { id: true } });
  if (taken) errors.username = "Username already taken.";

  if (data.email) {
    if (await isEmailTaken(data.email)) errors.email = "This email address is already registered to another account.";
  }
  if (data.mobile) {
    if (await isMobileTaken(data.mobile)) errors.mobile = "This mobile number is already registered to another account.";
  }

  return { errors };
}
