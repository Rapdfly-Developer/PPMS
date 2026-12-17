"use server";

import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { requireAnyPermission, requireRole, scopeDoctorId } from "@/lib/rbac";
import { getStaffHospitalId } from "@/lib/booking-scope";
import { doctorManagesUser } from "@/lib/staff-scope";
import { revalidatePath } from "next/cache";
import { manualActivateLicense } from "@/lib/license";
import { generateLicenseKey } from "@/lib/license-key";
import { sendMail } from "@/lib/mailer";
import { auth } from "@/auth";
import { generateUniqueShortCode } from "@/lib/doctor-utils";
import { isEmailTaken, isMobileTaken } from "@/lib/uniqueness";
import { DELETION_GRACE_DAYS, findDependentUserIds } from "@/lib/account-deletion";
import { DELETION_REASONS } from "@/lib/account-deletion-reasons";

// ── Hospital settings (HOSPITAL role) ──────────────────────────────────────

export async function updateHospitalSettings(
  hospitalId: string,
  data: { contact?: string; address?: string; retentionYears?: number }
): Promise<{ error?: string }> {
  const user = await requireAnyPermission("settings.manage");
  if (user.role === "DOCTOR") return { error: "Forbidden." };

  const staffHospitalId = await getStaffHospitalId(user.id);
  if (!staffHospitalId || staffHospitalId !== hospitalId) return { error: "Forbidden." };

  await prisma.hospital.update({
    where: { id: hospitalId },
    data: {
      ...(data.contact !== undefined ? { contact: data.contact } : {}),
      ...(data.address !== undefined ? { address: data.address } : {}),
      ...(data.retentionYears !== undefined ? { retentionYears: data.retentionYears } : {}),
    },
  });

  await writeAudit(user.id, "Hospital", hospitalId, "HOSPITAL_UPDATED", {}, { moduleName: "Settings", hospitalId: hospitalId });
  revalidatePath("/settings");
  return {};
}

// ── Hospital management (DOCTOR role) ─────────────────────────────────────

export async function createHospitalWithUser(data: {
  name: string; shortCode: string; address: string; contact: string; email: string;
  username: string; password: string; staffName: string; mobile: string; adminEmail: string;
}): Promise<{ error?: string; id?: string }> {
  const authUser = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: authUser.id }, select: { id: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const shortCode = data.shortCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

  if (!data.name.trim())                                    return { error: "Hospital name is required." };
  if (shortCode.length < 2 || shortCode.length > 8)        return { error: "Short code must be 2–8 characters." };
  if (!data.contact.trim())                                 return { error: "Hospital contact number is required." };
  if (!/^\d{10}$/.test(data.contact.trim()))               return { error: "Hospital contact must be a 10-digit number." };
  if (!data.email.trim())                                   return { error: "Hospital email is required." };
  if (!emailRe.test(data.email.trim()))                    return { error: "Enter a valid hospital email address." };
  if (!data.address.trim())                                 return { error: "Hospital address is required." };
  if (!data.staffName.trim())                               return { error: "Contact person name is required." };
  if (!data.username.trim())                                return { error: "Username is required." };
  if (!/^[a-z0-9._-]{3,}$/.test(data.username.trim()))   return { error: "Username must be ≥3 characters (a–z, 0–9, . _ - only)." };
  if (data.password.length < 6)                            return { error: "Password must be at least 6 characters." };
  if (!data.mobile.trim())                                  return { error: "Admin mobile number is required." };
  if (!/^\d{10}$/.test(data.mobile.trim()))               return { error: "Admin mobile must be a 10-digit number." };
  if (!data.adminEmail.trim())                              return { error: "Admin email is required." };
  if (!emailRe.test(data.adminEmail.trim()))               return { error: "Enter a valid admin email address." };

  const existing = await prisma.user.findUnique({ where: { username: data.username.trim() } });
  if (existing) return { error: "Username already taken." };

  if (await isEmailTaken(data.adminEmail.trim())) return { error: "This email address is already registered to another account." };
  if (await isMobileTaken(data.mobile.trim())) return { error: "This mobile number is already registered to another account." };

  const bcrypt = await import("bcryptjs");
  const passwordHash = await bcrypt.hash(data.password, 10);

  try {
    const hospital = await prisma.hospital.create({
      data: {
        name: data.name.trim(), shortCode,
        email: data.email.trim(), address: data.address.trim(), contact: data.contact.trim(),
      },
    });
    await prisma.doctorHospitalLink.create({ data: { doctorId: doctor.id, hospitalId: hospital.id } });

    const user = await prisma.user.create({
      data: { username: data.username.trim(), passwordHash, role: "HOSPITAL", email: data.adminEmail.trim(), active: true },
    });
    await (prisma.hospitalStaff as any).create({
      data: { userId: user.id, hospitalId: hospital.id, name: data.staffName.trim(), mobile: data.mobile.trim() },
    });

    // No per-hospital license: the hospital is covered by the doctor's license.
    // Ensure the doctor has one (30-day trial) if they don't yet.
    const hasLicense = await prisma.tenantLicense.findUnique({ where: { doctorId: doctor.id } });
    if (!hasLicense) {
      const trialEndsAt = new Date();
      trialEndsAt.setDate(trialEndsAt.getDate() + 30);
      await prisma.tenantLicense.create({ data: { doctorId: doctor.id, trialEndsAt } });
    }

    revalidatePath("/settings");
    return { id: hospital.id };
  } catch (e: any) {
    if (e?.code === "P2002") return { error: "Short code or username already taken." };
    return { error: "Could not create hospital." };
  }
}

