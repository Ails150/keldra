import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { actorLabel, resolveWorkspace } from "@/lib/auth/workspace";
import { canWrite } from "@/lib/auth/profile";
import { tagActivity } from "@/lib/assets/activity-tag";

// POST { org, taskId, existingAssetId? } — start a Red tag on a programme
// activity, or link an existing unlinked tag to it. Advancing the tag and its
// checklist use the existing /api/assets/tag ladder.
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
  if (!canWrite(actor.role)) return NextResponse.json({ error: "Your role can't change tags." }, { status: 403 });
  const r = await tagActivity(createAdminClient(), {
    orgId,
    taskId: String(body.taskId ?? ""),
    existingAssetId: typeof body.existingAssetId === "string" ? body.existingAssetId : null,
    actor: actorLabel(actor),
    actorOrg: actor.orgName ?? null,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
