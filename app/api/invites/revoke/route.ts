import { NextResponse, type NextRequest } from "next/server";
import { getSessionState, isAdminRole } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";

// "Revoke" an invite = expire it now. RLS guarantees the admin can only touch
// their own org's invites; the role check returns a clean 403 otherwise.
export async function POST(request: NextRequest) {
  const state = await getSessionState();
  if (state.status !== "ready" || !state.profile.org_id || !isAdminRole(state.profile.role)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  let body: { id?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (!body.id) {
    return NextResponse.json({ error: "Missing invite id." }, { status: 400 });
  }

  // Server-side write (clients can't write invite links); only the caller's own
  // org's links can match.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("org_invite_links")
    .update({ expires_at: new Date().toISOString() })
    .eq("id", body.id)
    .eq("org_id", state.profile.org_id) // only revoke own-org invites
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Invite not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
