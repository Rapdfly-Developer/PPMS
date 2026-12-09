/**
 * IPD test data: realistic patients in every IPD tab (Upcoming, Pre-op, Post-op, Conservative, Discharged).
 * Safe to re-run: removes the patients it created before (mobile 98400000xx) and recreates them.
 * Run: npx tsx prisma/seed-ipd-test.ts   (local database only)
 */
import { PrismaClient } from "@prisma/client";
import { generateUDID } from "../src/lib/udid";
import { encryptAadhaar } from "../src/lib/crypto";

const prisma = new PrismaClient();

const day = (offset: number, h = 10, m = 0) => {
  const d = new Date(); d.setDate(d.getDate() + offset); d.setHours(h, m, 0, 0); return d;
};

type Stage = "UPCOMING" | "PREOP_WARD" | "IN_OT" | "POSTOP" | "CONSERVATIVE" | "DISCHARGED_POSTOP" | "DISCHARGED_CONSERVATIVE";

const PEOPLE: {
  name: string; age: number; sex: string; mobile: string; city: string; stage: Stage;
  complaint: string; dx: [string, string, string]; surgery?: string; eye?: string; anaesthesia?: string; implant?: string;
  ward?: string; floor?: string; reason?: string; amount?: number; advance?: number;
}[] = [
  { name: "Lakshmi Narayanan", age: 66, sex: "FEMALE", mobile: "9840000001", city: "Chennai", stage: "UPCOMING", complaint: "Gradual blurring of vision, right eye",
    dx: ["H25.1", "Senile nuclear cataract", "RE"], surgery: "Phacoemulsification with IOL", eye: "RE", anaesthesia: "TOPICAL", implant: "Monofocal foldable IOL", amount: 28000, advance: 10000 },
  { name: "Mohan Raj", age: 59, sex: "MALE", mobile: "9840000002", city: "Coimbatore", stage: "UPCOMING", complaint: "Painless drop in vision, left eye",
    dx: ["H25.0", "Senile incipient cataract", "LE"], surgery: "Phacoemulsification with IOL", eye: "LE", anaesthesia: "LOCAL", implant: "Hydrophobic acrylic IOL", amount: 32000, advance: 12000 },
  { name: "Ramesh Babu", age: 62, sex: "MALE", mobile: "9840000003", city: "Madurai", stage: "PREOP_WARD", complaint: "Reduced vision both eyes, difficulty reading",
    dx: ["H25.9", "Senile cataract, unspecified", "RE"], surgery: "Phacoemulsification with IOL", eye: "RE", anaesthesia: "TOPICAL", implant: "Monofocal foldable IOL",
    ward: "A", floor: "2", reason: "Pre-operative admission for cataract surgery", amount: 26000, advance: 15000 },
  { name: "Kavitha Subramanian", age: 54, sex: "FEMALE", mobile: "9840000004", city: "Trichy", stage: "PREOP_WARD", complaint: "Floaters and flashes, left eye",
    dx: ["H33.0", "Retinal detachment with retinal break", "LE"], surgery: "Vitrectomy with silicone oil", eye: "LE", anaesthesia: "GA", implant: "Silicone oil 1000cs",
    ward: "B", floor: "1", reason: "Pre-operative admission for retinal surgery", amount: 85000, advance: 40000 },
  { name: "Gopalakrishnan S", age: 71, sex: "MALE", mobile: "9840000005", city: "Salem", stage: "IN_OT", complaint: "Painful red eye, high pressure",
    dx: ["H40.2", "Primary angle-closure glaucoma", "LE"], surgery: "Trabeculectomy", eye: "LE", anaesthesia: "LOCAL",
    ward: "A", floor: "2", reason: "Surgical admission for glaucoma", amount: 45000, advance: 20000 },
  { name: "Divya Prakash", age: 38, sex: "FEMALE", mobile: "9840000006", city: "Chennai", stage: "POSTOP", complaint: "Sudden loss of vision, right eye",
    dx: ["H33.0", "Retinal detachment with retinal break", "RE"], surgery: "Scleral buckle", eye: "RE", anaesthesia: "GA", implant: "Silicone band",
    ward: "B", floor: "1", reason: "Surgical admission for retinal detachment", amount: 72000, advance: 30000 },
  { name: "Abdul Rahman", age: 64, sex: "MALE", mobile: "9840000007", city: "Vellore", stage: "POSTOP", complaint: "Cloudy vision, left eye",
    dx: ["H25.1", "Senile nuclear cataract", "LE"], surgery: "Phacoemulsification with IOL", eye: "LE", anaesthesia: "TOPICAL", implant: "Monofocal foldable IOL",
    ward: "A", floor: "2", reason: "Surgical admission for cataract", amount: 27000, advance: 27000 },
  { name: "Meenakshi Sundaram", age: 47, sex: "FEMALE", mobile: "9840000008", city: "Madurai", stage: "CONSERVATIVE", complaint: "Severe eye pain, redness and reduced vision, right eye",
    dx: ["H16.0", "Corneal ulcer", "RE"], ward: "C", floor: "1", reason: "Intensive topical antibiotics and monitoring for corneal ulcer", amount: 18000, advance: 8000 },
  { name: "Senthil Kumar", age: 52, sex: "MALE", mobile: "9840000009", city: "Erode", stage: "CONSERVATIVE", complaint: "Sudden eye pain, headache and halos",
    dx: ["H40.2", "Primary angle-closure glaucoma", "OU"], ward: "C", floor: "1", reason: "IOP control and monitoring", amount: 15000, advance: 5000 },
  { name: "Pushpa Devi", age: 69, sex: "FEMALE", mobile: "9840000010", city: "Chennai", stage: "DISCHARGED_POSTOP", complaint: "Blurred vision, both eyes",
    dx: ["H25.1", "Senile nuclear cataract", "RE"], surgery: "Phacoemulsification with IOL", eye: "RE", anaesthesia: "TOPICAL", implant: "Monofocal foldable IOL",
    ward: "A", floor: "2", reason: "Surgical admission for cataract", amount: 25000, advance: 25000 },
  { name: "Vignesh Anand", age: 29, sex: "MALE", mobile: "9840000011", city: "Chennai", stage: "DISCHARGED_CONSERVATIVE", complaint: "Chemical splash injury, both eyes",
    dx: ["T26.6", "Corrosion of cornea and conjunctival sac", "OU"], ward: "C", floor: "1", reason: "Observation and irrigation after chemical injury", amount: 12000, advance: 12000 },
];

