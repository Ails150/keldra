import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { cleanEmail, cleanText } from "@/lib/blockers/live";
import { heldUpTotals, listHeldUp, saveHeldUp } from "@/lib/blockers/held-up";
import { resolveCompany } from "@/lib/org/companies";

// GET ?org= — every "held us up" record in the workspace, with per-company
// totals ("Time held up", "Man hours held up").
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  try {
    const records = await listHeldUp(createAdminClient(), ws.orgId);
    return NextResponse.json({ records, totals: heldUpTotals(records) });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't load: ${(e as Error).message}` }, { status: 500 });
  }
}

// POST { org, blockerId, name, company, newCompany?, email?, happenedOn, value, unit, men?, taskId?, whatHeldUp?, confirmDuplicate? }
// Turns a just-made blocker into a "held us up" record: saved once, never changed.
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

  const name = cleanText(body.name, 120);
  const company = cleanText(body.company, 120);
  if (!name) return NextResponse.json({ error: "Give the owner's name." }, { status: 400 });
  if (!company) return NextResponse.json({ error: "Give the owner's company: time held up is counted per company." }, { status: 400 });
  const emailRaw = String(body.email ?? "").trim();
  const email = cleanEmail(emailRaw);
  if (emailRaw && !email) return NextResponse.json({ error: "That email doesn't look right." }, { status: 400 });
  const unit = body.unit === "days" ? "days" : body.unit === "hours" ? "hours" : null;
  if (!unit) return NextResponse.json({ error: "Pick hours or days." }, { status: 400 });
  const menRaw = body.men;
  const men = menRaw === null || menRaw === undefined || menRaw === "" ? null : Number(menRaw);
  const taskId = typeof body.taskId === "string" && /^[0-9a-f-]{36}$/i.test(body.taskId) ? body.taskId : null;

  // The company must come from the workspace's list (or be added once as new),
  // so spellings always match for duplicate checks and per-company totals.
  const admin = createAdminClient();
  const co = await resolveCompany(admin, orgId, company, { addNew: body.newCompany === true, actor: actorLabel(actor), actorUserId: actor.userId });
  if (!co.ok) return NextResponse.json({ error: co.error }, { status: 400 });

  const r = await saveHeldUp(admin, {
    orgId,
    blockerId: String(body.blockerId ?? ""),
    ownerName: name,
    ownerCompany: co.name,
    ownerEmail: email,
    happenedOn: String(body.happenedOn ?? ""),
    durationValue: Number(body.value),
    durationUnit: unit,
    menAffected: men,
    taskId,
    whatHeldUp: cleanText(body.whatHeldUp, 300),
    actor: actorLabel(actor),
    actorUserId: actor.userId,
    confirmDuplicate: body.confirmDuplicate === true,
  });
  if (r.ok) return NextResponse.json({ ok: true, record: r.record });
  if ("duplicate" in r) return NextResponse.json({ duplicate: r.duplicate }, { status: 409 });
  return NextResponse.json({ error: r.error }, { status: r.status });
}
