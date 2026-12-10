import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { workspaceProject } from "@/lib/programme/server";

// GET ?org=&q= — up to 20 programme activities whose ID or name matches, for
// small pickers (e.g. "Which activity?" on a held-up record).
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 60);
  const admin = createAdminClient();
  const project = await workspaceProject(admin, ws.orgId);
  if (!project || q.length < 2) return NextResponse.json({ tasks: [] });
  const like = `%${q.replace(/[%_\\,()]/g, (c) => `\\${c}`)}%`;
  const { data, error } = await admin
    .from("programme_tasks")
    .select("id, code, name")
    .eq("project_id", project.id)
    .is("removed_at", null)
    .or(`code.ilike.${like},name.ilike.${like}`)
    .order("code")
    .limit(20);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ tasks: data ?? [] });
}
