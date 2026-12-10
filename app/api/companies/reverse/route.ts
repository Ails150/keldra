import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { actorLabel, resolveWorkspace } from "@/lib/auth/workspace";
import { reverseCorrection } from "@/lib/org/companies";

const CAN_REVERSE = new Set(["org_admin", "superadmin"]);

// POST { org, correctionId, reason } — reverse a company-name correction made
// by mistake. Admins only. Adds an append-only reversal row (who, when,
// reason); the correction and the reversal both stay in the history.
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
  if (!CAN_REVERSE.has(actor.role)) return NextResponse.json({ error: "Only an admin can reverse a correction." }, { status: 403 });
  const correctionId = String(body.correctionId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(correctionId)) return NextResponse.json({ error: "Pick the correction to reverse." }, { status: 400 });
  const r = await reverseCorrection(createAdminClient(), orgId, {
    correctionId,
    reason: String(body.reason ?? ""),
    actor: actorLabel(actor),
    actorUserId: actor.userId,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