// ── Hospital CRUD (DOCTOR role) ───────────────────────────────────────────

export async function updateHospital(
  hospitalId: string,
  data: {
    name?: string; shortCode?: string; address?: string; contact?: string;
    email?: string; website?: string; hospitalType?: string; registrationNo?: string;
    establishedYear?: string; totalBeds?: string;
  }
): Promise<{ error?: string }> {
  const authUser = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: authUser.id }, select: { id: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  const link = await prisma.doctorHospitalLink.findUnique({
    where: { doctorId_hospitalId: { doctorId: doctor.id, hospitalId } },
  });
  if (!link) return { error: "Hospital not linked to this doctor." };

  if (data.name !== undefined && !data.name.trim()) return { error: "Hospital name is required." };

  const shortCode = data.shortCode?.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (shortCode && (shortCode.length < 2 || shortCode.length > 8)) return { error: "Short code must be 2–8 characters." };

  const contact = data.contact?.trim();
  if (contact && !/^\d{10}$/.test(contact)) return { error: "Phone number must be 10 digits." };

  const email = data.email?.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };

  const yearStr = data.establishedYear?.trim();
  let establishedYear: number | null | undefined = yearStr === undefined ? undefined : null;
  if (yearStr) {
    const y = Number(yearStr);
    if (!/^\d{4}$/.test(yearStr) || y < 1800 || y > new Date().getFullYear()) {
      return { error: "Established year must be a valid 4-digit year." };
    }
    establishedYear = y;
  }

  const bedsStr = data.totalBeds?.trim();
  let totalBeds: number | null | undefined = bedsStr === undefined ? undefined : null;
  if (bedsStr) {
    if (!/^\d+$/.test(bedsStr)) return { error: "Total beds must be a whole number." };
    totalBeds = Number(bedsStr);
  }

  const optText = (v?: string) => (v === undefined ? undefined : v.trim() || null);

  try {
    await prisma.hospital.update({
      where: { id: hospitalId },
      data: {
        ...(data.name?.trim() ? { name: data.name.trim() } : {}),
        ...(shortCode ? { shortCode } : {}),
        ...(data.address !== undefined ? { address: data.address.trim() || null } : {}),
        ...(contact !== undefined ? { contact: contact || null } : {}),
        email:           optText(data.email),
        website:         optText(data.website),
        hospitalType:    optText(data.hospitalType),
        registrationNo:  optText(data.registrationNo),
        establishedYear,
        totalBeds,
      },
    });
  } catch (e: any) {
    if (e?.code === "P2002") return { error: "Short code already taken." };
    return { error: "Could not update hospital." };
  }

  await writeAudit(authUser.id, "Hospital", hospitalId, "HOSPITAL_UPDATED", {}, { moduleName: "Settings", hospitalId: hospitalId });
  revalidatePath("/settings");
  return {};
}

export async function saveHospitalLogo(
  hospitalId: string,
  logoUrl: string
): Promise<{ error?: string }> {
  const authUser = await requireAnyPermission("settings.manage");

  if (authUser.role !== "DOCTOR") {
    // Staff: verify they belong to this hospital
    const staffHospitalId = await getStaffHospitalId(authUser.id);
    if (!staffHospitalId || staffHospitalId !== hospitalId) return { error: "Access denied." };
  } else {
    // DOCTOR: verify the hospital is linked
    const doctor = await prisma.doctor.findUnique({ where: { userId: authUser.id }, select: { id: true } });
    if (!doctor) return { error: "Doctor profile not found." };
    const link = await prisma.doctorHospitalLink.findUnique({
      where: { doctorId_hospitalId: { doctorId: doctor.id, hospitalId } },
    });
    if (!link) return { error: "Hospital not linked to this doctor." };
  }

  await prisma.hospital.update({ where: { id: hospitalId }, data: { logoUrl } });
  await writeAudit(authUser.id, "Hospital", hospitalId, "HOSPITAL_LOGO_CHANGED", {}, { moduleName: "Settings", hospitalId: hospitalId });
  revalidatePath("/settings");
  return {};
}

export async function toggleHospitalLink(
  hospitalId: string,
  active: boolean
): Promise<{ error?: string }> {
  const authUser = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: authUser.id }, select: { id: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  await prisma.doctorHospitalLink.update({
    where: { doctorId_hospitalId: { doctorId: doctor.id, hospitalId } },
    data: { active },
  });

  await writeAudit(authUser.id, "Hospital", hospitalId, active ? "HOSPITAL_ON" : "HOSPITAL_OFF", {}, { moduleName: "Settings", hospitalId });
  revalidatePath("/settings");
  return {};
}

// ── User CRUD (DOCTOR role) ───────────────────────────────────────────────

