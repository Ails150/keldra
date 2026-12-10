import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { continueAsBlocker } from "@/lib/blockers/held-up";

// POST { org, heldUpId, neededBy } — "Still ongoing": make a NEW normal blocker
// (same owner and details) that counts time only from today. The held-up
// record itself never changes.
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
  try {
    const r = await continueAsBlocker(createAdminClient(), {
      orgId,
      heldUpId: String(body.heldUpId ?? ""),
      neededBy: String(body.neededBy ?? ""),
      actor: actorLabel(actor),
      actorUserId: actor.userId,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
