"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { orgQuery } from "../../_live/live-ui";
import { useOrgParam } from "../live-home";
import { ForecastCard } from "../../_live/forecast-view";
import { HeldUpCard, type HeldUpRecord } from "../../_live/held-up";
import { ActivityTagCard, type ActivityTagData } from "../../_live/activity-tag";
import type { Forecast } from "@/lib/programme/forecast";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Phone activity screen (/field/activity?id=…): one programme activity with
// its accountable person and company (set or change it here; every change is
// kept with who made it and when), the notes attached to it, and its daily
// progress entries. Slice 2: the planned quantity (set or change it here) and
// the forecast — ahead or behind, forecast finish at the current rate, extra
// men needed to hit the planned finish.

type Owner = { name: string; email: string | null; company: string; setBy: string; at: string; batch?: string | null };
type Activity = {
  today: string;
  canSetOwner: boolean;
  canEnter: boolean;
  activity: {
    id: string; code: string; name: string; wbs: string | null; sub: string | null;
    baselineStart: string | null; baselineFinish: string | null; plannedStart: string | null; plannedFinish: string | null;
    actualStart: string | null; actualFinish: string | null; programmePct: number | null; isCritical: boolean; isMilestone: boolean; removed: boolean;
  };
  owner: Owner | null;
  ownerHistory: Owner[];
  notes: { id: string; at: string; author: string; body: string; input: string; area: string | null; flagged: string | null; blocker: string | null; photoUrl: string | null }[];
  progress: { date: string; pct: number | null; qty: number | null; people: number; hoursEach: number; by: string | null; at: string }[];
  plan: { qty: number; unit: string; source: "phone" | "programme"; setBy: string | null; at: string | null } | null;
  planHistory: { qty: number; unit: string; setBy: string; at: string }[];
  programmeQty: { qty: number; unit: string | null } | null;
  forecast: Forecast;
  heldUp?: HeldUpRecord[];
  holdUps?: { id: string; ref: string | null; what: string; owner: string | null; company: string | null; neededBy: string | null; overdue: boolean; escalated: boolean }[];
  tag?: ActivityTagData | null;
  freeTags?: { assetId: string; tag: "red" | "yellow" | "green" }[];
  canTag?: boolean;
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function ActivityPage() {
  const org = useOrgParam();
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => setId(new URLSearchParams(window.location.search).get("id")), []);
  if (org === undefined || id === undefined) return null;
  if (!id) return <p className="text-sm text-ink-mid">No activity picked.</p>;
  return <ActivityView org={org} id={id} />;
}

