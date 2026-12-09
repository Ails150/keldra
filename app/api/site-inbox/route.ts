import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { loadWorkspace } from "@/lib/site-inbox/load";

// GET ?org= — the live workspace: forwarding address, project, open blockers
// (with "Who owns this?"), Unfiled queue, recent summaries, progress count.
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  try {
    const data = await loadWorkspace(createAdminClient(), ws.orgId);
    return NextResponse.json({ ...data, role: ws.actor.role, canAdmin: ws.actor.role === "org_admin" || ws.actor.role === "superadmin" });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