export async function updateUser(
  userId: string,
  data: { name?: string; email?: string; mobile?: string; newPassword?: string }
): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { hospitalStaff: true, refractionist: true },
  });
  if (!user) return { error: "User not found." };

  const bcrypt = await import("bcryptjs");

  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.email !== undefined ? { email: data.email.trim() || null } : {}),
        ...(data.newPassword ? { passwordHash: await bcrypt.hash(data.newPassword, 10) } : {}),
      },
    });

    if (data.name?.trim()) {
      if (user.hospitalStaff) {
        await prisma.hospitalStaff.update({
          where: { userId },
          data: {
            name: data.name.trim(),
            ...(data.mobile !== undefined ? { mobile: data.mobile.trim() || null } : {}),
          },
        });
      } else if (user.refractionist) {
        await (prisma.refractionist as any).update({
          where: { userId },
          data: {
            name: data.name.trim(),
            ...(data.mobile !== undefined ? { mobile: data.mobile.trim() || null } : {}),
          },
        });
      }
    }
  } catch {
    return { error: "Could not update user." };
  }

  await writeAudit(me.id, "User", userId, "USER_UPDATED", { detail: [user.username, data.newPassword && "password changed"].filter(Boolean).join(" · ") }, { moduleName: "Settings" });
  revalidatePath("/settings");
  return {};
}

export async function deleteUser(userId: string): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");
  if (!(await doctorManagesUser(scopeDoctorId(me), userId))) return { error: "User not found." };

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, username: true } });
  if (!user) return { error: "User not found." };
  if (user.role === "DOCTOR") return { error: "Cannot delete a doctor account." };

  try {
    await prisma.user.delete({ where: { id: userId } });
  } catch {
    return { error: "Could not delete user." };
  }

  await writeAudit(me.id, "User", userId, "USER_DELETED", { detail: user.username }, { moduleName: "Settings" });
  revalidatePath("/settings");
  return {};
}

export async function toggleUserActive(userId: string, active: boolean): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");
  if (!(await doctorManagesUser(scopeDoctorId(me), userId))) return { error: "User not found." };

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, username: true } });
  if (!user) return { error: "User not found." };
  if (user.role === "DOCTOR") return { error: "Cannot deactivate a doctor account." };

  await prisma.user.update({ where: { id: userId }, data: { active } });
  await writeAudit(me.id, "User", userId, active ? "USER_ON" : "USER_OFF", { detail: user.username }, { moduleName: "Settings" });
  revalidatePath("/settings");
  return {};
}

// ── Doctor profile (DOCTOR role) ───────────────────────────────────────────

export async function saveAppointmentSettings(data: {
  slotMins: string; bufferMins: string; maxPerDay: string;
  allowOnline: boolean; autoConfirm: boolean; allowWalkIn: boolean;
}): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  if (!["10", "15", "20", "30", "45", "60"].includes(data.slotMins)) return { error: "Choose a valid slot duration." };

  const optInt = (v: string, label: string, max: number): { value: number | null; error?: string } => {
    const s = v.trim();
    if (!s) return { value: null };
    if (!/^\d+$/.test(s) || Number(s) > max) return { value: null, error: `${label} must be a whole number up to ${max}.` };
    return { value: Number(s) };
  };
  const buffer = optInt(data.bufferMins, "Buffer time", 120);
  if (buffer.error) return { error: buffer.error };
  const maxPerDay = optInt(data.maxPerDay, "Max appointments per day", 500);
  if (maxPerDay.error) return { error: maxPerDay.error };

  await prisma.doctor.update({
    where: { id: doctor.id },
    data: {
      appointmentSettings: {
        slotMins:    Number(data.slotMins),
        bufferMins:  buffer.value,
        maxPerDay:   maxPerDay.value,
        allowOnline: !!data.allowOnline,
        autoConfirm: !!data.autoConfirm,
        allowWalkIn: !!data.allowWalkIn,
      },
    },
  });
  await writeAudit(user.id, "Doctor", doctor.id, "APPOINTMENT_SETTINGS", {}, { moduleName: "Settings" });
  revalidatePath("/settings");
  return {};
}

const NOTIFICATION_KEYS = [
  "apptConfirmed", "apptCancelled", "apptReminder",
  "patientReg", "testResults", "surgeryReminder",
  "smsAlerts", "emailAlerts", "pushAlerts",
  "dailyDigest", "weeklyReport",
] as const;

export async function saveNotificationSettings(
  data: Record<string, boolean>
): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  const clean = Object.fromEntries(NOTIFICATION_KEYS.map((k) => [k, data[k] === true]));
  await prisma.doctor.update({ where: { id: doctor.id }, data: { notificationSettings: clean } });
  await writeAudit(user.id, "Doctor", doctor.id, "NOTIFICATION_SETTINGS", {}, { moduleName: "Settings" });
  revalidatePath("/settings");
  return {};
}

