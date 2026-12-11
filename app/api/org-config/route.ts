import { NextResponse, type NextRequest } from "next/server";
import { getSessionState } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { mergeShownFields } from "@/lib/org/config-merge";

// Superadmin config surface: read every org's calibration, and save one org's.
// "Client calibration is data entry, not code."
export async function GET() {
  const state = await getSessionState();
  if (state.status !== "ready" || state.profile.role !== "superadmin") {
    return NextResponse.json({ error: "Superadmin only." }, { status: 403 });
  }

  const admin = createAdminClient();
  const { data: orgs, error } = await admin
    .from("organisations")
    .select("id, name")
    .order("name");
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const { data: configs } = await admin
    .from("org_config")
    .select("org_id, config, template, updated_at");
  const byOrg = new Map((configs ?? []).map((c) => [c.org_id, c]));

  return NextResponse.json({
    orgs: (orgs ?? []).map((o) => ({
      id: o.id,
      name: o.name,
      config: byOrg.get(o.id)?.config ?? null,
      template: byOrg.get(o.id)?.template ?? null,
    })),
  });
}

export async function PUT(request: NextRequest) {
  const state = await getSessionState();
  if (state.status !== "ready" || state.profile.role !== "superadmin") {
    return NextResponse.json({ error: "Superadmin only." }, { status: 403 });
  }

  let body: { orgId?: string; config?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!body.orgId) {
    return NextResponse.json({ error: "Missing orgId." }, { status: 400 });
  }
  if (!body.config || typeof body.config !== "object" || Array.isArray(body.config)) {
    return NextResponse.json({ error: "Config must be an object." }, { status: 400 });
  }

  // Change only the fields this screen shows. Everything else in the
  // workspace's settings (forwarding senders, email switches, chase settings,
  // self-serve setup, …) is kept exactly as it is.
  const admin = createAdminClient();
  const { data: row, error: readErr } = await admin
    .from("org_config")
    .select("config")
    .eq("org_id", body.orgId)
    .maybeSingle<{ config: Record<string, unknown> | null }>();
  if (readErr) {
    return NextResponse.json({ error: `Couldn't read the current settings, so nothing was saved: ${readErr.message}` }, { status: 500 });
  }
  const merged = mergeShownFields(row?.config, body.config as Record<string, unknown>);
  const now = new Date().toISOString();
  const { error } = row
    ? await admin.from("org_config").update({ config: merged, updated_at: now }).eq("org_id", body.orgId)
    : await admin.from("org_config").insert({ org_id: body.orgId, config: merged, updated_at: now });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, config: merged });
}
