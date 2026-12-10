import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { actorLabel, resolveWorkspace } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";
import { correctCompany } from "@/lib/org/companies";
import { CAN_SET_OWNER } from "@/lib/programme/server";

// POST { org, from, to, reason? } — correct a company name. Adds an
// append-only correction row (who and when); nothing is edited or deleted.
// From then on totals and duplicate checks treat both names as one company.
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
  if (!CAN_SET_OWNER.has(actor.role)) return NextResponse.json({ error: "Only an admin or manager can correct company names." }, { status: 403 });
  const r = await correctCompany(createAdminClient(), orgId, {
    from: String(body.from ?? ""),
    to: String(body.to ?? ""),
    reason: cleanText(body.reason, 300),
    actor: actorLabel(actor),
    actorUserId: actor.userId,
  });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
  return NextResponse.json(r);
}
