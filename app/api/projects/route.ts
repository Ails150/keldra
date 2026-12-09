import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";

// POST { name } — an org_admin in an empty workspace creates its project (from
// the phone or the web). Refused once the workspace already has one.
export async function POST(request: NextRequest) {
  let body: { name?: string; org?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  if (ws.actor.role !== "org_admin" && ws.actor.role !== "superadmin") {
    return NextResponse.json({ error: "Only an org admin can create the project." }, { status: 403 });
  }
  const name = cleanText(body.name, 120);
  if (!name) return NextResponse.json({ error: "Give the project a name." }, { status: 400 });

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("projects")
    .select("id, name")
    .eq("org_id", ws.orgId)
    .limit(1)
    .maybeSingle<{ id: string; name: string }>();
  if (existing) {
    return NextResponse.json({ error: `This workspace already has a project: ${existing.name}.` }, { status: 409 });
  }
  const { data, error } = await admin
    .from("projects")
    .insert({ org_id: ws.orgId, name })
    .select("id, name")
    .single<{ id: string; name: string }>();
  if (error || !data) return NextResponse.json({ error: error?.message ?? "Couldn't create the project." }, { status: 500 });
  return NextResponse.json({ ok: true, project: data });
}
