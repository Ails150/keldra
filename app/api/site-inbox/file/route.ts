import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { appendBlockerEvent } from "@/lib/blockers/events";
import { processSummary } from "@/lib/site-inbox/ingest";

// File an Unfiled email: onto a blocker picked from the dropdown, or split it
// as a site summary (a person has looked at it, so the sender check is theirs).
export async function POST(request: NextRequest) {
  let body: { org?: string; unfiledId?: string; blockerId?: string; action?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (actor.role === "viewer" || actor.role === "field") {
    return NextResponse.json({ error: "Only managers and admins can file email." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: u } = await admin
    .from("inbound_unfiled")
    .select("id, from_email, subject, body_text, filed_at")
    .eq("id", String(body.unfiledId ?? ""))
    .eq("org_id", orgId)
    .maybeSingle<{ id: string; from_email: string | null; subject: string | null; body_text: string | null; filed_at: string | null }>();
  if (!u) return NextResponse.json({ error: "That email isn't in this workspace's Unfiled queue." }, { status: 404 });
  if (u.filed_at) return NextResponse.json({ error: "Already filed." }, { status: 409 });

  const stamp = { filed_by: actor.userId, filed_at: new Date().toISOString() };

  if (body.action === "summary") {
    try {
      const r = await processSummary(admin, {
        orgId,
        resendEmailId: null,
        fromEmail: u.from_email ?? "",
        subject: u.subject ?? "",
        body: u.body_text ?? "",
      });
      await admin.from("inbound_unfiled").update({ ...stamp, filed_summary_id: r.summaryId }).eq("id", u.id).eq("org_id", orgId);
      return NextResponse.json({ ok: true, ...r });
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500 });
    }
  }

  const blockerId = String(body.blockerId ?? "");
  const { data: blk } = await admin
    .from("blockers")
    .select("id")
    .eq("id", blockerId)
    .eq("org_id", orgId)
    .maybeSingle<{ id: string }>();
  if (!blk) return NextResponse.json({ error: "Pick a blocker from this workspace." }, { status: 400 });

  await appendBlockerEvent(admin, {
    blockerId: blk.id,
    orgId,
    eventType: "email_filed",
    actor: actorLabel(actor),
    payload: { from: u.from_email, subject: u.subject, excerpt: (u.body_text ?? "").slice(0, 1000), unfiled_id: u.id },
  });
  await admin.from("inbound_unfiled").update({ ...stamp, filed_blocker_id: blk.id }).eq("id", u.id).eq("org_id", orgId);
  return NextResponse.json({ ok: true, filedTo: blk.id });
}
