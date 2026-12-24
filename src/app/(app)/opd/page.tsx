import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { requirePermission, scopeDoctorId, userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { closeEndedSessions } from "@/lib/sessionClose";
import { loadIpdReviewRows, loadOtRows } from "@/lib/inpatient-lists";
import { DoctorDashboard } from "@/app/(app)/dashboard/DoctorDashboard";
import { HospitalDashboard } from "@/app/(app)/dashboard/HospitalDashboard";

export default async function OpdPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await requirePermission("opd.view");
  const { tab } = await searchParams;

  if (user.role === "DOCTOR") {
    const doctorId = scopeDoctorId(user);
    const hospCount = await prisma.doctorHospitalLink.count({
      where: { doctorId, active: true },
    });
    if (hospCount === 0) redirect("/settings?section=add-hospital");
  }

  await closeEndedSessions();

  if (user.role !== "DOCTOR" && !user.hospitalId) return <NoHospitalAssigned />;

  // IPD patients due for review today and today's OT list for their tabs, only for those who can open the modules
  const ipdRows = userCan(user, "ipd.view") ? await loadIpdReviewRows(user) : undefined;
  const otRows = userCan(user, "ot.view") ? await loadOtRows(user, true) : undefined;

  if (user.role !== "DOCTOR" && user.hospitalId) {
    return <HospitalDashboard user={user} hospitalId={user.hospitalId} returnTo="/opd" ipdRows={ipdRows} otRows={otRows} />;
  }
  return <DoctorDashboard user={user} doctorId={scopeDoctorId(user)} tab={tab} returnTo="/opd" ipdRows={ipdRows} otRows={otRows} />;
}

function NoHospitalAssigned() {
  return (
    <div className="fade-in">
      <div className="rounded-xl border border-[var(--color-border)] bg-white p-10 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--color-surface-sunken)]">
          <Building2 size={20} className="text-[var(--color-ink-400)]" />
        </div>
        <p className="text-sm font-semibold text-[var(--color-ink-800)]">No hospital assigned</p>
        <p className="mx-auto mt-1 max-w-sm text-xs text-[var(--color-ink-400)]">
          Your account isn&apos;t linked to a hospital yet, so there is no queue to show.
          Ask your doctor or administrator to assign one in Settings → Users.
        </p>
      </div>
    </div>
  );
}
