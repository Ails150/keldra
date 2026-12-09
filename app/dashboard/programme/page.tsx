import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionState } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import ProgrammeClient from "./programme-client";

// Load the programme (P6 XER, Excel or PDF) into the workspace and see what is
// loaded. Members see their own org; a superadmin must pick the org.
export default async function ProgrammePage({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const state = await getSessionState();
  if (state.status === "needs-setup") redirect("/finish-setup");
  if (state.status !== "ready") redirect("/dashboard");
  if (state.profile.role === "field") redirect("/field/progress");

  const { org } = await searchParams;
  if (state.profile.role === "superadmin" && !org) {
    const { data } = await createAdminClient()
      .from("organisations")
      .select("id, name")
      .not("inbound_alias", "is", null)
      .order("name");
    return (
      <main className="mx-auto max-w-2xl px-6 py-10">
        <Link href="/dashboard" className="text-xs font-medium text-accent hover:text-accent-deep">
          ← Back to dashboard
        </Link>
        <h1 className="mt-4 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Programmes</h1>
        <p className="mt-1 text-sm text-ink-mid">Pick a workspace.</p>
        <ul className="mt-6 space-y-2">
          {(data ?? []).map((o) => (
            <li key={o.id}>
              <Link
                href={`/dashboard/programme?org=${o.id}`}
                className="block rounded-xl border border-paper-line bg-paper-card px-4 py-3 text-sm font-medium text-ink hover:border-accent"
              >
                {o.name}
              </Link>
            </li>
          ))}
        </ul>
      </main>
    );
  }

  return <ProgrammeClient org={state.profile.role === "superadmin" ? org ?? null : null} />;
}
