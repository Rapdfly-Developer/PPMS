/**
 * Phase 2 test patients: one or more at every step from registration to discharge, with
 * several in OT. Only adds: a patient already there (mobile 98400001xx) is left as it is,
 * so testing in progress is never undone.
 *
 * Local:   npx tsx --env-file=.env prisma/seed-phase2-test.ts
 * Staging: npx tsx --env-file=.env --env-file=.env.staging prisma/seed-phase2-test.ts
 */
import { prisma } from "../src/lib/prisma";
import { encryptAadhaar } from "../src/lib/crypto";
import { istDateTime, istEndOfNextDay, istTodayRange, istTodayStr, toISTWall } from "../src/lib/ist";
import { loadIpdFileData } from "../src/lib/ipd-file-data";
import { otRequiredKeys, requiredKeys } from "../src/lib/ipd";
import { buildOtNotesCopy } from "../src/lib/ot";
import type { OtNotesData } from "../src/lib/ipd-forms";
import type { SessionUser } from "../src/lib/rbac";
import { format } from "date-fns";

type Stage =
  | "REGISTERED"            // add as a walk-in or book, then go through the EMR
  | "COUNSELLING_REPORTS"   // Counselling, reports still to upload
  | "COUNSELLING_REVIEW"    // Counselling, no investigations, ready for the doctor's review
  | "COUNSELLING_ADVANCE"   // proceed for eligibility done, advance to record
  | "UPCOMING"              // eligible, pre-op visit booked; admit from its EMR
  | "WARD_NEW" | "WARD_READY" | "CONSERVATIVE"
  | "OT_VERIFY" | "OT_CONFIRM" | "OT_READY" | "OT_OPERATING"
  | "POST_OP" | "DISCHARGED";

interface Person {
  n: number; name: string; age: number; sex: "MALE" | "FEMALE"; city: string; stage: Stage; complaint: string;
  dx: [code: string, name: string, eye: string]; surgery?: string; anaesthesia?: string; implant?: string; ward?: string;
  /** Linked to an earlier patient of this list: what that patient is to this one. */
  related?: { to: number; as: string };
}
const PHACO = "Phacoemulsification with IOL";
const IOL = "Monofocal foldable IOL";

