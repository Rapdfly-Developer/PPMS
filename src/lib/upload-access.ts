import { userCan, type SessionUser } from "@/lib/rbac";
import { canRecordRefraction } from "@/lib/refraction-access";

/** Permissions whose screens attach files: reports, signed consents, payment documents, photos in the patient file. */
const ATTACH = ["counselling.edit", "counselling.reports", "ipd.edit", "ot.notes"];

/** May upload clinical files and read AR slips / implant labels (shared by /api/uploads and /api/extract). */
export function canUploadClinical(user: SessionUser): boolean {
  return user.role === "DOCTOR" || user.role === "HOSPITAL" || canRecordRefraction(user) || ATTACH.some((p) => userCan(user, p));
}