export async function saveDoctorProfile(
  data: {
    name?: string; specialty?: string; contact?: string; credentials?: string;
    email?: string; experience?: string; medicalRegNumber?: string; qualifications?: string; signatureUrl?: string;
  }
): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: user.id }, select: { id: true, name: true, shortCode: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  const name = data.name?.trim() || undefined;
  if (name !== undefined && name.length < 2) {
    return { error: "Name must be at least 2 characters." };
  }

  // Uniqueness checks (skip empty values)
  if (data.email?.trim()) {
    if (await isEmailTaken(data.email.trim(), { excludeDoctorId: doctor.id, excludeUserId: user.id }))
      return { error: "This email address is already registered to another account." };
  }
  if (data.contact?.trim()) {
    if (await isMobileTaken(data.contact.trim(), { excludeDoctorId: doctor.id, excludeUserId: user.id }))
      return { error: "This mobile number is already registered to another account." };
  }

  // Auto-assign short code if doctor doesn't have one yet
  const autoShortCode = !doctor.shortCode
    ? await generateUniqueShortCode(name ?? doctor.name)
    : undefined;

  try {
    await prisma.doctor.update({
      where: { id: doctor.id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(autoShortCode ? { shortCode: autoShortCode } : {}),
        ...(data.specialty !== undefined ? { specialty: data.specialty } : {}),
        ...(data.contact !== undefined ? { contact: data.contact } : {}),
        ...(data.credentials !== undefined ? { credentials: data.credentials } : {}),
        ...(data.email !== undefined ? { email: data.email } : {}),
        ...(data.experience !== undefined ? { experience: data.experience } : {}),
        ...(data.medicalRegNumber !== undefined ? { medicalRegNumber: data.medicalRegNumber } : {}),
        ...(data.qualifications !== undefined ? { qualifications: data.qualifications } : {}),
        ...(data.signatureUrl !== undefined ? { signatureUrl: data.signatureUrl } : {}),
      },
    });
  } catch (e: any) {
    if (e?.code === "P2002") return { error: "That short code is already taken by another doctor." };
    return { error: "Could not save profile." };
  }

  await writeAudit(user.id, "Doctor", doctor.id, "PROFILE_UPDATED", {}, { moduleName: "Settings" });
  revalidatePath("/settings");
  return {};
}

// ── List all assignable roles for user creation ───────────────────────────

export async function getAssignableRoles(): Promise<{ name: string; label: string; color: string }[]> {
  await requireRole("DOCTOR");
  const roles = await prisma.role.findMany({
    where: { name: { not: "DOCTOR" }, isActive: true },
    orderBy: { createdAt: "asc" },
    select: { name: true, label: true, color: true },
  });
  return roles;
}

// ── Create user directly (DOCTOR role) ────────────────────────────────────

export async function createUserDirect(data: {
  name: string; username: string; password: string;
  role: string; hospitalId: string; mobile?: string;
}): Promise<{ error?: string }> {
  const me = await requireRole("DOCTOR");

  if (!data.name.trim() || !data.username.trim()) return { error: "Name and username are required." };
  if (data.password.length < 6) return { error: "Password must be at least 6 characters." };
  if (data.mobile && !/^\d{10}$/.test(data.mobile)) return { error: "Mobile must be 10 digits." };

  const existing = await prisma.user.findUnique({ where: { username: data.username.trim() } });
  if (existing) return { error: `Username "${data.username}" is already taken.` };

  if (data.mobile && await isMobileTaken(data.mobile)) return { error: "This mobile number is already registered to another account." };

  const hospital = await prisma.hospital.findUnique({ where: { id: data.hospitalId } });
  if (!hospital) return { error: "Hospital not found." };

  const bcrypt = await import("bcryptjs");
  const passwordHash = await bcrypt.hash(data.password, 10);

  const user = await prisma.user.create({
    data: { username: data.username.trim(), passwordHash, role: data.role as any, active: true },
  });

  await (prisma.hospitalStaff as any).create({
    data: { userId: user.id, hospitalId: data.hospitalId, name: data.name.trim(), mobile: data.mobile?.trim() || null },
  });

  await writeAudit(me.id, "User", user.id, "USER_CREATED", { detail: user.username }, { moduleName: "Settings", hospitalId: data.hospitalId });
  revalidatePath("/settings");
  return {};
}

// ── ChipOption management (DOCTOR role) ────────────────────────────────────

async function getDoctorId(userId: string) {
  const d = await prisma.doctor.findUnique({ where: { userId }, select: { id: true } });
  return d?.id ?? null;
}

export async function addChipOption(
  hospitalId: string,
  category: string,
  value: string
): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");
  const doctorId = await getDoctorId(user.id);
  if (!doctorId) return { error: "Doctor profile not found." };

  const link = await prisma.doctorHospitalLink.findUnique({
    where: { doctorId_hospitalId: { doctorId, hospitalId } },
  });
  if (!link) return { error: "Not linked to this hospital." };

  const label = value.trim();
  if (!label) return { error: "Value cannot be empty." };

  try {
    await prisma.chipOption.upsert({
      where: { category_value_hospitalId: { category, value: label, hospitalId } },
      create: { category, value: label, label, hospitalId, active: true },
      update: { active: true },
    });
  } catch {
    return { error: "Could not add option." };
  }

  revalidatePath("/settings/chips");
  return {};
}

export async function removeChipOption(id: string): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");
  const doctorId = await getDoctorId(user.id);
  if (!doctorId) return { error: "Doctor profile not found." };

  const chip = await prisma.chipOption.findUnique({ where: { id } });
  if (!chip) return { error: "Not found." };

  // Verify doctor is linked to this hospital
  if (chip.hospitalId) {
    const link = await prisma.doctorHospitalLink.findUnique({
      where: { doctorId_hospitalId: { doctorId, hospitalId: chip.hospitalId } },
    });
    if (!link) return { error: "Forbidden." };
  }

  await prisma.chipOption.delete({ where: { id } });
  revalidatePath("/settings/chips");
  return {};
}

// ── Export helpers (DOCTOR role) ──────────────────────────────────────────

