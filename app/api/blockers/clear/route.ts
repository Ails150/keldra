import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { actorLabel, resolveWorkspace } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";
import { clearBlocker } from "@/lib/blockers/clear";

// POST { org, blockerId, note? } — mark a hold-up cleared (stops chasing).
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
  const r = await clearBlocker(createAdminClient(), {
    orgId,
    blockerId: String(body.blockerId ?? ""),
    note: cleanText(body.note, 300),
    actor: actorLabel(actor),
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true });
}
