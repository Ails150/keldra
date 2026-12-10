import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { listCompanies } from "@/lib/org/companies";

// GET ?org= — the workspace's company list, for pickers.
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  try {
    return NextResponse.json({ companies: await listCompanies(createAdminClient(), ws.orgId) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
