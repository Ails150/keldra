import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";
import { CAN_SET_OWNER, ownerFromRow, workspaceProject, workspaceTask } from "@/lib/programme/server";

// POST { org, taskId, name, company, email? } — set or change who is accountable
// for a programme activity and which company does the work. Each change is a new
// row (programme_task_owners is append-only): the current owner is the newest,
// and the history keeps every earlier one with who set it and when.
export async function POST(request: NextRequest) {
  let body: { org?: string; taskId?: string; name?: unknown; company?: unknown; email?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (!CAN_SET_OWNER.has(actor.role)) {
    return NextResponse.json({ error: "Only an admin or manager can set an activity's owner." }, { status: 403 });
  }

  const name = cleanText(body.name, 120);
  const company = cleanText(body.company, 120);
  const emailRaw = cleanText(body.email, 200);
  if (!name) return NextResponse.json({ error: "Add the accountable person's name." }, { status: 400 });
  if (!company) return NextResponse.json({ error: "Add the company doing the work." }, { status: 400 });
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "That email address doesn't look right." }, { status: 400 });
  }

  const admin = createAdminClient();
  const project = await workspaceProject(admin, orgId);
  if (!project) return NextResponse.json({ error: "No project in this workspace." }, { status: 404 });
  const task = await workspaceTask(admin, project.id, String(body.taskId ?? ""));
  if (!task) return NextResponse.json({ error: "Activity not found in this programme." }, { status: 404 });

  // Same as the current owner? Nothing to record.
  const { data: cur } = await admin
    .from("programme_task_owners")
    .select("accountable_name, accountable_email, company, set_by_name, created_at")
    .eq("task_id", task.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (
    cur &&
    cur.accountable_name === name &&
    cur.company === company &&
    (cur.accountable_email ?? null) === email
  ) {
    return NextResponse.json({ ok: true, unchanged: true, owner: ownerFromRow(cur) });
  }

  const { data: row, error } = await admin
    .from("programme_task_owners")
    .insert({
      org_id: orgId,
      project_id: project.id,
      task_id: task.id,
      accountable_name: name,
      accountable_email: email,
      company,
      set_by_user: actor.userId,
      set_by_name: actorLabel(actor),
    })
    .select("accountable_name, accountable_email, company, set_by_name, created_at")
    .single();
  if (error || !row) return NextResponse.json({ error: `Couldn't save the owner: ${error?.message ?? "unknown"}` }, { status: 500 });
  return NextResponse.json({ ok: true, owner: ownerFromRow(row), previous: cur ? ownerFromRow(cur) : null });
}
