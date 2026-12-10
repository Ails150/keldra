import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";
import { CAN_SET_OWNER, workspaceProject, workspaceTask } from "@/lib/programme/server";

// POST { org, taskId, qty, unit } — set or change an activity's planned
// quantity and unit (e.g. 1,200 m of cable). Each change is a new row in
// programme_task_plans (append-only) with who set it and when; the newest
// counts. Kept apart from the programme itself, so a re-import never
// overwrites it.
export async function POST(request: NextRequest) {
  let body: { org?: string; taskId?: string; qty?: unknown; unit?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (!CAN_SET_OWNER.has(actor.role)) {
    return NextResponse.json({ error: "Only an admin or manager can set the planned quantity." }, { status: 403 });
  }

  const qty = Number(body.qty);
  const unit = cleanText(body.unit, 20);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 1e9) {
    return NextResponse.json({ error: "The planned quantity must be more than 0." }, { status: 400 });
  }
  if (!unit) return NextResponse.json({ error: "Add the unit, e.g. m, nr, m², t." }, { status: 400 });

  const admin = createAdminClient();
  const project = await workspaceProject(admin, orgId);
  if (!project) return NextResponse.json({ error: "No project in this workspace." }, { status: 404 });
  const task = await workspaceTask(admin, project.id, String(body.taskId ?? ""));
  if (!task) return NextResponse.json({ error: "Activity not found in this programme." }, { status: 404 });

  const { data: cur } = await admin
    .from("programme_task_plans")
    .select("planned_qty, unit")
    .eq("task_id", task.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const rounded = Math.round(qty * 1000) / 1000;
  if (cur && Number(cur.planned_qty) === rounded && cur.unit === unit) {
    return NextResponse.json({ ok: true, unchanged: true });
  }

  const { error } = await admin.from("programme_task_plans").insert({
    org_id: orgId,
    project_id: project.id,
    task_id: task.id,
    planned_qty: rounded,
    unit,
    set_by_user: actor.userId,
    set_by_name: actorLabel(actor),
  });
  if (error) return NextResponse.json({ error: `Couldn't save the planned quantity: ${error.message}` }, { status: 500 });
  return NextResponse.json({ ok: true, previous: cur ? { qty: Number(cur.planned_qty), unit: cur.unit } : null });
}
