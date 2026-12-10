"use client";

import { useCallback, useEffect, useState } from "react";
import { HeldUpCard, HeldUpForm, type HeldUpRecord } from "./held-up";
import { ActivityPicker, type PickedActivity } from "./activity-picker";

/* Shared live-workspace UI: the forwarding address with a copy button, "Who
   owns this?", the open blocker list, the Unfiled queue and project creation.
   Used by /dashboard/site-inbox (web) and /field (phone). */

export type LiveBlocker = {
  id: string;
  ref: string | null;
  what: string;
  where: string | null;
  type: string | null;
  holdsUp: string | null;
  neededBy: string | null;
  owner: string | null;
  ownerCompany: string | null;
  ownerEmail: string | null;
  state: string;
  source: string | null;
  raisedBy: string | null;
  raisedAt: string;
  daysOpen: number;
  costPerDay: number;
  overdue: boolean;
  photoUrl: string | null;
  replies: { from: string | null; text: string; at: string }[];
  /** The programme activity it holds up. */
  activity?: { id: string; code: string; name: string } | null;
};

export type TimelineItem = {
  id: string;
  at: string;
  source: "scopey" | "summary" | "note";
  sourceLabel: string;
  body: string;
  area: string | null;
  kind: "blocker" | "progress" | "flagged";
  blockerId: string | null;
  noteId: string | null;
  photoUrl: string | null;
};

export type Workspace = {
  orgId: string;
  orgName: string;
  alias: string | null;
  address: string | null;
  project: { id: string; name: string } | null;
  ownerEmailsOn: boolean;
  dailySummaryOn: boolean;
  blockers: LiveBlocker[];
  unfiled: { id: string; from: string | null; subject: string | null; reason: string | null; at: string; excerpt: string }[];
  summaries: {
    id: string;
    from: string | null;
    subject: string | null;
    at: string;
    blockers: number;
    progress: number;
    events: { kind: string; body: string; location: string | null; reason: string | null }[];
  }[];
  progress24h: number;
  notes24h: number;
  areas: string[];
  timeline: TimelineItem[];
  people: { name: string; company: string | null; email: string | null }[];
  places: string[];
  role: string;
  canAdmin: boolean;
};

export function orgQuery(org: string | null | undefined): string {
  return org ? `?org=${encodeURIComponent(org)}` : "";
}

export function useWorkspace(org: string | null | undefined) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const res = await fetch(`/api/site-inbox${orgQuery(org)}`, { cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as Workspace & { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Couldn't load the workspace.");
      return;
    }
    setError(null);
    setWs(data);
  }, [org]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { ws, error, reload };
}

const input =
  "w-full min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent";

