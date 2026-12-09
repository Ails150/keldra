import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";

// signUp() with email confirmation ON creates the account and sends the
// confirmation email, but auth-js 2.106 hands back `user: null` with no error:
// GoTrue returns the user at the top level of the response and the library only
// reads `data.user`. Treating that as a failure told people "Couldn't create your
// account" after their account had been made and the email sent.
//
// This resolves who signUp() actually made, from the database:
//   - a user came back            → use it (empty identities = already registered)
//   - no user, account exists, NOT confirmed → use it (`existing` if it predates
//     this attempt, e.g. an earlier attempt that was wrongly reported as failed)
//   - no user, account confirmed  → already registered: they must sign in
//   - no user, no account         → not created
export type SignedUp =
  | { ok: true; user: User; existing: boolean }
  | { ok: false; reason: "already_registered" | "not_created" };

const FRESH_MS = 2 * 60 * 1000;

export async function resolveSignedUpUser(
  admin: SupabaseClient,
  email: string,
  returned: User | null,
): Promise<SignedUp> {
  if (returned) {
    if (returned.identities && returned.identities.length === 0) {
      return { ok: false, reason: "already_registered" };
    }
    return { ok: true, user: returned, existing: false };
  }
  const { data: id } = await admin.rpc("user_id_by_email", { p_email: email });
  if (!id) return { ok: false, reason: "not_created" };
  const { data, error } = await admin.auth.admin.getUserById(id as string);
  if (error || !data?.user) return { ok: false, reason: "not_created" };
  const u = data.user;
  if (u.email_confirmed_at || u.confirmed_at) return { ok: false, reason: "already_registered" };
  const existing = Date.now() - Date.parse(u.created_at) > FRESH_MS;
  return { ok: true, user: u, existing };
}
