// The only roles an invite link may carry. Mirrors the CHECK constraint in
// supabase-invite-hardening.sql. superadmin (and anything else) is never valid.
export const INVITE_LINK_ROLES = ["field", "viewer", "manager", "org_admin"] as const;
export type InviteLinkRole = (typeof INVITE_LINK_ROLES)[number];

export function isInviteLinkRole(role: unknown): role is InviteLinkRole {
  return typeof role === "string" && (INVITE_LINK_ROLES as readonly string[]).includes(role);
}
