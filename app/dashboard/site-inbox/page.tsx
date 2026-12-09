import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionState } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import SiteInboxClient from "./site-inbox-client";

// The live workspace: forwarding address, blockers from forwarded site
// summaries and the phone (with "Who owns this?"), the Unfiled queue.
// Members see their own org. A superadmin must pick the org explicitly.
export default async function SiteInboxPage({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const state = await getSessionState();
  if (state.status === "needs-setup") redirect("/finish-setup");
  if (state.status !== "ready") redirect("/dashboard");
  if (state.profile.role === "field") redirect("/field/blockers");

  const { org } = await searchParams;
  if (state.profile.role === "superadmin" && !org) {
    const { data } = await createAdminClient()
      .from("organisations")
      .select("id, name, inbound_alias")
      .not("inbound_alias", "is", null)
      .order("name");
    return (
      <main className="mx-auto max-w-2xl px-6 py-10">
        <Link href="/dashboard" className="text-xs font-medium text-accent hover:text-accent-deep">
          ← Back to dashboard
        </Link>
        <h1 className="mt-4 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Site inboxes</h1>
        <p className="mt-1 text-sm text-ink-mid">Pick a workspace. Only workspaces with a forwarding address are listed.</p>
        <ul className="mt-6 space-y-2">
          {(data ?? []).map((o) => (
            <li key={o.id}>
              <Link
                href={`/dashboard/site-inbox?org=${o.id}`}
                className="flex items-center justify-between rounded-xl border border-paper-line bg-paper-card px-4 py-3 text-sm text-ink hover:border-accent"
              >
                <span className="font-medium">{o.name}</span>
                <span className="font-mono text-xs text-ink-mid">{o.inbound_alias}@reply.keldra.io</span>
              </Link>
            </li>
          ))}
          {(data ?? []).length === 0 && <li className="text-sm text-ink-mid">No workspace has a forwarding address yet.</li>}
        </ul>
      </main>
    );
  }

  return <SiteInboxClient org={state.profile.role === "superadmin" ? org ?? null : null} />;
}
