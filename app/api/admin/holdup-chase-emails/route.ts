/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse, type NextRequest } from "next/server";
import { getSessionState } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { patchOrgConfig } from "@/lib/workspace/self-serve";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// PUT { orgId, on } — superadmin only: switch "Email each chase and
// escalation" on or off for one workspace. Changes only that flag, and keeps
// who changed it and when. Org admins see it locked in their Settings.
export async function PUT(request: NextRequest) {
  const state = await getSessionState();
  if (state.status !== "ready" || state.profile.role !== "superadmin") {
    return NextResponse.json({ error: "Superadmin only." }, { status: 403 });
  }
  let body: { orgId?: unknown; on?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const orgId = String(body.orgId ?? "");
  if (!UUID_RE.test(orgId)) return NextResponse.json({ error: "Pick a workspace." }, { status: 400 });
  if (typeof body.on !== "boolean") return NextResponse.json({ error: "Invalid switch." }, { status: 400 });
  const admin = createAdminClient();
  const { data: org } = await admin.from("organisations").select("id").eq("id", orgId).maybeSingle();
  if (!org) return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  const by = state.profile.full_name || state.email || "Superadmin";
  const at = new Date().toISOString();
  const err = await patchOrgConfig(admin, orgId, (c) => {
    const cur = (((c as any).holdup_chase ?? {}) as Record<string, unknown>);
    const history = Array.isArray(cur.emails_history) ? (cur.emails_history as unknown[]).slice(-49) : [];
    return { ...c, holdup_chase: { ...cur, emails: body.on, emails_history: [...history, { on: body.on, by, at }] } } as typeof c;
  });
  if (err) return NextResponse.json({ error: err }, { status: 500 });
  return NextResponse.json({ ok: true, on: body.on, by, at });
}
