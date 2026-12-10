import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { actorLabel, resolveWorkspace } from "@/lib/auth/workspace";
import { linkBlockerToActivity } from "@/lib/blockers/activity-link";

// POST { org, blockerId, taskId | null } — link a blocker to the programme
// activity it holds up (or unlink it). Recorded in the blocker's history.
export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, String(body.org ?? ""));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (actor.role === "viewer") return NextResponse.json({ error: "Your role is read-only." }, { status: 403 });
  const taskId = typeof body.taskId === "string" && body.taskId ? body.taskId : null;
  const r = await linkBlockerToActivity(createAdminClient(), {
    orgId,
    blockerId: String(body.blockerId ?? ""),
    taskId,
    actor: actorLabel(actor),
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, activity: r.activity });
}
