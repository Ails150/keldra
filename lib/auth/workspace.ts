import "server-only";
import { authedActor, type ApiActor } from "@/lib/auth/api-auth";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Which workspace a live-blocker request acts on.
//  - An org member: always their own org (any org it names is ignored).
//  - A superadmin: ONLY the org it names explicitly. A superadmin's own profile
//    org is never used as a default, so these surfaces cannot drift into it.
export async function resolveWorkspace(
  request: Request,
  requestedOrg: string | null | undefined,
): Promise<{ actor: ApiActor; orgId: string } | { error: string; status: number }> {
  const actor = await authedActor(request);
  if (!actor) return { error: "Not signed in.", status: 401 };
  if (actor.role === "superadmin") {
    const org = (requestedOrg ?? "").trim();
    if (!UUID_RE.test(org)) return { error: "Pick a workspace (org) first.", status: 400 };
    return { actor, orgId: org };
  }
  return { actor, orgId: actor.orgId };
}

export function actorLabel(actor: ApiActor): string {
  return actor.fullName || actor.email || "Keldra user";
}