export async function getDoctorsByHospital(hospitalId: string): Promise<{ id: string; name: string }[]> {
  await requireRole("DOCTOR");
  const links = await prisma.doctorHospitalLink.findMany({
    where: { hospitalId, active: true },
    select: { doctor: { select: { id: true, name: true } } },
    orderBy: { doctor: { name: "asc" } },
  });
  return links.map((l) => ({ id: l.doctor.id, name: l.doctor.name }));
}

export async function exportPatients(filters: {
  hospitalId: string;
  category?: string;
  sex?: string;
  ageMin?: number;
  ageMax?: number;
  fromDate?: string;
  toDate?: string;
  format: "CSV" | "Excel" | "PDF";
}): Promise<{ error?: string; data?: { name: string; udid: string; uhid: string; age: number; sex: string; mobile: string; category: string; registeredAt: string }[] }> {
  await requireRole("DOCTOR");

  const where: any = filters.hospitalId ? { registeredAtId: filters.hospitalId } : {};
  if (filters.category) where.category = filters.category;
  if (filters.sex)      where.sex = filters.sex;
  if (filters.ageMin !== undefined || filters.ageMax !== undefined) {
    where.age = {};
    if (filters.ageMin !== undefined) where.age.gte = filters.ageMin;
    if (filters.ageMax !== undefined) where.age.lte = filters.ageMax;
  }
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {};
    if (filters.fromDate) where.createdAt.gte = new Date(filters.fromDate);
    if (filters.toDate)   where.createdAt.lte = new Date(filters.toDate + "T23:59:59");
  }

  const patients = await prisma.patient.findMany({
    where,
    select: { name: true, udid: true, uhid: true, age: true, sex: true, mobile: true, category: true, createdAt: true },
    orderBy: { name: "asc" },
  });

  return {
    data: patients.map((p) => ({
      name: p.name, udid: p.udid ?? "", uhid: p.uhid ?? "", age: p.age, sex: p.sex,
      mobile: p.mobile, category: p.category,
      registeredAt: p.createdAt.toISOString(),
    })),
  };
}

// ── License management (DOCTOR role only) ─────────────────────────────────

// The DOCTOR is the licensee: one license covers all their hospitals.
export async function getHospitalsWithLicense(): Promise<{
  id: string; name: string;
  license: {
    status: string; plan: string | null;
    licenseKeyMasked: string | null;
    subscriptionStartsAt: string | null;
    subscriptionEndsAt: string | null; trialEndsAt: string | null;
    remainingDays: number;
    paymentStatus: string;
  } | null;
}[]> {
  const authUser = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({
    where: { userId: authUser.id },
    select: { id: true, name: true, license: true },
  });
  if (!doctor) return [];

  const lic = doctor.license;
  if (!lic) return [{ id: doctor.id, name: `Dr. ${doctor.name}, all hospitals`, license: null }];

  const now = new Date();
  let status = "TRIAL_ACTIVE";
  if (lic.subscriptionEndsAt && lic.subscriptionEndsAt > now) status = "SUBSCRIBED";
  else if (lic.subscriptionEndsAt && lic.subscriptionEndsAt <= now) status = "SUBSCRIPTION_EXPIRED";
  else if (lic.trialEndsAt && lic.trialEndsAt <= now) status = "TRIAL_EXPIRED";

  const expiresAt = lic.subscriptionEndsAt ?? lic.trialEndsAt;
  const remainingDays = expiresAt && expiresAt > now
    ? Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000)
    : 0;

  // Mask all but the first two groups: PPMS-XXXX-****-****-****
  const licenseKeyMasked = lic.licenseKey
    ? lic.licenseKey.split("-").map((p, i) => (i < 2 ? p : "****")).join("-")
    : null;

  return [{
    id: doctor.id,
    name: `Dr. ${doctor.name}, all hospitals`,
    license: {
      status,
      plan: lic.plan,
      licenseKeyMasked,
      subscriptionStartsAt: lic.subscriptionStartsAt?.toISOString() ?? null,
      subscriptionEndsAt: lic.subscriptionEndsAt?.toISOString() ?? null,
      trialEndsAt: lic.trialEndsAt?.toISOString() ?? null,
      remainingDays,
      paymentStatus: lic.paymentStatus,
    },
  }];
}

export type LicenseFullData = {
  doctorId: string;
  doctorName: string;
  doctorEmail: string | null;
  doctorContact: string | null;
  primaryHospital: string | null;
  shortId: string;
  status: "SUBSCRIBED" | "TRIAL_ACTIVE" | "TRIAL_EXPIRED" | "SUBSCRIPTION_EXPIRED" | "NO_LICENSE";
  plan: string | null;
  licenseKeyMasked: string | null;
  subscriptionStartsAt: string | null;
  subscriptionEndsAt: string | null;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  remainingDays: number;
  paymentStatus: string;
  deviceName: string | null;
  lastVerifiedAt: string | null;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  isActive: boolean;
  isFirstPayment: boolean;
  autopayStatus: string | null;
  autopayPlan: string | null;
  autopayNextChargeAt: string | null;
  lastPaymentAmount: number | null; // rupees actually paid, from the latest PAYMENT history row
  lastPaymentAt: string | null;
  events: {
    id: string;
    date: string;
    action: string;
    keyMasked: string | null;
    performedBy: string | null;
    status: "SUCCESS" | "FAILED";
    detail: string | null;
  }[];
};

