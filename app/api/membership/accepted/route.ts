import { NextResponse, type NextRequest } from "next/server";
import { authedActor } from "@/lib/auth/api-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { recordAcceptedOnce } from "@/lib/workspace/membership";

// POST — called by the set-password page once an invited person has set their
// password. Records "accepted" in membership_events, once.
export async function POST(request: NextRequest) {
  const actor = await authedActor(request);
  if (!actor) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const recorded = await recordAcceptedOnce(createAdminClient(), actor.userId);
  return NextResponse.json({ ok: true, recorded });
}
