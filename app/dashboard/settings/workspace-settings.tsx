"use client";

import { useEffect, useState } from "react";

type View = { ownerEmails: boolean; dailySummary: boolean; allowedSenders: string[]; holdupChase: boolean; holdupChaseEmails: boolean };

const input =
  "w-full min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent";

function Switch({
  label,
  hint,
  on,
  busy,
  onChange,
}: {
  label: string;
  hint: string;
  on: boolean;
  busy: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-2xl border border-paper-line bg-paper-card p-4">
      <div>
        <p className="text-sm font-semibold text-ink">{label}</p>
        <p className="mt-0.5 text-xs text-ink-mid">{hint}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={busy}
        onClick={() => onChange(!on)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-green-600" : "bg-paper-line"}`}
      >
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-paper shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`} />
        <span className="sr-only">{on ? "On" : "Off"}</span>
      </button>
    </div>
  );
}

// Org admin's own switches: owner emails, 7am summary, allowed senders.
export default function WorkspaceSettings() {
  const [v, setV] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [entry, setEntry] = useState("");

  useEffect(() => {
    fetch("/api/workspace-settings", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) setError(d.error ?? "Couldn't load settings.");
        else setV(d);
      })
      .catch(() => setError("Couldn't load settings."));
  }, []);

  async function save(patch: Partial<View>) {
    setBusy(true);
    setError(null);
    const r = await fetch("/api/workspace-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      setError(d.error ?? "Couldn't save.");
      return false;
    }
    setV(d);
    return true;
  }

  async function addSender() {
    if (!v || !entry.trim()) return;
    if (await save({ allowedSenders: [...v.allowedSenders, entry.trim()] })) setEntry("");
  }

  if (!v) return error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null;

  return (
    <section className="mx-auto max-w-2xl px-8 pt-10">
      <h2 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 22 }}>
        Emails
      </h2>
      <div className="mt-3 space-y-3">
        <Switch
          label="Email blocker owners"
          hint="When you name an owner, Keldra emails them from the blocker's own address, and their reply lands back on the blocker."
          on={v.ownerEmails}
          busy={busy}
          onChange={(on) => save({ ownerEmails: on })}
        />
        <Switch
          label="7am daily summary"
          hint="Each morning at 7am: blockers with no owner, then overdue ones, then a one-line progress count. Sent to your org admins and managers."
          on={v.dailySummary}
          busy={busy}
          onChange={(on) => save({ dailySummary: on })}
        />
        <Switch
          label="Chase and escalate overdue hold-ups"
          hint="The day after a hold-up's needed-by date: chase the owner. 2 days later: escalate to the activity's accountable person. 2 days after that: escalate to the org admin. Each step goes on the hold-up's history. Nothing is emailed unless the switch below is on."
          on={v.holdupChase}
          busy={busy}
          onChange={(on) => save({ holdupChase: on })}
        />
        <Switch
          label="Email each chase and escalation"
          hint={`Locked. Only Keldra can switch this on. ${v.holdupChaseEmails ? "On: each step is emailed" : "Off: steps are recorded, nothing is emailed"}${v.holdupChaseEmails && !v.holdupChase ? ", once chasing is on" : ""}.`}
          on={v.holdupChaseEmails}
          busy={true}
          onChange={() => {}}
        />
      </div>

      <h2 className="mt-8 font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 22 }}>
        Who can forward to your address
      </h2>
      <p className="mt-1 text-sm text-ink-mid">
        Mail from anyone else waits in Unfiled. Add a full address, or <code className="font-mono">@yourcompany.com</code> for
        everyone at a company. Public providers like @gmail.com can&apos;t be added as a whole domain.
      </p>
      <ul className="mt-3 space-y-2">
        {v.allowedSenders.length === 0 && <li className="text-sm text-ink-mid">Only your own team for now.</li>}
        {v.allowedSenders.map((s) => (
          <li key={s} className="flex items-center justify-between rounded-xl border border-paper-line bg-paper-card px-3 py-2">
            <span className="font-mono text-sm text-ink">{s}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => save({ allowedSenders: v.allowedSenders.filter((x) => x !== s) })}
              className="text-sm text-ink-mid hover:text-red-600 disabled:opacity-50"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex gap-2">
        <input
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addSender()}
          placeholder="name@company.com or @company.com"
          className={input}
        />
        <button
          type="button"
          onClick={addSender}
          disabled={busy || !entry.trim()}
          className="min-h-[44px] rounded-xl bg-ink px-4 text-sm font-medium text-paper disabled:opacity-50"
        >
          Add
        </button>
      </div>
      <p className="mt-2 text-xs text-ink-mid">Your own Keldra team can always forward.</p>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </section>
  );
}
