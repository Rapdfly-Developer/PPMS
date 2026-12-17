import { requireUser } from "@/lib/rbac";
import { leavePage, viewPage } from "@/lib/patient-viewers";

/** An open page reports here every few seconds and gets back who else has it open. */
export async function POST(request: Request) {
  const user = await requireUser();
  const body = (await request.json().catch(() => null)) as { id?: unknown; page?: unknown; leave?: unknown } | null;
  const id = body?.id, page = body?.page;
  if (typeof id !== "string" || !/^[\w-]{16,64}$/.test(id)) return Response.json({ error: "Bad request" }, { status: 400 });
  if (body?.leave === true) {
    await leavePage(user, id);
    return Response.json({ viewers: [] });
  }
  if (typeof page !== "string" || page.length > 200) return Response.json({ error: "Bad request" }, { status: 400 });
  return Response.json({ viewers: await viewPage(user, id, page) });
}
