import { requirePermission, userCan } from "@/lib/rbac";
import { loadOtRows } from "@/lib/inpatient-lists";
import { OtClient } from "./OtClient";

export const metadata = { title: "OT" };

export default async function OtPage() {
  const user = await requirePermission("ot.view");
  const rows = await loadOtRows(user);

  return <OtClient rows={rows} canArrange={userCan(user, "ot.arrange")} canProfile={userCan(user, "patients.view")} canIpd={userCan(user, "ipd.view")} />;
}
