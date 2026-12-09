import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { assignOwner, cleanDate, cleanEmail, cleanText } from "@/lib/blockers/live";

// "Who owns this?" — name the owner (name, company, email; no account needed).
// Emails them from the blocker's own address only if the org has it switched on.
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

  const blockerId = String(body.blockerId ?? "");
  const name = cleanText(body.name, 120);
  if (!blockerId || !name) return NextResponse.json({ error: "Give the owner's name." }, { status: 400 });
  const emailRaw = String(body.email ?? "").trim();
  const email = cleanEmail(emailRaw);
  if (emailRaw && !email) return NextResponse.json({ error: "That email doesn't look right." }, { status: 400 });

  try {
    const r = await assignOwner(createAdminClient(), {
      orgId,
      blockerId,
      owner: {
        name,
        company: cleanText(body.company, 120),
        email,
        neededBy: cleanDate(body.neededBy),
        holdsUp: cleanText(body.holdsUp, 300),
      },
      actor: actorLabel(actor),
      actorUserId: actor.userId,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