async function main() {
  const doctorUser = await prisma.user.findFirst({ where: { username: "doctor" } });
  if (!doctorUser) throw new Error("Run the main seed first");
  const doctor = await prisma.doctor.findFirst({ where: { userId: doctorUser.id } });
  if (!doctor) throw new Error("Doctor record not found");
  const hospital = await prisma.hospital.findFirst({ where: { shortCode: "SEH" } }) ?? await prisma.hospital.findFirst();
  if (!hospital) throw new Error("No hospital found");

  // Clean up an earlier run
  const old = await prisma.patient.findMany({ where: { mobile: { in: PEOPLE.map((p) => p.mobile) }, doctorId: doctor.id }, select: { id: true } });
  for (const { id } of old) {
    const visits = await prisma.visit.findMany({ where: { patientId: id }, select: { id: true } });
    const vids = visits.map((v) => v.id);
    const adm = await prisma.ipdAdmission.findMany({ where: { visitId: { in: vids } }, select: { id: true } });
    const aids = adm.map((a) => a.id);
    await prisma.otCase.deleteMany({ where: { admissionId: { in: aids } } });
    await prisma.ipdForm.deleteMany({ where: { admissionId: { in: aids } } });
    await prisma.ipdDoctorNote.deleteMany({ where: { admissionId: { in: aids } } });
    await prisma.ipdAdmission.deleteMany({ where: { id: { in: aids } } });
    await prisma.counsellingRecord.deleteMany({ where: { visitId: { in: vids } } });
    await prisma.diagnosis.deleteMany({ where: { visitId: { in: vids } } });
    await prisma.visit.deleteMany({ where: { id: { in: vids } } });
    await prisma.patient.delete({ where: { id } });
  }

  for (const p of PEOPLE) {
    const patient = await prisma.patient.create({
      data: {
        udid: await generateUDID(), doctorId: doctor.id, registeredAtId: hospital.id,
        name: p.name, age: p.age, sex: p.sex, mobile: p.mobile, city: p.city, state: "Tamil Nadu",
        aadhaarEncrypted: encryptAadhaar("123456789012"), complaint: p.complaint, category: "GENERAL",
      },
    });

    const visitDate = day(p.stage === "UPCOMING" ? -2 : p.stage.startsWith("DISCHARGED") ? -9 : -3);
    const visit = await prisma.visit.create({
      data: {
        patientId: patient.id, doctorId: doctor.id, hospitalId: hospital.id, date: visitDate,
        status: "CLOSED", finalizedAt: visitDate, finalizedBy: doctor.name ?? "Doctor",
        surgeryAdvised: !!p.surgery, advisedSurgeryName: p.surgery ?? null, advisedSurgeryEye: p.eye ?? null,
        advisedSurgeryAnaesthesia: p.anaesthesia ?? null, advisedSurgeryImplant: p.implant ?? null,
        advisedSurgeryDate: p.stage === "UPCOMING" ? day(p.age % 3 + 3) : null,
      },
    });
    await prisma.diagnosis.create({
      data: { visitId: visit.id, icd10Code: p.dx[0], description: p.dx[1], laterality: p.dx[2], confirmedAt: visitDate },
    });

    // Counselling record for surgical patients (Upcoming list and pre-op import)
    if (p.surgery) {
      await prisma.counsellingRecord.create({
        data: {
          visitId: visit.id, paymentType: "NON_INSURANCE", paymentMode: "OUT_OF_POCKET",
          laterality: p.eye, procedure: p.surgery, anaesthesia: p.anaesthesia, iolType: p.implant ?? null,
          estimateAmount: p.amount, advancePaid: p.advance, fitForSurgery: true, eligibleForSurgery: true,
          dateOfSurgery: p.stage === "UPCOMING" ? day(p.age % 3 + 3) : p.stage === "PREOP_WARD" ? day(1) : day(-1),
          status: "CONFIRMED", submittedAt: visitDate,
        },
      });
    }
    if (p.stage === "UPCOMING") continue;

    const discharged = p.stage.startsWith("DISCHARGED");
    const status = p.stage === "IN_OT" ? "IN_OT" : p.stage === "POSTOP" ? "POST_OP" : discharged ? "DISCHARGED" : "ADMITTED";
    const admittedOn = p.stage === "PREOP_WARD" || p.stage === "CONSERVATIVE" ? day(0, 8) : day(-1, 8);
    const adm = await prisma.ipdAdmission.create({
      data: {
        visitId: visit.id, patientId: patient.id,
        admissionType: p.surgery ? "PRE_OP" : "CONSERVATIVE", admissionReason: p.reason ?? null,
        admittedOn: discharged ? day(-6, 8) : admittedOn, expectedDischarge: day(discharged ? -3 : 2),
        ward: p.ward ?? null, floor: p.floor ?? null, wardType: p.sex === "FEMALE" ? "FEMALE" : "MALE",
        fileNo: `IP-${p.mobile.slice(-3)}`, admittedByName: doctor.name ?? "Doctor",
        counsellingVisitId: p.surgery ? visit.id : null, surgery: p.surgery ?? null, laterality: p.eye ?? null,
        implant: p.implant ?? null, anaesthesia: p.anaesthesia ?? null,
        surgeryDate: p.surgery ? (p.stage === "PREOP_WARD" ? day(1) : day(discharged ? -5 : -1)) : null,
        status,
        shiftedToOtAt: status === "IN_OT" ? day(0, 9) : status === "POST_OP" ? day(-1, 9) : discharged && p.surgery ? day(-5, 9) : null,
        returnedFromOtAt: status === "POST_OP" ? day(-1, 11) : discharged && p.surgery ? day(-5, 11) : null,
        dischargedAt: discharged ? day(-3, 12) : null, dischargedBy: discharged ? (doctor.name ?? "Doctor") : null,
        dischargeNotes: discharged ? "Recovered well. Advised to continue medicines and review in one week." : null,
      },
    });

    if (p.surgery && (status === "IN_OT" || status === "POST_OP" || (discharged && p.surgery))) {
      await prisma.otCase.create({
        data: {
          admissionId: adm.id,
          confirmedAt: day(-1, 8), confirmedBy: doctor.name ?? "Doctor",
          begunAt: status === "IN_OT" ? day(0, 9, 30) : day(-1, 9, 30), begunBy: doctor.name ?? "Doctor",
          endedAt: status === "IN_OT" ? null : day(-1, 10, 30), endedBy: status === "IN_OT" ? null : (doctor.name ?? "Doctor"),
        },
      });
    }
  }
  console.log(`Created ${PEOPLE.length} IPD test patients.`);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
