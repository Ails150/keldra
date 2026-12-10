import "server-only";
import { getSessionState } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import { isRealWorkspace } from "@/lib/workspace/self-serve";

/** Signed in to a real customer workspace (not a superadmin, not a demo org). */
export async function inRealWorkspace(): Promise<boolean> {
  const state = await getSessionState();
  if (state.status !== "ready" || !state.profile.org_id || state.profile.role === "superadmin") return false;
  return isRealWorkspace(createAdminClient(), state.profile.org_id);
}
