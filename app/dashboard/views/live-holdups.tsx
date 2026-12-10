"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { CompanyRow, OpenHoldUp, PersonRow, AuditReport } from "@/lib/holdups/report-types";

/* Live versions of the existing Holding back, People and Audit screens, for a
   real workspace. Same headings and layout as the demo views, real data only. */

function useReport<T>(view: string): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/holdups/report?view=${view}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setError(d.error ?? "Couldn't load.");
        else setData(d as T);
      })
      .catch(() => live && setError("Couldn't load."));
    return () => {
      live = false;
    };
  }, [view]);
  return { data, error };
}

function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <Link href="/dashboard" className="text-xs font-medium text-accent hover:text-accent-deep">
        ← Back to dashboard
      </Link>
      <header>
        <h1 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 32, lineHeight: 1.1 }}>
          {title}
        </h1>
        <p className="mt-1.5 font-[family-name:var(--font-fraunces)] italic text-ink-mid" style={{ fontSize: 16 }}>
          {sub}
        </p>
      </header>
      {children}
    </main>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-2xl border border-paper-line bg-paper-card p-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">{label}</p>
      <p className={`mt-1 text-3xl font-semibold ${tone === "bad" ? "text-red-700" : tone === "good" ? "text-emerald-700" : "text-ink"}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-mid">{sub}</p>}
    </div>
  );
}

const ESC = ["", "Owner chased", "Escalated to accountable person", "Escalated to org admin"];
const r1 = (n: number) => Math.round(n * 10) / 10;

export function LiveHoldingBack() {
  const { data, error } = useReport<{ companies: CompanyRow[]; open: OpenHoldUp[] }>("holding-back");
  const totalOpen = data?.open.length ?? 0;
  const past = data?.open.filter((o) => o.pastDate).length ?? 0;
  const hours = data?.companies.reduce((s, c) => s + c.hoursHeldUp, 0) ?? 0;
  const manHours = data?.companies.reduce((s, c) => s + c.manHoursHeldUp, 0) ?? 0;
  return (
    <Shell title="Holding back" sub="Open hold-ups and time held up, by the company that owns them.">
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-mid">Loading…</p>}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="Open hold-ups" value={String(totalOpen)} />
            <Stat label="Past needed-by" value={String(past)} tone={past ? "bad" : undefined} />
            <Stat label="Time held up" value={`${r1(hours)} h`} sub="From held us up records" />
            <Stat label="Man hours held up" value={String(r1(manHours))} />
          </div>
          <section className="rounded-2xl border border-paper-line bg-paper-card p-5">
            <h2 className="text-sm font-semibold text-ink">By company</h2>
            {data.companies.length === 0 ? (
              <p className="mt-2 text-sm text-ink-mid">No hold-ups yet.</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead className="text-left text-xs text-ink-mid">
                  <tr>
                    <th className="py-1 pr-3">Company</th>
                    <th className="py-1 pr-3">Open</th>
                    <th className="py-1 pr-3">Past date</th>
                    <th className="py-1 pr-3">Escalated</th>
                    <th className="py-1 pr-3">Cleared</th>
                    <th className="py-1 pr-3">Time held up</th>
                    <th className="py-1">Man hours held up</th>
                  </tr>
                </thead>
                <tbody>
                  {data.companies.map((c) => (
                    <tr key={c.company} className="border-t border-paper-line">
                      <td className="py-1.5 pr-3 font-medium text-ink">{c.company}</td>
                      <td className="py-1.5 pr-3">{c.open}</td>
                      <td className={`py-1.5 pr-3 ${c.pastDate ? "font-semibold text-red-700" : ""}`}>{c.pastDate}</td>
                      <td className="py-1.5 pr-3">{c.escalated}</td>
                      <td className="py-1.5 pr-3">{c.cleared}</td>
                      <td className="py-1.5 pr-3">{c.heldUpRecords ? `${r1(c.hoursHeldUp)} h (${r1(c.daysHeldUp)} d)` : "—"}</td>
                      <td className="py-1.5">{c.heldUpRecords ? r1(c.manHoursHeldUp) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="rounded-2xl border border-paper-line bg-paper-card p-5">
            <h2 className="text-sm font-semibold text-ink">Open hold-ups, worst first</h2>
            {data.open.length === 0 ? (
              <p className="mt-2 text-sm text-ink-mid">None open.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {data.open.map((o) => (
                  <li key={o.id} className="rounded-xl border border-paper-line bg-paper p-3 text-sm">
                    <p className="font-medium text-ink">{o.what}</p>
                    <p className="mt-1 text-xs text-ink-mid">
                      {[o.ref, o.owner ? `${o.owner} · ${o.company}` : o.company, o.activity, o.neededBy ? `needed by ${o.neededBy}` : null, `${o.daysOpen} days open`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {(o.pastDate || o.escalation > 0) && (
                      <p className="mt-1 text-xs font-semibold text-red-700">{o.escalation > 0 ? ESC[o.escalation] : "Past its needed-by date"}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </Shell>
  );
}

export function LiveAccountablePeople() {
  const { data, error } = useReport<{ people: PersonRow[] }>("people");
  return (
    <section className="mx-auto max-w-5xl px-6 pb-10">
      <div className="rounded-2xl border border-paper-line bg-paper-card p-5">
        <h2 className="text-sm font-semibold text-ink">Accountable people on the programme</h2>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="mt-2 text-sm text-ink-mid">Loading…</p>}
        {data && data.people.length === 0 && <p className="mt-2 text-sm text-ink-mid">No accountable people set on activities yet.</p>}
        {data && data.people.length > 0 && (
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-xs text-ink-mid">
              <tr>
                <th className="py-1 pr-3">Person</th>
                <th className="py-1 pr-3">Company</th>
                <th className="py-1 pr-3">Activities</th>
                <th className="py-1 pr-3">Open hold-ups</th>
                <th className="py-1 pr-3">Past date</th>
                <th className="py-1">Escalated to them</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={`${p.name}|${p.company}`} className="border-t border-paper-line">
                  <td className="py-1.5 pr-3 font-medium text-ink">{p.name}</td>
                  <td className="py-1.5 pr-3">{p.company}</td>
                  <td className="py-1.5 pr-3">{p.activities}</td>
                  <td className="py-1.5 pr-3">{p.openHoldUps}</td>
                  <td className={`py-1.5 pr-3 ${p.pastDate ? "font-semibold text-red-700" : ""}`}>{p.pastDate}</td>
                  <td className="py-1.5">{p.escalatedToThem}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

export function LiveAudit() {
  const { data, error } = useReport<AuditReport>("audit");
  return (
    <Shell title="Audit" sub="Tamper-evident trail: every hold-up and tag history in this workspace, each chain checked now.">
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-mid">Checking every chain…</p>}
      {data && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Stat label="Events captured" value={data.events.toLocaleString()} sub={`${data.chains} histories`} />
            <Stat
              label="Chain integrity"
              value={data.chains ? `${data.verified} of ${data.chains}` : "—"}
              sub={data.broken.length ? `${data.broken.length} failed the check` : "All hashes verified"}
              tone={data.broken.length ? "bad" : "good"}
            />
            <Stat label="Last event" value={data.recent[0] ? fmtAt(data.recent[0].at) : "—"} sub={data.recent[0]?.by ?? undefined} />
          </div>
          {data.broken.length > 0 && (
            <section className="rounded-2xl border border-red-300 bg-red-50 p-5">
              <h2 className="text-sm font-semibold text-red-800">Histories that failed the check</h2>
              <ul className="mt-2 space-y-1 text-sm text-red-800">
                {data.broken.map((b) => (
                  <li key={`${b.kind}:${b.ref}`}>
                    {b.kind === "tag" ? "Tag" : "Hold-up"} {b.ref}, from entry {b.atSeq ?? "?"}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="rounded-2xl border border-paper-line bg-paper-card p-5">
            <h2 className="text-sm font-semibold text-ink">Latest events</h2>
            {data.recent.length === 0 ? (
              <p className="mt-2 text-sm text-ink-mid">Nothing recorded yet.</p>
            ) : (
              <table className="mt-3 w-full text-sm">
                <thead className="text-left text-xs text-ink-mid">
                  <tr>
                    <th className="py-1 pr-3">When</th>
                    <th className="py-1 pr-3">Record</th>
                    <th className="py-1 pr-3">What</th>
                    <th className="py-1">By</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((e, i) => (
                    <tr key={i} className="border-t border-paper-line">
                      <td className="py-1.5 pr-3 whitespace-nowrap">{fmtAt(e.at)}</td>
                      <td className="py-1.5 pr-3">{e.kind === "tag" ? `Tag ${e.ref}` : e.ref}</td>
                      <td className="py-1.5 pr-3">{e.type.replace(/_/g, " ")}</td>
                      <td className="py-1.5">{e.by ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </Shell>
  );
}
