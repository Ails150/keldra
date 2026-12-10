import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { appendBlockerEvent } from "@/lib/blockers/events";

type Admin = ReturnType<typeof createAdminClient>;

// Mark a hold-up cleared. Stops its chasing and escalation. Recorded in the
// blocker's hash-chained history with who, when and an optional note.
export async function clearBlocker(
  admin: Admin,
  opts: { orgId: string; blockerId: string; note: string | null; actor: string },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: b } = await admin
    .from("blockers")
    .select("id, kind, state, status, needed_by")
    .eq("id", opts.blockerId)
    .eq("org_id", opts.orgId)
    .maybeSingle<{ id: string; kind: string; state: string | null; status: string | null; needed_by: string | null }>();
  if (!b) return { ok: false, status: 404, error: "Blocker not found in this workspace." };
  if (b.kind === "held_up") return { ok: false, status: 409, error: "A \"held us up\" record has already happened: there's nothing to clear." };
  if (b.state === "closed" || b.status === "resolved" || b.status === "closed") return { ok: false, status: 409, error: "Already cleared." };
  const { error } = await admin
    .from("blockers")
    .update({ state: "closed", status: "resolved", since_timestamp: new Date().toISOString() })
    .eq("id", b.id)
    .eq("org_id", opts.orgId);
  if (error) return { ok: false, status: 500, error: `Couldn't clear it: ${error.message}` };
  await appendBlockerEvent(admin, {
    blockerId: b.id,
    orgId: opts.orgId,
    eventType: "cleared",
    actor: opts.actor,
    payload: { note: opts.note, previous_state: b.state, needed_by: b.needed_by },
  });
  return { ok: true };
}
