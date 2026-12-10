import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { listCompanies } from "@/lib/org/companies";
import { CAN_SET_OWNER } from "@/lib/programme/server";

// GET ?org= — the workspace's company list (one name per company after
// corrections) and the corrections made, newest first.
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  try {
    const listing = await listCompanies(createAdminClient(), ws.orgId);
    return NextResponse.json({
      ...listing,
      canCorrect: CAN_SET_OWNER.has(ws.actor.role),
      canReverse: ws.actor.role === "org_admin" || ws.actor.role === "superadmin",
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