function ActivityView({ org, id }: { org: string | null; id: string }) {
  const [data, setData] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const q = orgQuery(org);
  const sep = q ? "&" : "?";

  const load = useCallback(async () => {
    const r = await fetch(`/api/programme/activity${q}${sep}id=${encodeURIComponent(id)}`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setError(d.error ?? "Couldn't load the activity.");
    setError(null);
    setData(d);
  }, [q, sep, id]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-sm text-ink-mid">Loading…</p>;
  const a = data.activity;
  const late = !!a.plannedFinish && a.plannedFinish < data.today && !a.actualFinish;

  return (
    <div className="space-y-5">
      <header>
        <Link href={`/field/progress${q}`} className="text-xs font-medium text-accent">← Daily progress</Link>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-2xl font-semibold leading-tight text-ink">
          {a.isCritical && <span className="mr-1 text-red-600" title="Critical">●</span>}
          {a.name}
        </h1>
        <p className="mt-1 text-xs text-ink-mid">
          {a.code}
          {a.wbs && ` · ${a.wbs}`}
        </p>
        <p className="mt-1 text-xs text-ink-mid">
          Planned {a.baselineStart ?? a.plannedStart ?? "—"} → {a.baselineFinish ?? a.plannedFinish ?? "—"}
          {a.plannedFinish && a.plannedFinish !== a.baselineFinish && ` · current finish ${a.plannedFinish}`}
          {late && <span className="text-red-600"> (past)</span>}
        </p>
        {a.removed && <p className="mt-1 text-xs text-amber-700">Removed from the programme by a later import.</p>}
      </header>

      {!a.isMilestone && <ForecastCard f={data.forecast} plannedFinish={a.plannedFinish} />}
      <section className="rounded-2xl border border-paper-line bg-paper-card p-4">
        <h2 className="text-sm font-semibold text-ink">Hold-ups on this activity</h2>
        {(data.holdUps ?? []).length === 0 ? (
          <p className="mt-1 text-sm text-ink-mid">None open. Link a blocker from the Blockers list, or raise one with &quot;I&apos;m blocked&quot;.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {(data.holdUps ?? []).map((b) => (
              <li key={b.id} className="rounded-xl border border-paper-line bg-paper p-3 text-sm text-ink">
                <p className="font-medium">{b.what}</p>
                <p className="mt-1 text-xs text-ink-mid">
                  {[
                    b.ref,
                    b.owner ? `Owner: ${b.owner}${b.company ? ` · ${b.company}` : ""}` : "No owner yet",
                    b.neededBy ? `needed by ${b.neededBy}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {(b.overdue || b.escalated) && (
                  <p className="mt-1 text-xs font-semibold text-red-700">{b.escalated ? "Escalated" : "Past its needed-by date"}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-paper-line bg-paper-card p-4">
        <h2 className="mb-2 text-sm font-semibold text-ink">Red / Yellow / Green tag</h2>
        <ActivityTagCard org={org} taskId={a.id} tag={data.tag ?? null} freeTags={data.freeTags ?? []} canEdit={!!data.canTag} onChanged={load} />
      </section>

      {(data.heldUp ?? []).length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-ink">Held us up</h2>
          {(data.heldUp ?? []).map((r) => (
            <HeldUpCard key={r.id} org={org} record={r} canAct={data.canEnter} onChanged={load} />
          ))}
        </section>
      )}

      {!a.isMilestone && (
        <section className="rounded-2xl border border-paper-line bg-paper-card p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Planned quantity</p>
          {data.plan ? (
            <>
              <p className="mt-1 text-base font-semibold text-ink">
                {data.plan.qty.toLocaleString("en-GB")} {data.plan.unit}
              </p>
              <p className="mt-1 text-[11px] text-ink-mid">
                {data.plan.source === "phone"
                  ? `Set by ${data.plan.setBy} · ${when(data.plan.at!)}`
                  : "From the programme. Set your own to replace it; a re-import never overwrites yours."}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-ink-mid">
              None yet, so daily entries use % complete. Add one (e.g. 1,200 m of cable) to enter quantities instead.
            </p>
          )}
          {data.canSetOwner && !editingPlan && (
            <button
              onClick={() => setEditingPlan(true)}
              className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-xl border border-paper-line text-sm font-semibold text-accent-deep"
            >
              {data.plan?.source === "phone" ? "Change planned quantity" : "Set planned quantity"}
            </button>
          )}
          {editingPlan && (
            <PlanForm
              org={org}
              taskId={a.id}
              current={data.plan}
              onCancel={() => setEditingPlan(false)}
              onSaved={() => {
                setEditingPlan(false);
                load();
              }}
            />
          )}
          {data.planHistory.length > 1 && (
            <ul className="mt-3 space-y-1 border-t border-paper-line pt-2">
              {data.planHistory.slice(1).map((h, i) => (
                <li key={i} className="text-xs text-ink-mid">
                  Earlier: {h.qty.toLocaleString("en-GB")} {h.unit} — set by {h.setBy}, {when(h.at)}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-paper-line bg-paper-card p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Accountable</p>
        {data.owner ? (
          <>
            <p className="mt-1 text-base font-semibold text-ink">{data.owner.name}</p>
            <p className="text-sm text-ink">{data.owner.company}</p>
            {data.owner.email && <p className="text-xs text-ink-mid">{data.owner.email}</p>}
            <p className="mt-1 text-[11px] text-ink-mid">Set by {data.owner.setBy} · {when(data.owner.at)}{data.owner.batch ? ` · in bulk (${data.owner.batch})` : ""}</p>
          </>
        ) : (
          <p className="mt-1 text-sm font-semibold text-red-600">No one accountable yet</p>
        )}
        {data.canSetOwner && !editing && (
          <button
            onClick={() => setEditing(true)}
            className="mt-3 min-h-[44px] w-full rounded-xl border-2 border-accent-deep text-sm font-semibold text-accent-deep"
          >
            {data.owner ? "Change owner" : "Who owns this activity?"}
          </button>
        )}
        {editing && (
          <OwnerForm
            org={org}
            taskId={a.id}
            current={data.owner}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              load();
            }}
          />
        )}
        {data.ownerHistory.length > 1 && (
          <button onClick={() => setShowHistory((s) => !s)} className="mt-3 text-xs font-medium text-accent">
            {showHistory ? "Hide" : "Show"} earlier owners ({data.ownerHistory.length - 1})
          </button>
        )}
        {showHistory && (
          <ul className="mt-2 space-y-1 border-t border-paper-line pt-2">
            {data.ownerHistory.slice(1).map((o, i) => (
              <li key={i} className="text-xs text-ink-mid">
                {o.name} · {o.company} — set by {o.setBy}, {when(o.at)}{o.batch ? `, in bulk (${o.batch})` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Notes ({data.notes.length})</h2>
          {data.canEnter && (
            <Link href={`/field/note${q}${sep}task=${encodeURIComponent(a.id)}`} className="text-sm font-semibold text-accent">
              + Add note
            </Link>
          )}
        </div>
        {!data.notes.length && <p className="text-sm text-ink-mid">No notes on this activity yet.</p>}
        <ul className="space-y-2">
          {data.notes.map((n) => (
            <li key={n.id} className="rounded-2xl border border-paper-line bg-paper-card p-3">
              <p className="text-[11px] text-ink-mid">
                {n.author}
                {n.input === "voice" ? " · voice" : n.input === "photo" ? " · photo" : ""} · {when(n.at)}
                {n.area && ` · ${n.area}`}
              </p>
              <p className="mt-1 text-sm text-ink">{n.body}</p>
              {n.photoUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={n.photoUrl} alt="Note photo" className="mt-2 max-h-48 w-full rounded-xl object-cover" />
              )}
              {n.blocker && <p className="mt-1 text-xs font-semibold text-red-600">Blocker {n.blocker}</p>}
              {!n.blocker && n.flagged && <p className="mt-1 text-xs text-amber-700">Flagged: {n.flagged}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-mid">Daily progress ({data.progress.length})</h2>
        {!data.progress.length && <p className="text-sm text-ink-mid">No entries yet.</p>}
        <ul className="space-y-1">
          {data.progress.map((p, i) => (
            <li key={i} className="text-xs text-ink">
              {p.date}: {p.qty !== null ? `${p.qty} ${data.plan?.unit ?? ""}` : `${p.pct}%`} · {p.people} men × {p.hoursEach}h <span className="text-ink-mid">— {p.by ?? "unknown"}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function OwnerForm({
  org, taskId, current, onCancel, onSaved,
}: { org: string | null; taskId: string; current: Owner | null; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(current?.name ?? "");
  const [company, setCompany] = useState(current?.company ?? "");
  const [email, setEmail] = useState(current?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/programme/owner", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ org, taskId, name, company, email }),
    });
    const d = (await r.json().catch(() => ({}))) as any;
    setBusy(false);
    if (!r.ok) return setErr(d.error ?? "Couldn't save.");
    onSaved();
  };
  const field = "mt-1 min-h-[48px] w-full rounded-xl border border-paper-line bg-paper px-3 text-base text-ink";
  return (
    <div className="mt-3 space-y-3 border-t border-paper-line pt-3">
      <label className="block text-xs font-semibold text-ink-mid">
        Accountable person
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoComplete="off" />
      </label>
      <label className="block text-xs font-semibold text-ink-mid">
        Company doing the work
        <input className={field} value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company" autoComplete="off" />
      </label>
      <label className="block text-xs font-semibold text-ink-mid">
        Email <span className="font-normal">(optional, no account needed)</span>
        <input className={field} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" inputMode="email" autoComplete="off" />
      </label>
      <p className="text-[11px] text-ink-mid">Saved with your name and the time. Earlier owners stay in the history.</p>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={onCancel} className="min-h-[48px] rounded-xl border border-paper-line text-sm font-semibold text-ink">Cancel</button>
        <button
          onClick={save}
          disabled={busy || !name.trim() || !company.trim()}
          className="min-h-[48px] rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function PlanForm({
  org, taskId, current, onCancel, onSaved,
}: {
  org: string | null;
  taskId: string;
  current: { qty: number; unit: string } | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [qty, setQty] = useState(current ? String(current.qty) : "");
  const [unit, setUnit] = useState(current?.unit ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/programme/plan", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ org, taskId, qty: Number(qty), unit }),
    });
    const d = (await r.json().catch(() => ({}))) as any;
    setBusy(false);
    if (!r.ok) return setErr(d.error ?? "Couldn't save.");
    onSaved();
  };
  const field = "mt-1 min-h-[48px] w-full rounded-xl border border-paper-line bg-paper px-3 text-base text-ink";
  return (
    <div className="mt-3 space-y-3 border-t border-paper-line pt-3">
      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-2 block text-xs font-semibold text-ink-mid">
          Planned quantity
          <input className={field} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="1200" />
        </label>
        <label className="block text-xs font-semibold text-ink-mid">
          Unit
          <input className={field} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="m" list="plan-units" autoComplete="off" />
          <datalist id="plan-units">
            {["m", "m²", "m³", "nr", "t", "kg", "lm", "sets", "panels", "modules"].map((u) => <option key={u} value={u} />)}
          </datalist>
        </label>
      </div>
      <p className="text-[11px] text-ink-mid">Saved with your name and the time. Earlier figures stay in the history. A programme re-import never overwrites it.</p>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={onCancel} className="min-h-[48px] rounded-xl border border-paper-line text-sm font-semibold text-ink">Cancel</button>
        <button
          onClick={save}
          disabled={busy || !(Number(qty) > 0) || !unit.trim()}
          className="min-h-[48px] rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
