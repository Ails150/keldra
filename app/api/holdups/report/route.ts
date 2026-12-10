import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { accountablePeople, auditReport, holdingBack } from "@/lib/holdups/report";

// GET ?view=holding-back|people|audit&org= — read-only live data for the
// existing Holding back, People and Audit screens in a real workspace.
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const ws = await resolveWorkspace(request, sp.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const admin = createAdminClient();
  try {
    const view = sp.get("view");
    if (view === "holding-back") return NextResponse.json(await holdingBack(admin, ws.orgId));
    if (view === "people") return NextResponse.json({ people: await accountablePeople(admin, ws.orgId) });
    if (view === "audit") return NextResponse.json(await auditReport(admin, ws.orgId));
    return NextResponse.json({ error: "Unknown view." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't load: ${(e as Error).message}` }, { status: 500 });
  }
}