export function CopyAddress({ address, onCopied }: { address: string; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = address;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    onCopied?.();
    setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="rounded-lg bg-paper-warm px-3 py-2 font-mono text-sm text-ink">{address}</code>
      <button
        type="button"
        onClick={copy}
        className="min-h-[40px] rounded-xl bg-ink px-4 text-sm font-medium text-paper transition-colors hover:bg-accent"
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}

export function CreateProject({ org, onCreated }: { org?: string | null; onCreated?: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function create() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, org: org ?? undefined }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Couldn't create the project.");
      return;
    }
    onCreated?.();
  }
  return (
    <div className="rounded-2xl border border-accent/30 bg-accent/5 p-4 text-left">
      <p className="text-sm font-semibold text-ink">Create your project</p>
      <p className="mt-0.5 text-xs text-ink-mid">Your workspace is empty. Name the project and start logging.</p>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="e.g. Site name or job number"
        className={`${input} mt-3`}
      />
      <button
        type="button"
        onClick={create}
        disabled={busy || !name.trim()}
        className="mt-3 min-h-[48px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
      >
        {busy ? "Creating…" : "Create project"}
      </button>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

function money(n: number): string {
  return `£${Math.round(n).toLocaleString("en-GB")}`;
}

export function WhoOwnsThis({
  org,
  blocker,
  people,
  ownerEmailsOn,
  onSaved,
  allowHeldUp = false,
  defaultTask = null,
}: {
  org?: string | null;
  blocker: LiveBlocker;
  people: Workspace["people"];
  ownerEmailsOn: boolean;
  onSaved: (note: string) => void;
  /** Show the "Needed by a date" / "Held us up on a day" choice (new blockers only). */
  allowHeldUp?: boolean;
  defaultTask?: { id: string; code: string; name: string } | null;
}) {
  const [mode, setMode] = useState<"needed_by" | "held_up">("needed_by");
  const [heldUp, setHeldUp] = useState<HeldUpRecord | null>(null);
  const [name, setName] = useState(blocker.owner ?? "");
  const [company, setCompany] = useState(blocker.ownerCompany ?? "");
  const [email, setEmail] = useState(blocker.ownerEmail ?? "");
  const [neededBy, setNeededBy] = useState(blocker.neededBy ?? "");
  const [holdsUp, setHoldsUp] = useState(blocker.holdsUp ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = `people-${blocker.id}`;

  function pickPerson(v: string) {
    setName(v);
    const p = people.find((x) => x.name === v);
    if (p) {
      if (p.company) setCompany(p.company);
      if (p.email) setEmail(p.email);
    }
  }

  async function save() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/blockers/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, blockerId: blocker.id, name, company, email, neededBy, holdsUp }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; emailNote?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Couldn't save.");
      return;
    }
    onSaved(data.emailNote ?? "Saved.");
  }

  if (heldUp) return <div className="mt-3"><HeldUpCard org={org} record={heldUp} canAct /></div>;

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-paper-line bg-paper p-3">
      {allowHeldUp && (
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["needed_by", "Needed by a date"],
              ["held_up", "Held us up on a day"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={`min-h-[48px] rounded-xl border px-2 text-sm font-semibold ${
                mode === m ? "border-accent-deep bg-accent-deep text-paper" : "border-paper-line bg-paper-card text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <input list={listId} value={name} onChange={(e) => pickPerson(e.target.value)} placeholder="Owner's name" className={input} />
      <datalist id={listId}>
        {people.map((p) => (
          <option key={`${p.name}-${p.email}`} value={p.name}>
            {[p.company, p.email].filter(Boolean).join(" · ")}
          </option>
        ))}
      </datalist>
      {mode !== "held_up" && (
        <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company" className={input} />
      )}
      <input
        type="email"
        inputMode="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email (no Keldra account needed)"
        className={input}
      />
      {mode === "held_up" ? (
        <HeldUpForm
          org={org}
          blockerId={blocker.id}
          owner={{ name, company, email }}
          defaultTask={defaultTask}
          onSaved={(r) => setHeldUp(r)}
        />
      ) : (
      <>
      <label className="block text-xs text-ink-mid">
        Needed by
        <input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} className={`${input} mt-1`} />
      </label>
      <input value={holdsUp} onChange={(e) => setHoldsUp(e.target.value)} placeholder="What does it hold up? (optional)" className={input} />
      <p className="text-[11px] text-ink-mid">
        {ownerEmailsOn
          ? "Saving emails the owner from this blocker's own address. Their reply lands here."
          : "Owner emails are off for this workspace. Saving sends nothing."}
      </p>
      <button
        type="button"
        onClick={save}
        disabled={busy || !name.trim()}
        className="min-h-[44px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
      >
        {busy ? "Saving…" : "Save owner"}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
      </>
      )}
    </div>
  );
}

export function BlockerList({
  org,
  ws,
  onChanged,
}: {
  org?: string | null;
  ws: Workspace;
  onChanged: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const unowned = ws.blockers.filter((b) => !b.owner);
  const owned = ws.blockers.filter((b) => b.owner);
  const ordered = [...unowned, ...owned.filter((b) => b.overdue), ...owned.filter((b) => !b.overdue)];

  if (ordered.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-paper-line bg-paper-card p-6 text-center text-sm text-ink-mid">
        No open blockers.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {note && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}</p>}
      {ordered.map((b) => (
        <div key={b.id} className="rounded-2xl border border-paper-line bg-paper-card p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-medium leading-snug text-ink">{b.what}</p>
            {!b.owner ? (
              <span className="shrink-0 rounded-full bg-red-100 px-2.5 py-0.5 text-[10px] font-semibold text-red-700">No owner</span>
            ) : b.overdue ? (
              <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">Past date</span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-ink-mid">
            {[
              b.where,
              b.type,
              `${b.daysOpen} ${b.daysOpen === 1 ? "day" : "days"} open`,
              b.neededBy ? `needed by ${b.neededBy}` : null,
              b.costPerDay > 0 ? `${money(b.costPerDay)}/day` : null,
              b.source === "email" ? "from site summary" : b.source === "phone" ? "from phone" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {b.owner && (
            <p className="mt-1 text-xs text-ink">
              Owner: <span className="font-semibold">{b.owner}</span>
              {b.ownerCompany ? ` · ${b.ownerCompany}` : ""}
              {b.ownerEmail ? <span className="text-ink-mid"> · {b.ownerEmail}</span> : null}
            </p>
          )}
          {b.holdsUp && <p className="mt-1 text-xs text-ink-mid">Holds up: {b.holdsUp}</p>}
          {ws.project && <BlockerActivity org={org} blocker={b} canEdit={ws.role !== "viewer"} onChanged={onChanged} />}
          {ws.role !== "viewer" && <ClearBlocker org={org} blockerId={b.id} onCleared={(n) => { setNote(n); onChanged(); }} />}
          {b.photoUrl && (
            <a href={b.photoUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-accent-deep underline">
              View photo
            </a>
          )}
          {b.replies.length > 0 && (
            <div className="mt-2 space-y-1 border-l-2 border-accent/40 pl-3">
              {b.replies.map((r, i) => (
                <p key={i} className="text-xs text-ink">
                  <span className="text-ink-mid">{r.from ?? "Reply"}:</span> {r.text}
                </p>
              ))}
            </div>
          )}
          {ws.role !== "viewer" && (
            <button
              type="button"
              onClick={() => setOpenId(openId === b.id ? null : b.id)}
              className={`mt-3 min-h-[40px] rounded-xl px-4 text-sm font-semibold ${
                b.owner ? "border border-paper-line text-ink" : "bg-red-600 text-paper"
              }`}
            >
              {b.owner ? "Change owner" : "Who owns this?"}
            </button>
          )}
          {openId === b.id && (
            <WhoOwnsThis
              org={org}
              blocker={b}
              people={ws.people}
              ownerEmailsOn={ws.ownerEmailsOn}
              onSaved={(n) => {
                setOpenId(null);
                setNote(n);
                onChanged();
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function UnfiledQueue({ org, ws, onChanged }: { org?: string | null; ws: Workspace; onChanged: () => void }) {
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function file(unfiledId: string, action: "blocker" | "summary") {
    const blockerId = pick[unfiledId];
    if (action === "blocker" && !blockerId) {
      setError("Pick a blocker first.");
      return;
    }
    setBusy(unfiledId);
    setError(null);
    const res = await fetch("/api/site-inbox/file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, unfiledId, blockerId, action }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(null);
    if (!res.ok) {
      setError(data.error ?? "Couldn't file it.");
      return;
    }
    onChanged();
  }

  if (ws.unfiled.length === 0) {
    return <p className="text-sm text-ink-mid">Nothing unfiled.</p>;
  }
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-600">{error}</p>}
      {ws.unfiled.map((u) => (
        <div key={u.id} className="rounded-2xl border border-paper-line bg-paper-card p-4">
          <p className="text-sm font-medium text-ink">{u.subject || "(no subject)"}</p>
          <p className="mt-0.5 text-xs text-ink-mid">
            {u.from ?? "unknown sender"} · {new Date(u.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
            {u.reason ? ` · ${u.reason}` : ""}
          </p>
          {u.excerpt && <p className="mt-2 text-xs text-ink">{u.excerpt}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              value={pick[u.id] ?? ""}
              onChange={(e) => setPick((p) => ({ ...p, [u.id]: e.target.value }))}
              className="min-h-[40px] max-w-full rounded-xl border border-paper-line bg-paper-card px-3 text-sm text-ink"
            >
              <option value="">Pick the blocker…</option>
              {ws.blockers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.what.slice(0, 70)}
                  {b.where ? ` · ${b.where}` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy === u.id}
              onClick={() => file(u.id, "blocker")}
              className="min-h-[40px] rounded-xl bg-ink px-4 text-sm font-medium text-paper disabled:opacity-50"
            >
              File to blocker
            </button>
            <button
              type="button"
              disabled={busy === u.id}
              onClick={() => file(u.id, "summary")}
              className="min-h-[40px] rounded-xl border border-paper-line px-4 text-sm font-medium text-ink disabled:opacity-50"
            >
              Split as site summary
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// One timeline per project: Scopey / site-summary events and phone notes,
// newest first, each marked with where it came from.
export function Timeline({ ws }: { ws: Workspace }) {
  if (ws.timeline.length === 0) {
    return <p className="text-sm text-ink-mid">Nothing yet. Forward a site summary or add a note from the phone.</p>;
  }
  let lastDay = "";
  return (
    <ol className="space-y-2">
      {ws.timeline.map((t) => {
        const d = new Date(t.at);
        const day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
        const showDay = day !== lastDay;
        lastDay = day;
        return (
          <li key={t.id}>
            {showDay && <p className="mb-1 mt-4 text-[11px] font-semibold uppercase tracking-wide text-ink-mid">{day}</p>}
            <div className="flex gap-3 rounded-xl border border-paper-line bg-paper-card p-3">
              <span className="w-11 shrink-0 font-mono text-[11px] text-ink-mid">
                {d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      t.source === "note" ? "bg-accent/10 text-accent-deep" : "bg-sky-50 text-sky-800"
                    }`}
                  >
                    {t.sourceLabel}
                  </span>
                  {t.kind === "blocker" && <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700">blocker</span>}
                  {t.kind === "flagged" && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">flagged</span>}
                  {t.area && <span className="text-[11px] text-ink-mid">{t.area}</span>}
                </div>
                <p className="mt-1 text-sm text-ink">{t.body}</p>
                {t.photoUrl && (
                  <a href={t.photoUrl} target="_blank" rel="noreferrer" className="text-xs text-accent-deep underline">
                    View photo
                  </a>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Which programme activity a blocker holds up, with link / change for editors. */
function BlockerActivity({
  org,
  blocker,
  canEdit,
  onChanged,
}: {
  org?: string | null;
  blocker: LiveBlocker;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const a = blocker.activity ?? null;

  async function link(next: PickedActivity | null) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/blockers/activity", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, blockerId: blocker.id, taskId: next?.id ?? null }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) return setError(d.error ?? "Couldn't link it.");
    setEditing(false);
    onChanged();
  }

  if (editing) {
    return (
      <div className="mt-2 space-y-2 rounded-xl border border-paper-line bg-paper p-3">
        <ActivityPicker org={org} value={null} onChange={(t) => t && link(t)} label="Which activity does it hold up?" />
        <div className="flex gap-3 text-xs">
          {a && (
            <button type="button" disabled={busy} onClick={() => link(null)} className="font-semibold text-ink-mid hover:text-red-600">
              Not on the programme
            </button>
          )}
          <button type="button" onClick={() => setEditing(false)} className="font-semibold text-accent-deep">
            Cancel
          </button>
        </div>
        {busy && <p className="text-xs text-ink-mid">Saving…</p>}
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }
  return (
    <p className="mt-1 text-xs text-ink">
      {a ? (
        <>
          Holds up activity <span className="font-semibold">{a.code}</span> · {a.name}
        </>
      ) : (
        <span className="text-ink-mid">Not linked to an activity</span>
      )}
      {canEdit && (
        <button type="button" onClick={() => setEditing(true)} className="ml-2 font-semibold text-accent-deep">
          {a ? "Change" : "Link to activity"}
        </button>
      )}
    </p>
  );
}

/** "Mark cleared": stops chasing; recorded with who, when and an optional note. */
function ClearBlocker({ org, blockerId, onCleared }: { org?: string | null; blockerId: string; onCleared: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function clear() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/blockers/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, blockerId, note }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) return setError(d.error ?? "Couldn't clear it.");
    setOpen(false);
    onCleared("Marked cleared. Chasing has stopped.");
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 text-xs font-semibold text-emerald-700">
        Mark cleared
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="How was it cleared? (optional)" className={input} />
      <div className="flex gap-2">
        <button type="button" onClick={clear} disabled={busy} className="min-h-[44px] flex-1 rounded-xl bg-emerald-700 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "Saving…" : "Mark cleared"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-[44px] flex-1 rounded-xl border border-paper-line bg-paper-card text-sm font-semibold text-ink">
          Cancel
        </button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
