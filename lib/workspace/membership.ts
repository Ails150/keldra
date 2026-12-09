import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

// The single path for writing membership_events: who was invited, joined,
// changed role, removed, suspended or renamed — in which workspace, by whom,
// when. Append-only. A failed write THROWS, so callers fail the change rather
// than let it go unrecorded.

export type MembershipEvent =
  | "invited"
  | "accepted"
  | "added"
  | "role_changed"
  | "removed"
  | "suspended"
  | "reactivated"
  | "invite_cancelled"
  | "invite_link_created"
  | "invite_link_revoked"
  | "name_changed";

export type MembershipRecord = {
  orgId: string | null;
  event: MembershipEvent;
  userId?: string | null;
  email?: string | null;
  fromRole?: string | null;
  toRole?: string | null;
  fromOrgId?: string | null;
  doneByUser?: string | null;
  doneByName: string;
  method: string; // e.g. "direct invite", "invite link", "team page", "sign-up", "privacy erasure"
  note?: string | null;
};

export async function recordMembership(admin: SupabaseClient, r: MembershipRecord): Promise<void> {
  const { error } = await admin.from("membership_events").insert({
    org_id: r.orgId,
    user_id: r.userId ?? null,
    email: r.email ? r.email.toLowerCase().slice(0, 254) : null,
    event: r.event,
    from_role: r.fromRole ?? null,
    to_role: r.toRole ?? null,
    from_org_id: r.fromOrgId ?? null,
    done_by_user: r.doneByUser ?? null,
    done_by_name: (r.doneByName || "Keldra user").slice(0, 120),
    method: r.method.slice(0, 120),
    note: r.note ? r.note.slice(0, 500) : null,
  });
  if (error) throw new Error(`Couldn't record this in the membership history: ${error.message}`);
}

// First sign-in after an invite: record "accepted" once, for a person who has
// an "invited" or "added" row in their current workspace and no "accepted" yet.
// Best-effort — never blocks a sign-in.
export async function recordAcceptedOnce(admin: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data: prof } = await admin
      .from("users")
      .select("org_id, role, full_name")
      .eq("id", userId)
      .maybeSingle<{ org_id: string | null; role: string | null; full_name: string | null }>();
    if (!prof?.org_id) return false;
    const { data: rows } = await admin
      .from("membership_events")
      .select("event, email")
      .eq("user_id", userId)
      .eq("org_id", prof.org_id)
      .in("event", ["invited", "added", "accepted"]);
    if (!rows?.length || rows.some((r) => r.event === "accepted")) return false;
    await recordMembership(admin, {
      orgId: prof.org_id,
      event: "accepted",
      userId,
      email: rows.find((r) => r.email)?.email ?? null,
      toRole: prof.role,
      doneByUser: userId,
      doneByName: prof.full_name || rows.find((r) => r.email)?.email || "Invited person",
      method: "first sign-in",
    });
    return true;
  } catch (e) {
    console.error("[membership] accepted:", (e as Error).message);
    return false;
  }
}
