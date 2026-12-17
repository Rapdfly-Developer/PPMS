"use server";

import { prisma } from "@/lib/prisma";
import { writeAudit } from "@/lib/audit";
import { checkWithinSession, getDoctorSessions, sessionAt, dateOnlyWindow, SESSION_CLOSED_TYPE } from "@/lib/doctorSessions";
import { requireUser, userCan } from "@/lib/rbac";
import { getBookingScope } from "@/lib/booking-scope";
import { generateUDID } from "@/lib/udid";
import { encryptAadhaar } from "@/lib/crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { istDateTime, istParts, istHHMM, istDayRange } from "@/lib/ist";

export async function getLastVisitCC(patientId: string): Promise<{ notes: string; visitDate: string } | null> {
  // Also used by the walk-in encounter form, so walk-in permission is enough.
  const user = await requireUser();
  if (!(await getBookingScope()) && !userCan(user, "opd.walkin.create")) return null;
  // Pre-op bookings made by Counselling carry the surgery in their notes, not a
  // complaint, so they are left out; every other appointment is read as before.
  const counsellingPreOps = await prisma.counsellingRecord.findMany({
    where: { visit: { patientId }, preOpAppointmentId: { not: null } },
    select: { preOpAppointmentId: true },
  });
  const skipIds = counsellingPreOps.map((r) => r.preOpAppointmentId!);
  const appt = await prisma.appointment.findFirst({
    where: { patientId, notes: { not: null }, ...(skipIds.length ? { id: { notIn: skipIds } } : {}) },
    orderBy: { dateTime: "desc" },
    select: { notes: true, dateTime: true },
  });
  if (!appt?.notes) return null;
  return { notes: appt.notes, visitDate: appt.dateTime.toISOString() };
}

export async function getBookedSlots(doctorId: string, dateStr: string, requestedHospitalId: string): Promise<Record<string, number>> {
  const scope = await getBookingScope();
  if (!scope) return {};
  const hospitalId = scope.hospitalId ?? requestedHospitalId;
  const { dayStart, dayEnd } = istDayRange(dateStr);

  const appts = await prisma.appointment.findMany({
    where: {
      doctorId,
      hospitalId,
      dateTime: { gte: dayStart, lte: dayEnd },
      status: { notIn: ["CANCELLED", "NO_SHOW"] },
    },
    select: { dateTime: true },
  });

  const counts: Record<string, number> = {};
  for (const a of appts) {
    const t = istHHMM(new Date(a.dateTime));
    counts[t] = (counts[t] ?? 0) + 1;
  }
  return counts;
}

/**
 * The doctor's sessions on a date (one hospital, or all of them when hospitalId is empty) —
 * the same schedule the server checks when booking: Manager calendar, extensions,
 * moved starts, overrides, leave, falling back to the weekly template. Sessions the doctor
 * closed with "Mark as incomplete" are flagged so the form offers no slots in them.
 */
export async function getBookingSessions(doctorId: string, dateStr: string, requestedHospitalId: string): Promise<
  { hospitalId: string; startTime: string; endTime: string; slotMins: number; maxPatients: number; closed: boolean }[]
> {
  const scope = await getBookingScope();
  if (!scope || !doctorId || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];
  const hospitalId = scope.hospitalId ?? (requestedHospitalId || undefined);
  const sessions = await getDoctorSessions(doctorId, dateStr, hospitalId);
  if (sessions.length === 0) return [];
  const closed = await prisma.scheduleException.findMany({
    where: { doctorId, type: SESSION_CLOSED_TYPE, status: "ACTIVE", date: dateOnlyWindow(dateStr), ...(hospitalId ? { hospitalId } : {}) },
    select: { hospitalId: true, startTime: true },
  });
  return sessions.map((s) => ({
    hospitalId: s.hospitalId, startTime: s.startTime, endTime: s.endTime,
    slotMins: s.slotMins, maxPatients: s.maxPatients,
    closed: closed.some((c) => c.hospitalId === s.hospitalId && c.startTime === s.startTime),
  }));
}