export async function getLicenseFullDetails(): Promise<LicenseFullData | null> {
  const authUser = await requireRole("DOCTOR");
  const now = new Date();

  const doctor = await prisma.doctor.findUnique({
    where: { userId: authUser.id },
    include: {
      license: true,
      hospitalLinks: {
        where: { active: true },
        take: 1,
        select: { hospital: { select: { name: true } } },
      },
    },
  });
  if (!doctor) return null;

  const lic = doctor.license;

  let status: LicenseFullData["status"] = "NO_LICENSE";
  if (lic) {
    if (lic.subscriptionEndsAt && lic.subscriptionEndsAt > now) status = "SUBSCRIBED";
    else if (lic.subscriptionEndsAt && lic.subscriptionEndsAt <= now) status = "SUBSCRIPTION_EXPIRED";
    else if (lic.trialEndsAt && lic.trialEndsAt > now) status = "TRIAL_ACTIVE";
    else if (lic.trialEndsAt) status = "TRIAL_EXPIRED";
  }

  const expiresAt = lic?.subscriptionEndsAt ?? lic?.trialEndsAt;
  const remainingDays = expiresAt && expiresAt > now
    ? Math.ceil((expiresAt.getTime() - now.getTime()) / 86_400_000)
    : 0;

  const licenseKeyMasked = lic?.licenseKey
    ? lic.licenseKey.split("-").map((p, i) => (i < 2 ? p : "****")).join("-")
    : null;

  const events = await prisma.licenseEvent.findMany({
    where: { doctorId: doctor.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const lastPayment = events.find((e) => e.action === "PAYMENT" && e.status === "SUCCESS");

  return {
    doctorId: doctor.id,
    doctorName: doctor.name,
    doctorEmail: doctor.email ?? null,
    doctorContact: doctor.contact ?? null,
    primaryHospital: doctor.hospitalLinks[0]?.hospital.name ?? null,
    shortId: doctor.id.slice(-8).toUpperCase(),
    status,
    plan: lic?.plan ?? null,
    licenseKeyMasked,
    subscriptionStartsAt: lic?.subscriptionStartsAt?.toISOString() ?? null,
    subscriptionEndsAt: lic?.subscriptionEndsAt?.toISOString() ?? null,
    trialStartsAt: lic?.trialStartsAt?.toISOString() ?? null,
    trialEndsAt: lic?.trialEndsAt?.toISOString() ?? null,
    remainingDays,
    paymentStatus: lic?.paymentStatus ?? "NONE",
    deviceName: lic?.deviceName ?? null,
    lastVerifiedAt: lic?.lastVerifiedAt?.toISOString() ?? null,
    razorpayOrderId: lic?.razorpayOrderId ?? null,
    razorpayPaymentId: lic?.razorpayPaymentId ?? null,
    isActive: lic?.isActive ?? false,
    isFirstPayment: !lic?.razorpayPaymentId,
    autopayStatus: lic?.autopayStatus ?? null,
    autopayPlan: lic?.autopayPlan ?? null,
    autopayNextChargeAt: lic?.autopayNextChargeAt?.toISOString() ?? null,
    lastPaymentAmount: lastPayment ? Number((lastPayment.detail ?? "").match(/Paid ₹([\d,.]+)/)?.[1]?.replace(/,/g, "") ?? NaN) || null : null,
    lastPaymentAt: lastPayment?.createdAt.toISOString() ?? null,
    events: events.map((e) => ({
      id: e.id,
      date: e.createdAt.toISOString(),
      action: e.action,
      keyMasked: e.keyMasked,
      performedBy: e.performedBy,
      status: e.status as "SUCCESS" | "FAILED",
      detail: e.detail,
    })),
  };
}

// ── License key registry (signed keys) ──────────────────────────────────────

/** When LICENSE_ADMIN_EMAILS is set (comma-separated), only those emails may
 *  mint keys; unset, any DOCTOR may (matching activateLicenseManual's trust). */
function licenseKeyAdminAllowed(email: string | null): boolean {
  const allow = (process.env.LICENSE_ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length === 0) return true;
  return !!email && allow.includes(email.toLowerCase());
}

export async function generateLicenseKeys(
  count: number,
  months: number,
  note: string,
): Promise<{ error?: string; keys?: string[] }> {
  const authUser = await requireRole("DOCTOR");
  const u = await prisma.user.findUnique({ where: { id: authUser.id }, select: { email: true } });
  if (!licenseKeyAdminAllowed(u?.email ?? null)) {
    return { error: "Not authorised to issue license keys." };
  }

  const n = Math.min(Math.max(Math.trunc(count) || 1, 1), 20);
  const m = Math.min(Math.max(Math.trunc(months) || 12, 1), 60);

  const keys: string[] = [];
  for (let i = 0; i < n; i++) {
    const key = generateLicenseKey();
    await prisma.issuedLicenseKey.create({ data: { key, months: m, note: note.trim() || null } });
    keys.push(key);
  }
  return { keys };
}

export async function listIssuedKeys(): Promise<{
  error?: string;
  keys?: {
    key: string; note: string | null; months: number;
    createdAt: string; usedAt: string | null; usedBy: string | null; revoked: boolean;
  }[];
}> {
  const authUser = await requireRole("DOCTOR");
  const u = await prisma.user.findUnique({ where: { id: authUser.id }, select: { email: true } });
  if (!licenseKeyAdminAllowed(u?.email ?? null)) {
    return { error: "Not authorised to view issued keys." };
  }

  const rows = await prisma.issuedLicenseKey.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  const doctorIds = [...new Set(rows.map((r) => r.usedByDoctorId).filter((x): x is string => !!x))];
  const doctors = doctorIds.length
    ? await prisma.doctor.findMany({ where: { id: { in: doctorIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(doctors.map((d) => [d.id, d.name]));

  return {
    keys: rows.map((r) => ({
      key: r.key,
      note: r.note,
      months: r.months,
      createdAt: r.createdAt.toISOString(),
      usedAt: r.usedAt?.toISOString() ?? null,
      usedBy: r.usedByDoctorId ? (nameOf.get(r.usedByDoctorId) ?? r.usedByDoctorId) : null,
      revoked: r.revoked,
    })),
  };
}

export async function activateLicenseManual(
  _licenseeId: string, // kept for call-site compatibility; the caller's own license is activated
  plan: "MONTHLY" | "YEARLY",
  months: number,
  note: string,
): Promise<{ error?: string }> {
  const authUser = await requireRole("DOCTOR");
  const doctor = await prisma.doctor.findUnique({ where: { userId: authUser.id }, select: { id: true } });
  if (!doctor) return { error: "Doctor profile not found." };

  if (!["MONTHLY", "YEARLY"].includes(plan)) return { error: "Invalid plan." };
  if (months < 1 || months > 24) return { error: "Months must be 1–24." };

  try {
    await manualActivateLicense(doctor.id, plan, months, note);
    revalidatePath("/settings");
    return {};
  } catch {
    return { error: "Could not activate license." };
  }
}

// ── Export OTP ─────────────────────────────────────────────────────────────

export async function requestExportOtp(): Promise<{ error?: string; email?: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Not authenticated." };
  const userId = session.user.id;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true },
  });

  if (!user?.email) {
    return { error: "No email address on file for your account. Ask the administrator to add one." };
  }

  // Invalidate any existing unused OTPs for this user
  await prisma.exportOtp.updateMany({
    where: { userId, used: false },
    data: { used: true },
  });

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

  await prisma.exportOtp.create({ data: { userId, code, expiresAt } });

  await sendMail(
    user.email,
    "Your PPMS export verification code",
    `<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;">
      <div style="background:#0f766e;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-size:16px;font-weight:700;">PPMS, Export OTP</div>
      <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;padding:24px;">
        <p style="margin:0 0 12px;color:#334155;font-size:14px;">Use the code below to authorise your data export. It expires in <strong>5 minutes</strong>.</p>
        <div style="text-align:center;letter-spacing:10px;font-size:36px;font-weight:800;color:#0f766e;padding:16px 0;">${code}</div>
        <p style="margin:12px 0 0;color:#94a3b8;font-size:12px;">If you did not request this, ignore this email.</p>
      </div>
    </div>`
  );

  const masked = user.email.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + "*".repeat(b.length) + c);
  return { email: masked };
}

export async function verifyExportOtp(code: string): Promise<{ error?: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Not authenticated." };
  const userId = session.user.id;

  const otp = await prisma.exportOtp.findFirst({
    where: { userId, used: false, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });

  if (!otp) return { error: "OTP expired or not found. Request a new one." };
  if (otp.code !== code.trim()) return { error: "Incorrect OTP. Please try again." };

  await prisma.exportOtp.update({ where: { id: otp.id }, data: { used: true } });
  return {};
}

// ── Delete own account (doctor only) ───────────────────────────────────────

const DELETION_OTP_MAX_ATTEMPTS = 5;
const DELETION_VERIFIED_WINDOW_MS = 10 * 60 * 1000;

export async function requestAccountDeletionOtp(): Promise<{ error?: string; email?: string }> {
  const user = await requireRole("DOCTOR");

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { email: true } });
  if (!row?.email) {
    return { error: "No email address on file for your account. Contact support@ppmsai.com to delete your account." };
  }

  await prisma.accountDeletionOtp.updateMany({ where: { userId: user.id, used: false }, data: { used: true } });

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
  await prisma.accountDeletionOtp.create({ data: { userId: user.id, code, expiresAt } });

  await sendMail(
    row.email,
    "Your RF Health account deletion code",
    `<div style="font-family:Arial,sans-serif;max-width:420px;margin:0 auto;">
      <div style="background:#b91c1c;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-size:16px;font-weight:700;">RF Health, Account deletion</div>
      <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;padding:24px;">
        <p style="margin:0 0 12px;color:#334155;font-size:14px;">Use the code below to confirm deletion of your RF Health account. It expires in <strong>5 minutes</strong>.</p>
        <div style="text-align:center;letter-spacing:10px;font-size:36px;font-weight:800;color:#b91c1c;padding:16px 0;">${code}</div>
        <p style="margin:12px 0 0;color:#94a3b8;font-size:12px;">If you did not request this, do not share the code and change your password.</p>
      </div>
    </div>`
  );

  const masked = row.email.replace(/^(.)(.*)(@.*)$/, (_, a, b, c) => a + "*".repeat(b.length) + c);
  return { email: masked };
}

export async function verifyAccountDeletionOtp(code: string): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");

  const otp = await prisma.accountDeletionOtp.findFirst({
    where: { userId: user.id, used: false, verifiedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!otp) return { error: "OTP expired or not found. Request a new one." };
  if (otp.attempts >= DELETION_OTP_MAX_ATTEMPTS) {
    return { error: "Too many incorrect attempts. Request a new OTP." };
  }
  if (otp.code !== code.trim()) {
    await prisma.accountDeletionOtp.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    return { error: "Incorrect OTP. Please try again." };
  }

  await prisma.accountDeletionOtp.update({ where: { id: otp.id }, data: { verifiedAt: new Date() } });
  return {};
}

export async function deleteOwnAccount(reason: string, reasonDetail: string): Promise<{ error?: string }> {
  const user = await requireRole("DOCTOR");
  const doctorId = user.doctorId ?? null;

  if (!(DELETION_REASONS as readonly string[]).includes(reason)) return { error: "Select a reason." };
  const detail = reasonDetail.trim().slice(0, 1000);
  if (reason === "Other" && !detail) return { error: "Tell us why you are deleting your account." };

  const otp = await prisma.accountDeletionOtp.findFirst({
    where: {
      userId: user.id,
      used: false,
      verifiedAt: { gt: new Date(Date.now() - DELETION_VERIFIED_WINDOW_MS) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!otp) return { error: "Your verification has expired. Start again." };

  const now = new Date();
  const dependentUserIds = doctorId ? await findDependentUserIds(doctorId) : [];
  const upcoming = doctorId
    ? await prisma.appointment.findMany({
        where: { doctorId, dateTime: { gte: now }, status: { in: ["REQUESTED", "CONFIRMED", "RESCHEDULED"] } },
        select: { id: true, hospitalId: true },
      })
    : [];

  const scheduledFor = new Date(now.getTime() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);

  await prisma.$transaction([
    prisma.accountDeletionOtp.update({ where: { id: otp.id }, data: { used: true } }),
    prisma.user.update({ where: { id: user.id }, data: { active: false } }),
    prisma.user.updateMany({ where: { id: { in: dependentUserIds } }, data: { active: false } }),
    prisma.appointment.updateMany({
      where: { id: { in: upcoming.map((a) => a.id) } },
      data: { status: "CANCELLED" },
    }),
    prisma.accountDeletionRequest.create({
      data: {
        userId: user.id,
        doctorId,
        reason,
        reasonDetail: detail || null,
        disabledUserIds: dependentUserIds,
        scheduledFor,
      },
    }),
    prisma.auditLog.create({
      data: {
        userId: user.id,
        userName: user.name,
        action: "ACCOUNT_DELETION_REQUESTED",
        actionType: "DELETE",
        moduleName: "Settings",
        entityType: "User",
        entityId: user.id,
        newValue: JSON.stringify({
          reason,
          scheduledFor: scheduledFor.toISOString(),
          cancelledAppointments: upcoming.length,
          disabledLogins: dependentUserIds.length,
        }),
      },
    }),
  ]);

  // Hospitals that keep running (other doctors) hear about the cancellations.
  const hospitalIds = [...new Set(upcoming.map((a) => a.hospitalId))];
  if (hospitalIds.length > 0) {
    const staff = await prisma.hospitalStaff.findMany({
      where: { hospitalId: { in: hospitalIds }, user: { active: true } },
      select: { userId: true, hospitalId: true },
    });
    const perHospital = new Map<string, number>();
    for (const a of upcoming) perHospital.set(a.hospitalId, (perHospital.get(a.hospitalId) ?? 0) + 1);
    if (staff.length > 0) {
      await prisma.notification.createMany({
        data: staff.map((s) => ({
          userId: s.userId,
          type: "APPOINTMENT_CANCELLED",
          message: `Dr. ${user.name} has closed their account. ${perHospital.get(s.hospitalId) ?? 0} upcoming appointment(s) were cancelled.`,
        })),
      });
    }
  }

  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { email: true } });
  await sendMail(
    row?.email,
    "Your RF Health account has been deleted",
    `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;">
      <div style="background:#115E59;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-size:16px;font-weight:700;">RF Health</div>
      <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;padding:24px;color:#334155;font-size:14px;">
        <p style="margin:0 0 12px;">Your account has been closed and you have been signed out.</p>
        <p style="margin:0 0 12px;">Your login and personal details will be permanently deleted on <strong>${scheduledFor.toDateString()}</strong>. Patient records are kept by the practice as required by law.</p>
        <p style="margin:0;">Deleted by mistake? Email <a href="mailto:support@ppmsai.com">support@ppmsai.com</a> before that date and we can restore your account.</p>
      </div>
    </div>`
  );

  return {};
}

// ── Change own password ────────────────────────────────────────────────────

export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ error?: string }> {
  const session = await auth();
  if (!session?.user?.id) return { error: "Not authenticated." };

  if (!newPassword || newPassword.length < 6) return { error: "New password must be at least 6 characters." };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { passwordHash: true },
  });
  if (!user) return { error: "User not found." };

  const bcrypt = await import("bcryptjs");
  const match = await bcrypt.compare(currentPassword, user.passwordHash ?? "");
  if (!match) return { error: "Current password is incorrect." };

  const newHash = await bcrypt.hash(newPassword, 10);
  await prisma.user.update({ where: { id: session.user.id }, data: { passwordHash: newHash } });
  await writeAudit(session.user.id, "User", session.user.id, "PASSWORD_CHANGED", {}, { moduleName: "Settings" });
  return {};
}
