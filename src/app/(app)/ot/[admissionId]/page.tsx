import { notFound, redirect } from "next/navigation";
import { requirePermission, userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { loadIpdFileData } from "@/lib/ipd-file-data";
import { isCustomKey, OT_HIDDEN_TABS, tabsFor } from "@/lib/ipd";
import { isV2, type OtNotesData } from "@/lib/ipd-forms";
import { isOtNotesCopy, otVerified } from "@/lib/ot";
import { OtFile, type OtCaseData } from "./OtFile";
import { withDoctorTitles } from "@/lib/doctor-titles";
import { loadCounsellingDetail } from "@/lib/counselling-detail";
import { visitRecordScope } from "@/lib/patient-access";

export const metadata = { title: "OT File" };

export default async function OtFilePage({ params, searchParams }: { params: Promise<{ admissionId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { admissionId } = await params;
  const { tab } = await searchParams;
  const user = await requirePermission("ot.view");
  const d = await loadIpdFileData(admissionId, user, "/ot");
  // Only files that were shifted to OT open here (Upcoming are placeholders)
  if (!d) notFound();
  if (!d.shiftedToOtAt) redirect("/ot");

  const c = await prisma.otCase.upsert({ where: { admissionId }, create: { admissionId }, update: {} });
  const discharge = await prisma.ipdForm.findUnique({ where: { admissionId_key: { admissionId, key: "discharge" } }, select: { updatedAt: true } });

  const parse = (s: string | null) => { if (!s) return null; try { return JSON.parse(s); } catch { return null; } };
  const notes = parse(c.otNotes);
  const draftRow = d.forms.find((f) => f.key === "otNotes")?.data;
  const preset = d.defaults.otNotes as OtNotesData;
  const draft: OtNotesData = isV2(draftRow) ? { ...preset, ...(draftRow as OtNotesData) } : preset;

  const iso = (x: Date | null) => x?.toISOString() ?? null;
  const oc: OtCaseData = await withDoctorTitles(d.visitId, {
    verified: otVerified(c.verified, d.forms),
    confirmedAt: iso(c.confirmedAt), confirmedBy: c.confirmedBy,
    begunAt: iso(c.begunAt), begunBy: c.begunBy,
    anaesthesiaAt: iso(c.anaesthesiaAt), anaesthesiaBy: c.anaesthesiaBy, anaesthesiaDelayReason: c.anaesthesiaDelayReason,
    endedAt: iso(c.endedAt), endedBy: c.endedBy,
    abortedAt: iso(c.abortedAt), abortedBy: c.abortedBy, abortReason: c.abortReason, abortStep: c.abortStep,
    outcomeSavedAt: iso(c.outcomeSavedAt),
    eventful: c.eventful, eventReason: c.eventReason ?? "", eventStep: c.eventStep ?? "",
    intraOp: c.intraOpManagement ?? "", postOp: c.postOpManagement ?? "",
    otNotesChoice: c.otNotesChoice, wardNotesChoice: c.wardNotesChoice,
    otNotes: isOtNotesCopy(notes) ? notes : null, otNotesSavedAt: iso(c.otNotesSavedAt), otNotesSavedBy: c.otNotesSavedBy,
    shiftedToWardAt: iso(c.shiftedToWardAt), shiftedToWardBy: c.shiftedToWardBy, shiftDelayReason: c.shiftDelayReason,
    dischargedFromOt: c.dischargedFromOt,
    dischargeSavedInOt: !!(discharge && c.endedAt && discharge.updatedAt > c.endedAt),
  });

  // The forms to verify again: the file's forms for its admission type, plus custom ones
  const items = [
    ...tabsFor(d.type, d.fileTabs).filter((f) => !OT_HIDDEN_TABS.includes(f.key)).map((f) => ({ key: f.key as string, title: f.title, display: !!f.display })),
    ...d.forms.filter((f) => isCustomKey(f.key)).map((f) => ({ key: f.key, title: f.title, display: false })),
  ];

  // Completed: the counselling done for this operation is shown with the OT and discharge notes
  const scope = c.shiftedToWardAt && !c.abortedAt && d.counsellingVisitId ? await visitRecordScope(user) : null;
  const counselling = scope && d.counsellingVisitId ? await loadCounsellingDetail(d.counsellingVisitId, user, scope) : null;

  // While the forms are checked: the counselling sheet itself, to edit once it is unfrozen
  const sheetScope = d.status === "IN_OT" && !c.confirmedAt && d.counsellingVisitId && d.fileTabs.includes("counselling") && userCan(user, "counselling.edit") ? await visitRecordScope(user) : null;
  const sheetData = sheetScope && d.counsellingVisitId ? await loadCounsellingDetail(d.counsellingVisitId, user, sheetScope) : null;

  return (
    <OtFile
      counselling={counselling}
      startTab={tab === "counselling" || tab === "discharge" ? tab : "notes"}
      d={{ ...d, counsellingDetail: sheetData ? { data: sheetData, canEdit: true } : null, canPrint: userCan(user, "ot.print") }}
      oc={oc}
      items={items}
      draft={draft}
      can={{
        verify: userCan(user, "ot.verify"),
        operate: userCan(user, "ot.operate"),
        notes: userCan(user, "ot.notes"),
        shiftWard: userCan(user, "ot.shiftWard"),
        shiftOt: userCan(user, "ipd.shiftOt"),
        discharge: userCan(user, "ipd.discharge"),
        ipd: userCan(user, "ipd.view"),
        profile: userCan(user, "patients.view"),
      }}
    />
  );
}