export async function bookAppointment(formData: FormData) {
  const scope = await getBookingScope();
  if (!scope) return { error: "You do not have permission to book appointments." };
  const { user } = scope;

  const mode = formData.get("mode") as string; // "existing" | "new"
  const doctorId = formData.get("doctorId") as string;
  const dateStr = formData.get("date") as string;
  const timeStr = formData.get("time") as string;
  const visitType = (formData.get("visitType") as string) || "General OPD";
  const notes = (formData.get("notes") as string) || null;
  const isWalkIn = formData.get("encounterType") === "walkin";

  // Each type needs its own permission. Returns an error rather than
  // redirecting so the form shows a message instead of silently navigating away.
  if (isWalkIn && !userCan(user, "opd.walkin.create")) {
    return { error: "You do not have permission to create walk-in encounters." };
  }
  if (!isWalkIn && !userCan(user, "appointments.create")) {
    return { error: "You do not have permission to book appointments." };
  }

  if (!doctorId || !dateStr || !timeStr) {
    return { error: "Doctor, date and time are required." };
  }
  if (!notes?.trim()) {
    return { error: "Chief complaint is required." };
  }

  // Interpret the requested slot as IST regardless of server timezone (Vercel runs UTC)
  const dateTime = istDateTime(dateStr, timeStr);
  const hospitalId = scope.hospitalId ?? (formData.get("hospitalId") as string | null);
  if (!hospitalId) return { error: "Hospital is required." };

  // Hospital-scoped users may only book their own hospital's doctors.
  if (scope.hospitalId) {
    const link = await prisma.doctorHospitalLink.findFirst({
      where: { doctorId, hospitalId: scope.hospitalId, active: true },
      select: { id: true },
    });
    if (!link) return { error: "This doctor is not available at your hospital." };
  }

  let patientId: string;

  if (mode === "existing") {
    patientId = formData.get("patientId") as string;
    if (!patientId) return { error: "Please select an existing patient." };
    if (scope.hospitalId) {
      const patient = await prisma.patient.findUnique({ where: { id: patientId }, select: { registeredAtId: true } });
      if (patient?.registeredAtId !== scope.hospitalId) return { error: "This patient is not registered at your hospital." };
    }
    if (notes?.trim()) {
      await prisma.patient.update({ where: { id: patientId }, data: { complaint: notes.trim() } });
    }
  } else {
    // Create new patient
    if (!userCan(user, "patients.create")) return { error: "You do not have permission to register new patients." };
    const name = formData.get("name") as string;
    const age = parseInt(formData.get("age") as string, 10);
    const sex = formData.get("sex") as string;
    const mobile = formData.get("mobile") as string;
    const aadhaar = (formData.get("aadhaar") as string) || "";
    const complaint = (formData.get("complaint") as string) || null;
    const address  = (formData.get("address")  as string)?.trim() || null;
    const city     = (formData.get("city")     as string)?.trim() || null;
    const state    = (formData.get("state")    as string)?.trim() || null;
    const pincode  = (formData.get("pincode")  as string)?.trim() || null;
    const category     = (formData.get("category")        as string) || "GENERAL";
    const occupation   = (formData.get("occupation")      as string)?.trim() || null;
    const patientNotes = (formData.get("patientNotes")    as string)?.trim() || null;
    const dobRaw       = (formData.get("dob")             as string)?.trim() || null;
    const photoUrl     = (formData.get("patientPhotoFile") as string)?.trim() || null;
    const aadhaarPhotoUrl = (formData.get("aadhaarPhotoFile") as string)?.trim() || null;

    if (!name || !age || !sex || !mobile || !occupation) {
      return { error: "Patient name, age, sex, phone and occupation are required." };
    }
    if (aadhaar && !/^\d{12}$/.test(aadhaar.replace(/\s/g, ""))) {
      return { error: "Aadhaar must be 12 digits if provided." };
    }
    if (pincode && !/^\d{6}$/.test(pincode)) {
      return { error: "Pincode must be 6 digits if provided." };
    }

    let dateOfBirth: Date | null = null;
    if (dobRaw) {
      const d = new Date(dobRaw);
      const now = new Date();
      const minDob = new Date(now.getFullYear() - 120, now.getMonth(), now.getDate());
      if (isNaN(d.getTime()) || d > now) {
        return { error: "Date of birth cannot be in the future." };
      }
      if (d < minDob) {
        return { error: "Date of birth cannot be more than 120 years ago." };
      }
      dateOfBirth = d;
    }

    const udid = await generateUDID();

    const consentGiven = formData.get("consentGiven") === "1";

    const patient = await prisma.patient.create({
      data: {
        udid,
        uhid: null,
        doctorId: doctorId || null,
        registeredAtId: hospitalId || null,
        name,
        age,
        dateOfBirth,
        sex,
        mobile,
        aadhaarEncrypted: aadhaar ? encryptAadhaar(aadhaar.replace(/\s/g, "")) : encryptAadhaar("000000000000"),
        complaint,
        occupation,
        notes: patientNotes,
        address,
        city,
        state,
        pincode,
        category,
        photoUrl,
        aadhaarPhotoUrl,
      },
    });
    patientId = patient.id;
    await writeAudit(user.id, "Patient", patient.id, "CREATE", {}, { moduleName: "Patient", actionType: "CREATE", hospitalId: hospitalId || undefined });

    if (consentGiven) {
      await prisma.patientConsent.create({
        data: {
          patientId: patient.id,
          purpose: "TREATMENT",
          method: "ELECTRONIC",
          status: "GRANTED",
          noticeText: "I confirm that the patient has provided consent to create and maintain their patient account and health records in RF Health for the purpose of receiving healthcare services.",
          capturedBy: doctorId || undefined,
        },
      });
    }
  }

  // Fetch ALL availability slots for this doctor/hospital/weekday
  const apptIst = istParts(dateTime);
  const availSlots = await prisma.doctorAvailability.findMany({
    where: { doctorId, hospitalId, weekday: apptIst.weekday, status: "ACTIVE" },
    orderBy: { startTime: "asc" },
  });

  const toMins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const apptMins = apptIst.hours * 60 + apptIst.minutes;

  // Find the slot that covers this appointment time
  const avail = availSlots.find((s) => apptMins >= toMins(s.startTime) && apptMins < toMins(s.endTime)) ?? null;

  // Appointments and walk-ins may only be created inside the doctor's schedule at this
  // hospital (Manager: calendar, overrides, monthly plan, weekly template).
  const outsideSession = await checkWithinSession(doctorId, hospitalId, dateTime);
  if (outsideSession) return { error: outsideSession };

  // Slot length and patients per slot come from the same session the form shows
  const session = sessionAt(await getDoctorSessions(doctorId, dateStr, hospitalId), istHHMM(dateTime));
  const slotMins = session?.slotMins ?? avail?.slotMins ?? 15;
  const capacity = session?.maxPatients ?? avail?.maxPatients ?? (slotMins === 30 ? 2 : 1);

  // Check slot capacity
  const slotCount = await prisma.appointment.count({
    where: {
      doctorId,
      hospitalId,
      dateTime,
      status: { notIn: ["CANCELLED", "NO_SHOW"] },
    },
  });
  if (slotCount >= capacity) {
    return {
      error: capacity > 1
        ? `This time slot is fully booked (${slotCount}/${capacity} patients). Please choose another time.`
        : "That time slot is already booked for this doctor. Please choose another time.",
    };
  }

  // Check for same patient same day (IST calendar day)
  const { dayStart, dayEnd } = istDayRange(dateStr);
  const sameDayAppt = await prisma.appointment.findFirst({
    where: {
      patientId,
      doctorId,
      dateTime: { gte: dayStart, lte: dayEnd },
      status: { notIn: ["CANCELLED", "NO_SHOW"] },
    },
  });
  if (sameDayAppt) return { error: "This patient already has an appointment with this doctor today. Only one appointment per patient per day is allowed." };

  // Walk-ins go straight to queue; all other bookings start as REQUESTED (appear in Visit Time first)
  const status = isWalkIn ? "CONFIRMED" : "REQUESTED";

  const booked = await prisma.appointment.create({
    data: {
      patientId,
      doctorId,
      hospitalId,
      dateTime,
      visitType,
      status,
      isWalkIn,
      notes,
    },
  });

  await writeAudit(user.id, "Appointment", booked.id, "CREATE", { dateTime, isWalkIn }, { moduleName: "Appointment", actionType: "CREATE", hospitalId });
  revalidatePath("/appointments");
  revalidatePath("/patients");

  // For new patients, redirect to the UHID success page so staff can note/print the ID.
  // For existing patients, go straight to the appointments list.
  if (mode === "new") {
    const created = await prisma.patient.findUnique({ where: { id: patientId }, select: { udid: true } });
    redirect(`/patients/registered/${created!.udid}?fromBooking=1`);
  }

  redirect("/appointments?booked=1");
}
