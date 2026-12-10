import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionState, isAdminRole } from "@/lib/auth/profile";
import { createAdminClient } from "@/lib/supabase/admin";
import CommercialsEditor from "./commercials-editor";
import { CopyAddress } from "../../_live/live-ui";
import { OutlookRuleSteps } from "../../_live/outlook-steps";
import WorkspaceSettings from "./workspace-settings";
import { CompanyNames } from "../../_live/company-names";

// Org settings — org-admin self-serve. The org's forwarding address (with a
// copy button), then commercials (cost-of-delay).
export default async function SettingsPage() {
  const state = await getSessionState();
  if (state.status === "needs-setup") redirect("/finish-setup");
  if (state.status !== "ready" || !isAdminRole(state.profile.role)) redirect("/dashboard");

  const isSuper = state.profile.role === "superadmin";
  const admin = createAdminClient();
  // A member sees their own org's address. A superadmin sees every org that has one.
  const q = admin.from("organisations").select("id, name, inbound_alias").not("inbound_alias", "is", null).order("name");
  const { data } = isSuper ? await q : await q.eq("id", state.profile.org_id ?? "");
  const addresses = (data ?? []) as { id: string; name: string; inbound_alias: string }[];

  return (
    <>
      <section className="mx-auto max-w-2xl px-8 pt-10">
        <h1 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 28, lineHeight: 1.15 }}>
          Forwarding address
        </h1>
        <p className="mt-1 text-sm text-ink-mid">
          Forward your daily site summaries (e.g. Scopey) to this address. Each one is split into events: delays, issues,
          missing items and anything reopened become blockers waiting for an owner; the rest is logged as progress. Mail
          that can&apos;t be matched waits in Unfiled.
        </p>
        <div className="mt-4 space-y-4">
          {addresses.length === 0 && <p className="text-sm text-ink-mid">No forwarding address set up for this workspace yet.</p>}
          {addresses.map((a) => (
            <div key={a.id} className="rounded-2xl border border-paper-line bg-paper-card p-4">
              {isSuper && <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-mid">{a.name}</p>}
              <CopyAddress address={`${a.inbound_alias}@reply.keldra.io`} />
              <OutlookRuleSteps address={`${a.inbound_alias}@reply.keldra.io`} />
              <Link
                href={isSuper ? `/dashboard/site-inbox?org=${a.id}` : "/dashboard/site-inbox"}
                className="mt-3 inline-block text-sm font-medium text-accent hover:text-accent-deep"
              >
                Open site inbox and Unfiled →
              </Link>
              <Link
                href={isSuper ? `/dashboard/programme?org=${a.id}` : "/dashboard/programme"}
                className="ml-4 mt-3 inline-block text-sm font-medium text-accent hover:text-accent-deep"
              >
                Programme →
              </Link>
            </div>
          ))}
        </div>
        {state.profile.role === "org_admin" && (
          <Link href="/start" className="mt-4 inline-block text-sm font-medium text-accent hover:text-accent-deep">
            Setup steps (project, areas, first note) →
          </Link>
        )}
      </section>
      {state.profile.role === "org_admin" && <WorkspaceSettings />}
      {!isSuper && (
      <section className="mx-auto max-w-2xl px-8 pt-10">
        <h2 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 22 }}>
          Companies
        </h2>
        <p className="mt-1 text-sm text-ink-mid">
          One name per company, used for owners, held-up records and per-company totals. Correcting a name keeps a record of
          who changed it and when; nothing is edited or deleted.
        </p>
        <div className="mt-3">
          <CompanyNames />
        </div>
      </section>
      )}
      <CommercialsEditor />
    </>
  );
}
