"use client";

import { HeldUpSummary } from "../../_live/held-up";

import Link from "next/link";
import { BlockerList, CopyAddress, CreateProject, Timeline, UnfiledQueue, useWorkspace } from "../../_live/live-ui";

export default function SiteInboxClient({ org }: { org: string | null }) {
  const { ws, error, reload } = useWorkspace(org);

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <Link href={org ? "/dashboard/site-inbox" : "/dashboard"} className="text-xs font-medium text-accent hover:text-accent-deep">
        ← Back
      </Link>
      {error && <p className="mt-6 text-sm text-red-600">{error}</p>}
      {!ws && !error && <p className="mt-6 text-sm text-ink-mid">Loading…</p>}
      {ws && (
        <>
          <h1 className="mt-4 font-[family-name:var(--font-fraunces)] text-3xl font-semibold text-ink">
            {ws.orgName} · site inbox
          </h1>
          <p className="mt-1 text-sm text-ink-mid">
            {ws.project ? `Project: ${ws.project.name}` : "No project yet"} · Owner emails{" "}
            <strong>{ws.ownerEmailsOn ? "on" : "off"}</strong> · 7am summary <strong>{ws.dailySummaryOn ? "on" : "off"}</strong>
          </p>

          <section className="mt-6 rounded-2xl border border-paper-line bg-paper-card p-5">
            <h2 className="text-sm font-semibold text-ink">Forwarding address</h2>
            <p className="mt-1 text-xs text-ink-mid">
              Forward daily site summaries here. Delays, issues, missing items and anything reopened become blockers
              waiting for an owner; the rest is logged as progress.
            </p>
            <div className="mt-3">
              {ws.address ? <CopyAddress address={ws.address} /> : <p className="text-sm text-ink-mid">No forwarding address set up.</p>}
            </div>
          </section>

          {!ws.project && ws.canAdmin && (
            <section className="mt-6">
              <CreateProject org={org} onCreated={reload} />
            </section>
          )}

          <section className="mt-8">
            <h2 className="text-lg font-semibold text-ink">
              Open blockers <span className="text-ink-mid">({ws.blockers.length})</span>
            </h2>
            <div className="mt-3">
              <BlockerList org={org} ws={ws} onChanged={reload} />
              <section className="mt-6 space-y-2">
                <h2 className="text-sm font-semibold text-ink">Held us up: time and man hours held up by company</h2>
                <HeldUpSummary org={org} canAct={ws.role !== "viewer"} />
              </section>
            </div>
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-semibold text-ink">Timeline{ws.project ? ` · ${ws.project.name}` : ""}</h2>
            <p className="mt-1 text-xs text-ink-mid">
              Site summaries and phone notes in one place. Last 24 hours: {ws.progress24h} summary progress events, {ws.notes24h} notes.
            </p>
            <div className="mt-3">
              <Timeline ws={ws} />
            </div>
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-semibold text-ink">
              Unfiled <span className="text-ink-mid">({ws.unfiled.length})</span>
            </h2>
            <p className="mt-1 text-xs text-ink-mid">Email to the forwarding address that couldn&apos;t be matched.</p>
            <div className="mt-3">
              <UnfiledQueue org={org} ws={ws} onChanged={reload} />
            </div>
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-semibold text-ink">Site summaries received</h2>
            <p className="mt-1 text-xs text-ink-mid">Progress logged in the last 24 hours: {ws.progress24h}</p>
            {ws.summaries.length === 0 ? (
              <p className="mt-3 text-sm text-ink-mid">None yet.</p>
            ) : (
              <div className="mt-3 space-y-3">
                {ws.summaries.map((s) => (
                  <details key={s.id} className="rounded-2xl border border-paper-line bg-paper-card p-4">
                    <summary className="cursor-pointer text-sm text-ink">
                      <span className="font-medium">{s.subject || "(no subject)"}</span>
                      <span className="text-ink-mid">
                        {" "}
                        · {s.from ?? "unknown"} ·{" "}
                        {new Date(s.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} ·{" "}
                        {s.blockers} blockers · {s.progress} progress
                      </span>
                    </summary>
                    <ol className="mt-3 space-y-1.5">
                      {s.events.map((e, i) => (
                        <li key={i} className="flex gap-2 text-xs">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${
                              e.kind === "blocker" ? "bg-red-100 text-red-700" : "bg-teal-50 text-teal-800"
                            }`}
                          >
                            {e.kind === "blocker" ? e.reason ?? "blocker" : "progress"}
                          </span>
                          <span className="text-ink">
                            {e.body}
                            {e.location ? <span className="text-ink-mid"> · {e.location}</span> : null}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </details>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
