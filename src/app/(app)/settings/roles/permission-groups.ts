export type RoleWithPerms = {
  id: string;
  name: string;
  label: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  color: string;
  createdAt: Date;
  /** Null for system and older shared roles; set for roles a doctor created. */
  createdByDoctorId: string | null;
  permissionKeys: string[];
  totalPerms: number;
};

export const PERMISSION_GROUPS: {
  category: string;
  permissions: { key: string; label: string; description: string }[];
}[] = [
  // ── Dashboard ────────────────────────────────────────────────────────────
  {
    category: "Dashboard",
    permissions: [
      { key: "dashboard.view", label: "View Dashboard", description: "Access the main dashboard and summary widgets" },
    ],
  },

  // ── Today's Queue ──────────────────────────────────────────────────────────────────
  {
    category: "Today's Queue",
    permissions: [
      { key: "opd.view",             label: "View Today's Queue",    description: "See the queue and the partial-dispense list" },
      { key: "opd.walkin.create",    label: "Add Walk-in Patient",   description: "Start a new encounter from the Today's Queue screen" },
      { key: "opd.queue.manage",     label: "Manage Queue",          description: "Move a waiting patient back to their appointment time" },
      { key: "opd.dispense",         label: "Mark Dispensed",        description: "Move a patient to fully dispensed status" },
      { key: "opd.partialDispense",  label: "Partial Dispense",      description: "Move a patient to partial-dispense (awaiting investigations)" },
    ],
  },

  // ── Appointments ─────────────────────────────────────────────────────────
  {
    category: "Appointments",
    permissions: [
      { key: "appointments.view",   label: "View Appointments",   description: "See appointment list and details" },
      { key: "appointments.create", label: "Book Appointments",   description: "Schedule new appointments" },
      { key: "appointments.edit",   label: "Edit Appointments",   description: "Modify appointment details and status" },
      { key: "appointments.cancel", label: "Cancel Appointments", description: "Cancel an existing appointment" },
      { key: "appointments.noshow", label: "Mark No-Show",        description: "Mark a confirmed appointment as no-show" },
    ],
  },

  // ── Patient Records ───────────────────────────────────────────────────────
  {
    category: "Patient Records",
    permissions: [
      { key: "patients.view",   label: "View Patients",     description: "Browse and search the patient directory" },
      { key: "patients.create", label: "Register Patients", description: "Create new patient records" },
      { key: "patients.edit",   label: "Edit Patient Info", description: "Update demographics, contact details and notes" },
      { key: "patients.delete", label: "Delete Patients",   description: "Permanently remove a patient record and all associated data" },
    ],
  },

  // ── EMR — Access & Print ──────────────────────────────────────────────────
  {
    category: "EMR — Access & Print",
    permissions: [
      { key: "emr.view",   label: "View EMR",           description: "Open and read a patient's electronic medical record" },
      { key: "emr.create", label: "Create EMR Visit",   description: "Open a new consultation visit in the EMR" },
      { key: "emr.edit",   label: "Edit EMR (Full)",    description: "Edit all sections of the EMR; overrides section-level restrictions" },
      { key: "emr.print",  label: "Print / Export EMR", description: "Generate and download prescription and summary PDFs" },
      { key: "emr.copilot.view", label: "AI Copilot",  description: "Access the AI clinical copilot tab in the EMR" },
      { key: "emr.chatbot.view", label: "Vili Chat",   description: "Ask Vili Chat medical questions and questions about the open patient's record" },
    ],
  },

  // ── EMR — General Examination Tab ────────────────────────────────────────
  {
    category: "EMR — General Examination",
    permissions: [
      { key: "emr.general.view", label: "View General Exam",     description: "Read the chief complaint, history, systemic exam and vitals" },
      { key: "emr.general.edit", label: "Edit General Exam",     description: "Enter and update chief complaint, history and examination findings" },
    ],
  },

  // ── EMR — Ophthalmic: Visual Acuity ─────────────────────────────────────
  {
    category: "EMR — Ophthalmic: Visual Acuity",
    permissions: [
      { key: "emr.va.view", label: "View Visual Acuity",  description: "Read distance and near VA, pin-hole and PH unaided values" },
      { key: "emr.va.edit", label: "Record Visual Acuity", description: "Enter and update unaided, BCVA and pin-hole VA readings" },
    ],
  },

  // ── EMR — Ophthalmic: Refraction ─────────────────────────────────────────
  {
    category: "EMR — Ophthalmic: Refraction",
    permissions: [
      { key: "refraction.view",    label: "View Refraction",    description: "Read refraction values (Sph, Cyl, Axis, Add)" },
      { key: "refraction.create",  label: "Record Refraction",  description: "Enter a new refraction record" },
      { key: "refraction.edit",    label: "Edit Refraction",    description: "Modify an existing refraction record" },
      { key: "emr.refraction.edit",label: "Override Refraction","description": "Edit refraction data directly within the EMR visit (refractionist-level override)" },
    ],
  },

  // ── EMR — Ophthalmic: IOP & Gonioscopy ──────────────────────────────────
  {
    category: "EMR — Ophthalmic: IOP & Gonioscopy",
    permissions: [
      { key: "emr.iop.view", label: "View IOP / Gonioscopy",   description: "Read intra-ocular pressure readings and gonioscopy notes" },
      { key: "emr.iop.edit", label: "Record IOP / Gonioscopy", description: "Enter and update IOP readings and gonioscopy findings" },
    ],
  },

  // ── EMR — Ophthalmic: Colour / Contrast Vision ───────────────────────────
  {
    category: "EMR — Ophthalmic: Colour Vision",
    permissions: [
      { key: "emr.colour.view", label: "View Colour Vision",   description: "Read colour vision and contrast sensitivity test results" },
      { key: "emr.colour.edit", label: "Record Colour Vision", description: "Enter colour vision, Ishihara and contrast sensitivity findings" },
    ],
  },

  // ── EMR — Ophthalmic: Anterior Segment ───────────────────────────────────
  {
    category: "EMR — Ophthalmic: Anterior Segment",
    permissions: [
      { key: "emr.anterior.view", label: "View Anterior Segment",   description: "Read slit-lamp anterior segment findings" },
      { key: "emr.anterior.edit", label: "Record Anterior Segment", description: "Enter cornea, lens, iris, AC angle and adnexa findings" },
    ],
  },

  // ── EMR — Ophthalmic: Posterior Segment ──────────────────────────────────
  {
    category: "EMR — Ophthalmic: Posterior Segment",
    permissions: [
      { key: "emr.posterior.view", label: "View Posterior Segment",   description: "Read fundus and vitreous examination findings" },
      { key: "emr.posterior.edit", label: "Record Posterior Segment", description: "Enter disc, macula, vessels and vitreous findings" },
    ],
  },

  // ── EMR — Ophthalmic: Oculoplasty ────────────────────────────────────────
  {
    category: "EMR — Ophthalmic: Oculoplasty",
    permissions: [
      { key: "emr.oculoplasty.view", label: "View Oculoplasty",   description: "Read deviation, EOM and exophthalmometry findings" },
      { key: "emr.oculoplasty.edit", label: "Record Oculoplasty", description: "Enter deviation, EOM and exophthalmometry findings" },
    ],
  },

  // ── EMR — Assessment & Diagnoses ─────────────────────────────────────────
  {
    category: "EMR — Assessment & Diagnoses",
    permissions: [
      { key: "emr.assessment.view", label: "View Assessment",    description: "Read the diagnosis list and assessment notes for a visit" },
      { key: "emr.assessment.edit", label: "Edit Assessment",    description: "Add, update or remove diagnoses and assessment notes" },
    ],
  },

  // ── EMR — Plan & Prescriptions ───────────────────────────────────────────
  {
    category: "EMR — Plan & Prescriptions",
    permissions: [
      { key: "emr.plan.view",        label: "View Plan / Prescriptions",   description: "Read the treatment plan, medications and follow-up instructions" },
      { key: "emr.plan.edit",        label: "Edit Plan / Prescriptions",   description: "Add or modify the treatment plan and follow-up" },
      { key: "emr.medications.view", label: "View Medications",            description: "Read the medication list for a visit" },
      { key: "emr.medications.edit", label: "Prescribe / Edit Medications","description": "Add, edit or delete medications in the prescription" },
    ],
  },

  // ── Investigations ────────────────────────────────────────────────────────
  {
    category: "Investigations",
    permissions: [
      { key: "investigations.view",   label: "View Investigations",  description: "See ordered investigations and their current status" },
      { key: "investigations.create", label: "Order Investigations", description: "Place new investigation orders from the EMR" },
      { key: "investigations.edit",   label: "Edit Investigations",  description: "Update investigation status, notes and results" },
      { key: "emr.labReports.upload", label: "Upload Lab Reports",   description: "Attach result files (PDF, image) to investigation orders" },
      { key: "emr.labReports.edit",   label: "Edit Lab Reports",     description: "Remove or replace uploaded investigation result files" },
    ],
  },

  // ── Follow-ups ────────────────────────────────────────────────────────────
  {
    category: "Follow-ups",
    permissions: [
      { key: "followups.view", label: "View Follow-ups", description: "See the follow-up worklist and upcoming recall appointments" },
      { key: "followups.edit", label: "Edit Follow-ups", description: "Update follow-up status, schedule and notes" },
    ],
  },

  // ── Counselling ───────────────────────────────────────────────────────────
  {
    category: "Counselling",
    permissions: [
      { key: "counselling.view",     label: "View Counselling",          description: "See patients advised surgery, their counselling status and sheets" },
      { key: "counselling.edit",     label: "Fill Counselling",          description: "Fill the counselling sheet, consents, education and diet, advance and pre-op time; reschedule a no-show" },
      { key: "counselling.reports",  label: "Upload Reports",            description: "Upload investigation reports from the counselling screen" },
      { key: "counselling.addInvestigations", label: "Add Investigations", description: "Order more investigations from the counselling screen (in view of)" },
      { key: "counselling.fit",      label: "Proceed for Eligibility",   description: "Mark the patient fit to proceed once the reports are seen, revert or reopen it, or mark the date not confirmed" },
      { key: "counselling.print",    label: "Print Counselling",         description: "Print the counselling sheet, consents, education and diet" },
    ],
  },

  // ── IPD ───────────────────────────────────────────────────────────────────
  {
    category: "IPD",
    permissions: [
      { key: "ipd.view",        label: "View IPD",               description: "See admitted patients, today's IPD list in Today's Queue, and open the patient file" },
      { key: "ipd.admit",       label: "Admit Patient",          description: "Use the Admit tab in the EMR, and change the type of admission" },
      { key: "ipd.edit",        label: "Fill Patient File",      description: "Fill, freeze and attach photos to the patient file forms; treatment, nurse notes, ward, floor and file no." },
      { key: "ipd.doctorNotes", label: "Write Doctor's Notes",   description: "Add and edit Doctor's Notes in the patient file, with their medicine changes" },
      { key: "ipd.shiftOt",     label: "Shift to OT",            description: "Shift the file to OT, and send an aborted patient to OT again" },
      { key: "ipd.discharge",   label: "Discharge",              description: "Sign the discharge summary with OTP, discharge the patient and send the file to the Patient Library" },
      { key: "ipd.print",       label: "Print Patient File",     description: "Print consents, OT notes and the discharge summary from the patient file" },
    ],
  },

  // ── OT ────────────────────────────────────────────────────────────────────
  {
    category: "OT",
    permissions: [
      { key: "ot.view",      label: "View OT",              description: "See the OT lists, today's OT list in Today's Queue, and open the OT file" },
      { key: "ot.arrange",   label: "Arrange OT Order",     description: "Drag the patient cards to set who goes first" },
      { key: "ot.verify",    label: "Verify Forms in OT",   description: "Unfreeze, verify and freeze the forms in OT and give the final confirmation" },
      { key: "ot.operate",   label: "Run the Operation",    description: "Begin operation, anaesthesia, end operation, abort, and record the status; correct or uncheck these steps" },
      { key: "ot.notes",     label: "Complete OT Notes",    description: "Fill and freeze the OT notes, fill post-op notes, and forms opened for editing in OT" },
      { key: "ot.shiftWard", label: "Shift to Ward",        description: "Shift the file back to the IPD ward after the operation" },
      { key: "ot.print",     label: "Print OT File",        description: "Print the OT notes, consents and discharge summary from the OT file" },
    ],
  },

  // ── Reports & Analytics ───────────────────────────────────────────────────
  {
    category: "Reports & Analytics",
    permissions: [
      { key: "reports.view",   label: "View Analytics",  description: "Access reports, charts and statistical dashboards" },
      { key: "reports.export", label: "Export Reports",  description: "Download reports as CSV or PDF" },
    ],
  },

  // ── Availability ──────────────────────────────────────────────────────────
  {
    category: "Availability",
    permissions: [
      { key: "availability.view",   label: "View Availability",   description: "See doctor and slot availability calendars" },
      { key: "availability.manage", label: "Manage Availability", description: "Create, edit and block availability slots" },
    ],
  },

  // ── Settings & Administration ─────────────────────────────────────────────
  {
    category: "Settings & Administration",
    permissions: [
      { key: "settings.view",   label: "View Settings",    description: "Read clinic settings and configuration" },
      { key: "settings.manage", label: "Manage Settings",  description: "Update clinic name, hospital details, working hours and preferences" },
      { key: "hospital.manage", label: "Manager", description: "Access Manager to configure availability and slots" },
      { key: "manager.usersLog", label: "View Users Log", description: "Open the Users log in Manager: what everyone at the hospital did, day by day" },
    ],
  },

  // ── Users & Roles ─────────────────────────────────────────────────────────
  {
    category: "Users & Roles",
    permissions: [
      { key: "users.manage", label: "Manage Users", description: "Invite, edit and deactivate staff accounts" },
      { key: "roles.manage", label: "Manage Roles", description: "Create and configure permission roles (Doctor only)" },
    ],
  },

  // ── Plugins ───────────────────────────────────────────────────────────────
  {
    category: "Plugins",
    permissions: [
      { key: "plugins.view",   label: "View Plugins",   description: "See installed plugins and their status" },
      { key: "plugins.manage", label: "Manage Plugins", description: "Install, enable, disable and configure plugins" },
    ],
  },
];

/**
 * Permissions whose pages stay Doctor-only (they run on the doctor's own
 * account), so they are not offered as toggles for other roles. They remain in
 * PERMISSION_GROUPS so seeding and stored role sets are unaffected.
 */
export const DOCTOR_ONLY_PERMISSIONS = new Set([
  "hospital.manage",
  "availability.view", "availability.manage",
  "users.manage", "roles.manage",
  "plugins.view", "plugins.manage",
]);

/** The permission groups shown as toggles in the role editors. */
export const VISIBLE_PERMISSION_GROUPS = PERMISSION_GROUPS
  .map((g) => ({ ...g, permissions: g.permissions.filter((p) => !DOCTOR_ONLY_PERMISSIONS.has(p.key)) }))
  .filter((g) => g.permissions.length > 0);

const VISIBLE_KEYS = new Set(VISIBLE_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key)));

/**
 * How many of these keys are visible toggles. Stored sets can also hold keys
 * with no toggle (Doctor-only ones, or retired ones such as billing.*), which
 * would otherwise inflate the "x / y" count.
 */
export function countVisiblePermissions(keys: Iterable<string>): number {
  let n = 0;
  for (const k of keys) if (VISIBLE_KEYS.has(k)) n++;
  return n;
}