const PEOPLE: Person[] = [
  { n: 1, name: "Arun Prasad", age: 61, sex: "MALE", city: "Chennai", stage: "REGISTERED", complaint: "Blurred vision, right eye", dx: ["H25.1", "Senile nuclear cataract", "RE"] },
  { n: 2, name: "Vasantha Prasad", age: 57, sex: "FEMALE", city: "Chennai", stage: "REGISTERED", complaint: "Glare while driving at night, left eye", dx: ["H25.0", "Senile incipient cataract", "LE"], related: { to: 1, as: "Spouse" } },
  { n: 3, name: "Nirmala Devaraj", age: 63, sex: "FEMALE", city: "Salem", stage: "COUNSELLING_REPORTS", complaint: "Gradual loss of vision, left eye", dx: ["H25.1", "Senile nuclear cataract", "LE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL },
  { n: 4, name: "Balaji Krishnan", age: 58, sex: "MALE", city: "Vellore", stage: "COUNSELLING_REVIEW", complaint: "Cloudy vision, right eye", dx: ["H25.9", "Senile cataract, unspecified", "RE"], surgery: PHACO, anaesthesia: "Peribulbar Block", implant: IOL },
  { n: 5, name: "Shanthi Mohan", age: 66, sex: "FEMALE", city: "Erode", stage: "COUNSELLING_ADVANCE", complaint: "Difficulty reading, right eye", dx: ["H25.1", "Senile nuclear cataract", "RE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL },
  { n: 6, name: "Karthik Velan", age: 55, sex: "MALE", city: "Madurai", stage: "UPCOMING", complaint: "Poor distance vision, left eye", dx: ["H25.0", "Senile incipient cataract", "LE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL },
  { n: 7, name: "Revathi Anand", age: 60, sex: "FEMALE", city: "Trichy", stage: "UPCOMING", complaint: "Haloes around lights, right eye", dx: ["H40.1", "Primary open-angle glaucoma", "RE"], surgery: "Trabeculectomy", anaesthesia: "Peribulbar Block" },
  { n: 8, name: "Ilango Chandran", age: 64, sex: "MALE", city: "Karur", stage: "WARD_NEW", complaint: "Blurred vision, left eye", dx: ["H25.1", "Senile nuclear cataract", "LE"], surgery: PHACO, anaesthesia: "Peribulbar Block", implant: IOL, ward: "A" },
  { n: 9, name: "Malathi Ravi", age: 59, sex: "FEMALE", city: "Chennai", stage: "WARD_READY", complaint: "Reduced vision, right eye", dx: ["H25.9", "Senile cataract, unspecified", "RE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL, ward: "B" },
  { n: 10, name: "Prakash Nair", age: 45, sex: "MALE", city: "Coimbatore", stage: "CONSERVATIVE", complaint: "Painful red eye, right eye", dx: ["H16.0", "Corneal ulcer", "RE"], ward: "C" },
  { n: 11, name: "Sundari Mani", age: 67, sex: "FEMALE", city: "Madurai", stage: "OT_VERIFY", complaint: "Cloudy vision, right eye", dx: ["H25.1", "Senile nuclear cataract", "RE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL, ward: "B" },
  { n: 12, name: "Yusuf Ali", age: 62, sex: "MALE", city: "Vellore", stage: "OT_VERIFY", complaint: "Floaters and flashes, left eye", dx: ["H33.0", "Retinal detachment with retinal break", "LE"], surgery: "PPV with Endolaser", anaesthesia: "General Anesthesia", ward: "A" },
  { n: 13, name: "Chitra Raman", age: 56, sex: "FEMALE", city: "Salem", stage: "OT_CONFIRM", complaint: "Gradual blurring, left eye", dx: ["H25.0", "Senile incipient cataract", "LE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL, ward: "B" },
  { n: 14, name: "Dinesh Kumar", age: 60, sex: "MALE", city: "Chennai", stage: "OT_READY", complaint: "Poor near vision, right eye", dx: ["H25.1", "Senile nuclear cataract", "RE"], surgery: PHACO, anaesthesia: "Peribulbar Block", implant: IOL, ward: "A" },
  { n: 15, name: "Thomas George", age: 69, sex: "MALE", city: "Nagercoil", stage: "OT_OPERATING", complaint: "Loss of side vision, right eye", dx: ["H40.1", "Primary open-angle glaucoma", "RE"], surgery: "Trabeculectomy", anaesthesia: "Peribulbar Block", ward: "A" },
  { n: 16, name: "Geetha Selvam", age: 65, sex: "FEMALE", city: "Erode", stage: "POST_OP", complaint: "Cloudy vision, left eye", dx: ["H25.1", "Senile nuclear cataract", "LE"], surgery: PHACO, anaesthesia: "Topical Anesthesia", implant: IOL, ward: "B" },
  { n: 17, name: "Murali Dharan", age: 52, sex: "MALE", city: "Trichy", stage: "DISCHARGED", complaint: "Sudden eye pain, left eye", dx: ["H40.2", "Primary angle-closure glaucoma", "LE"], ward: "C" },
];

const mobileOf = (n: number) => `98400001${String(n).padStart(2, "0")}`;
const FILE_TABS = ["summary", "investigations", "counselling", "consents", "checklist", "education", "treatment", "nurse", "otNotes", "postOpNotes"];
const now = new Date();
const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000);
const dayStr = (offset: number) => istTodayStr(new Date(now.getTime() + offset * 86_400_000));
const at = (offset: number, hm: string) => istDateTime(dayStr(offset), hm);

/** The next free patient ID of today. */
async function nextUdid() {
  const day = format(toISTWall(istTodayRange().dayStart), "dMMyyyy");
  for (let i = 1; ; i++) {
    const udid = `PPMS-${day}-${i}`;
    if (!(await prisma.patient.findUnique({ where: { udid }, select: { id: true } }))) return udid;
  }
}

async function main() {
  const user = await prisma.user.findFirstOrThrow({ where: { username: "doctor" }, select: { id: true, role: true, doctor: { select: { id: true, name: true } } } });
  const doctor = user.doctor!;
  const by = doctor.name;
  const hospital = await prisma.hospital.findFirstOrThrow({ where: { shortCode: "SEH" } });
  // Test databases only: both have the test doctor and no more than a few dozen patients
  if ((await prisma.patient.count()) > 300) throw new Error("This does not look like a test database. Nothing was added.");
  const session = { id: user.id, role: "DOCTOR", name: by, profileId: doctor.id } as unknown as SessionUser;

  // The next days with a session at this hospital, for the pre-op bookings
  const sessions = await prisma.doctorAvailability.findMany({ where: { doctorId: doctor.id, hospitalId: hospital.id, status: "ACTIVE" }, orderBy: { startTime: "asc" } });
  const opDays = Array.from({ length: 14 }, (_, i) => i + 1).flatMap((o) => {
    const s = sessions.find((x) => x.weekday === new Date(`${dayStr(o)}T00:00:00Z`).getUTCDay());
    if (!s) return [];
    const [h, m] = s.startTime.split(":").map(Number);
    const t = h * 60 + m + 30;
    const hm = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor((t % 60) / 5) * 5).padStart(2, "0")}`;
    return [{ offset: o, hm }];
  });
  let opUsed = 0;

  const ids = new Map<number, string>();
  let added = 0;
  for (const p of PEOPLE) {
    const there = await prisma.patient.findFirst({ where: { mobile: mobileOf(p.n), doctorId: doctor.id }, select: { id: true } });
    if (there) { ids.set(p.n, there.id); continue; }

    const patient = await prisma.patient.create({
      data: {
        udid: await nextUdid(), doctorId: doctor.id, registeredAtId: hospital.id, name: p.name, age: p.age, sex: p.sex, mobile: mobileOf(p.n),
        city: p.city, state: "Tamil Nadu", aadhaarEncrypted: encryptAadhaar("123456789012"), category: "GENERAL",
        ...(p.related ? { referralPatientId: ids.get(p.related.to), referralRelationship: p.related.as } : {}),
      },
    });
    ids.set(p.n, patient.id);
    added++;
    if (p.stage === "REGISTERED") continue;

    const surgical = !!p.surgery;
    const eye = p.dx[2];
    const inpatient = ["WARD", "CONS", "OT_V", "OT_C", "OT_R", "OT_O", "POST", "DISC"].some((x) => p.stage.startsWith(x));
    const op = p.stage === "UPCOMING" ? opDays[opUsed++] : undefined;
    const surgeryOn = !surgical ? null : op ? at(op.offset, "00:00") : p.stage.startsWith("OT_") || p.stage === "POST_OP" ? at(0, "00:00") : at(inpatient ? 1 : 6, "00:00");
    const seen = at(inpatient ? -3 : -1, "10:30");

    const appt = await prisma.appointment.create({
      data: {
        patientId: patient.id, doctorId: doctor.id, hospitalId: hospital.id, dateTime: seen, arrivedAt: seen, isWalkIn: true,
        status: "DISPENSED", consultationStatus: "FINALIZED", completedAt: seen, completedBy: by,
      },
    });
    const visit = await prisma.visit.create({
      data: {
        patientId: patient.id, doctorId: doctor.id, hospitalId: hospital.id, appointmentId: appt.id, date: seen, status: "CLOSED", finalizedAt: seen, finalizedBy: by,
        surgeryAdvised: surgical, advisedSurgeryName: p.surgery ?? null, advisedSurgeryEye: surgical ? eye : null,
        advisedSurgeryAnaesthesia: p.anaesthesia ?? null, advisedSurgeryImplant: p.implant ?? null, advisedSurgeryDate: surgeryOn,
        generalExam: { create: { chiefComplaint: p.complaint, nkda: true, bp: "128/82", pulse: "76" } },
        diagnoses: { create: { icd10Code: p.dx[0], description: p.dx[1], laterality: eye, confirmedAt: seen } },
        medications: { create: { drugName: "Moxifloxacin 0.5% Eye Drops", dosage: "1 drop", frequency: "QID", duration: "7 days", laterality: eye, route: "Topical" } },
        ...(p.stage === "COUNSELLING_REPORTS" ? { investigationOrders: { create: ["CBC", "HbA1c"].map((testName) => ({ category: "Pre-op & Lab", testName })) } } : {}),
      },
    });

    // Counselling: how far it has gone depends on the stage
    if (surgical && !["COUNSELLING_REPORTS", "COUNSELLING_REVIEW"].includes(p.stage)) {
      const done = p.stage !== "COUNSELLING_ADVANCE";
      const preOp = op && await prisma.appointment.create({
        data: { patientId: patient.id, doctorId: doctor.id, hospitalId: hospital.id, dateTime: at(op.offset, op.hm), visitType: "Pre-op", status: "CONFIRMED" },
      });
      await prisma.counsellingRecord.create({
        data: {
          visitId: visit.id, paymentType: "NON_INSURANCE", paymentMode: "OUT_OF_POCKET", laterality: eye, procedure: p.surgery, anaesthesia: p.anaesthesia,
          implant: p.implant ?? null, estimateAmount: 30000, dateOfSurgery: surgeryOn, submittedAt: seen,
          fitForSurgery: true, doctorDecision: "FIT_FOR_SURGERY", doctorReviewedAt: seen, fitByName: by,
          status: done ? "COMPLETED" : "PARTIAL",
          ...(done ? { advancePaid: 12000, eligibleForSurgery: true, eligibleByName: by, confirmedAt: seen, preOpTime: op?.hm ?? "09:00", preOpAppointmentId: preOp?.id ?? null } : {}),
        },
      });
    }
    if (!inpatient) continue;

    // Admission
    const discharged = p.stage === "DISCHARGED", postOp = p.stage === "POST_OP", inOt = p.stage.startsWith("OT_");
    const fileMade = p.stage !== "WARD_NEW";
    const shifted = inOt ? minsAgo(p.stage === "OT_VERIFY" ? 15 : 50) : postOp ? minsAgo(240) : null;
    const a = await prisma.ipdAdmission.create({
      data: {
        visitId: visit.id, patientId: patient.id, admissionType: surgical ? "PRE_OP" : "CONSERVATIVE",
        admissionReason: surgical ? `Admitted for ${p.surgery}` : `Treatment and monitoring for ${p.dx[1].toLowerCase()}`,
        admittedOn: at(discharged ? -2 : -1, "00:00"), expectedDischarge: at(2, "00:00"), ward: p.ward, floor: "1", wardType: p.sex, fileNo: `IP-1${String(p.n).padStart(2, "0")}`,
        admittedByName: by, counsellingVisitId: surgical ? visit.id : null, surgery: p.surgery ?? null, laterality: surgical ? eye : null, implant: p.implant ?? null,
        anaesthesia: p.anaesthesia ?? null, surgeryDate: surgeryOn,
        status: inOt ? "IN_OT" : postOp ? "POST_OP" : discharged ? "DISCHARGED" : "ADMITTED",
        shiftedToOtAt: shifted, shiftedToOtBy: shifted ? by : null, returnedFromOtAt: postOp ? minsAgo(150) : null,
        ...(discharged ? { dischargedAt: minsAgo(60), dischargedBy: by, libraryAt: istEndOfNextDay(now) } : {}),
        ...(fileMade ? { fileCreatedAt: minsAgo(600), fileTabs: surgical ? FILE_TABS : FILE_TABS.filter((t) => !["counselling", "consents", "checklist", "otNotes", "postOpNotes"].includes(t)) } : {}),
      },
    });
    if (!fileMade) continue;

    // Its forms, filled with what the file itself starts from
    const file = await loadIpdFileData(a.id, session);
    if (!file) throw new Error(`The file of ${p.name} could not be opened.`);
    const d = file.defaults as Record<string, unknown>;
    const titles: Record<string, string> = { counselling: "Counselling Sheet", checklist: "Surgery Checklist", education: "Patient Education & Diet Chart", diet: "Diet Chart", discharge: "Draft Discharge Summary" };
    const save = (key: string, frozen: boolean, data: unknown = d[key] ?? {}) =>
      prisma.ipdForm.create({ data: { admissionId: a.id, key, title: titles[key] ?? key, data: JSON.stringify(data), ...(frozen ? { frozen: true, frozenAt: minsAgo(300), frozenBy: by } : {}) } });
    const keys = requiredKeys(a.admissionType, [], a.fileTabs);
    if (p.stage !== "CONSERVATIVE") for (const k of keys) await save(k, true);
    if (discharged) await save("discharge", true, { ...(d.discharge as object), dischargeDate: minsAgo(60).toISOString() });
    if (!inOt && !postOp) continue;

    // OT: verified, confirmed, begun
    const verified = p.stage === "OT_VERIFY" ? {} : Object.fromEntries(otRequiredKeys(a.admissionType, [], a.fileTabs).map((k) => [k, { by, at: minsAgo(postOp ? 235 : 45).toISOString() }]));
    const step = { OT_VERIFY: 0, OT_CONFIRM: 1, OT_READY: 2, OT_OPERATING: 3, POST_OP: 4 }[p.stage as "OT_VERIFY"] ?? 0;
    const t = postOp ? { confirmed: 230, begun: 220, anaesthesia: 217, ended: 155 } : { confirmed: 40, begun: 12, anaesthesia: 9, ended: 0 };
    const c = await prisma.otCase.create({
      data: {
        admissionId: a.id, sequence: p.n, verified: JSON.stringify(verified),
        ...(step >= 2 ? { confirmedAt: minsAgo(t.confirmed), confirmedBy: by } : {}),
        ...(step >= 3 ? { begunAt: minsAgo(t.begun), begunBy: by, anaesthesiaAt: minsAgo(t.anaesthesia), anaesthesiaBy: by } : {}),
        ...(step >= 4 ? { endedAt: minsAgo(t.ended), endedBy: by, outcomeSavedAt: minsAgo(153), otNotesChoice: "NOW", wardNotesChoice: "LATER", shiftedToWardAt: minsAgo(150), shiftedToWardBy: by, shiftDelayReason: "Patient observed in OT" } : {}),
      },
    });
    if (!postOp) continue;
    const iso = (x: Date | null) => x?.toISOString() ?? null;
    const copy = buildOtNotesCopy(d.otNotes as OtNotesData, {
      outcome: { eventful: false, reason: "", step: "", intraOp: "", postOp: "" },
      times: { shiftedToOt: iso(a.shiftedToOtAt), begun: iso(c.begunAt), anaesthesia: iso(c.anaesthesiaAt), ended: iso(c.endedAt), aborted: null },
    });
    await prisma.otCase.update({ where: { id: c.id }, data: { otNotes: JSON.stringify(copy), otNotesSavedAt: minsAgo(152), otNotesSavedBy: by } });
    await prisma.ipdForm.create({ data: { admissionId: a.id, key: "otFinal", title: "OT Notes", data: JSON.stringify(copy), frozen: true, frozenAt: minsAgo(152), frozenBy: by } });
  }
  console.log(`Added ${added} test patients; ${PEOPLE.length - added} were already there.`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
