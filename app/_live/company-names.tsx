"use client";

import { useCallback, useEffect, useState } from "react";
import { companyKey } from "@/lib/org/company-key";
import { companyResolver } from "@/lib/org/company-resolve";

/* The workspace's company list, with "Correct a company name". A correction
   is an append-only record linking the old name to the new one, with who and
   when. Nothing is edited or deleted; totals and duplicate checks treat both
   names as one company from then on. */

const input =
  "w-full min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent";

type Correction = {
  id: string;
  from: string;
  to: string;
  reason: string | null;
  by: string;
  at: string;
  reversal: { reason: string; by: string; at: string } | null;
};
type Listing = { companies: string[]; corrections: Correction[]; canCorrect: boolean; canReverse: boolean };

const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

export function CompanyNames({ org }: { org?: string | null }) {
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [typeNew, setTypeNew] = useState(false);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/companies${org ? `?org=${encodeURIComponent(org)}` : ""}`, { cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setError(d.error ?? "Couldn't load the company list.");
    setError(null);
    setData(d);
  }, [org]);
  useEffect(() => {
    load();
  }, [load]);

  const sameAs = typeNew && to.trim() ? (data?.companies ?? []).find((c) => companyKey(c) === companyKey(to)) ?? null : null;
  const target = sameAs ?? to.trim();
  const ready = !!from && !!target && companyKey(from) !== companyKey(target);

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/companies/correct", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, from, to: target, reason }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string; from?: string; to?: string };
    setBusy(false);
    if (!res.ok) {
      setConfirming(false);
      return setError(d.error ?? "Couldn't save the correction.");
    }
    setNote(`Saved: "${d.from}" now counts as "${d.to}".`);
    setFrom("");
    setTo("");
    setReason("");
    setTypeNew(false);
    setConfirming(false);
    load();
  }

  if (!data) return error ? <p className="text-sm text-red-600">{error}</p> : <p className="text-xs text-ink-mid">Loading…</p>;

  return (
    <div className="space-y-4">
      {data.companies.length === 0 ? (
        <p className="text-sm text-ink-mid">No companies yet. They&apos;re added when you name an owner or record a hold-up.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {data.companies.map((c) => (
            <li key={c} className="rounded-full border border-paper-line bg-paper-card px-3 py-1 text-sm text-ink">
              {c}
            </li>
          ))}
        </ul>
      )}

      {data.canCorrect && data.companies.length > 0 && (
        <div className="space-y-2 rounded-xl border border-paper-line bg-paper p-3">
          <p className="text-sm font-semibold text-ink">Correct a company name</p>
          <label className="block text-xs text-ink-mid">
            Wrong name
            <select value={from} onChange={(e) => { setFrom(e.target.value); setConfirming(false); }} className={`${input} mt-1`}>
              <option value="">Pick the wrong name…</option>
              {data.companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <div className="text-xs text-ink-mid">
            Right name
            {typeNew ? (
              <>
                <input value={to} onChange={(e) => { setTo(e.target.value); setConfirming(false); }} placeholder="Correct company name" className={`${input} mt-1`} />
                {sameAs && <p className="mt-1 text-[11px] text-ink">Already on the list as &quot;{sameAs}&quot;. That one will be used.</p>}
                <button type="button" onClick={() => { setTypeNew(false); setTo(""); }} className="mt-1 text-xs font-semibold text-accent-deep">
                  Pick from the list instead
                </button>
              </>
            ) : (
              <select
                value={to}
                onChange={(e) => {
                  setConfirming(false);
                  if (e.target.value === "__new__") {
                    setTypeNew(true);
                    setTo("");
                  } else setTo(e.target.value);
                }}
                className={`${input} mt-1`}
              >
                <option value="">Pick the right name…</option>
                {data.companies
                  .filter((c) => c !== from)
                  .map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                <option value="__new__">+ Type the right name</option>
              </select>
            )}
          </div>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why? (optional)" className={input} />
          {confirming ? (
            <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
              <p className="text-sm text-ink">
                From now on &quot;{from}&quot; counts as &quot;{target}&quot; in totals and duplicate checks. Records saved as &quot;{from}&quot;
                keep that name and show &quot;saved as&quot;. This can&apos;t be undone, only corrected again.
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={save} disabled={busy} className="min-h-[44px] flex-1 rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50">
                  {busy ? "Saving…" : "Save correction"}
                </button>
                <button type="button" onClick={() => setConfirming(false)} className="min-h-[44px] flex-1 rounded-xl border border-paper-line bg-paper-card text-sm font-semibold text-ink">
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={!ready}
              className="min-h-[44px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
            >
              Correct the name
            </button>
          )}
        </div>
      )}
      {note && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{note}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      {data.corrections.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Corrections</p>
          <ul className="mt-1 space-y-2">
            {data.corrections.map((c) => (
              <CorrectionRow key={c.id} org={org} c={c} all={data.corrections} companies={data.companies} canReverse={data.canReverse} onDone={(n) => { setNote(n); load(); }} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** One correction in the history, with "Reverse" for admins. */
function CorrectionRow({
  org,
  c,
  all,
  companies,
  canReverse,
  onDone,
}: {
  org?: string | null;
  c: Correction;
  all: Correction[];
  companies: string[];
  canReverse: boolean;
  onDone: (note: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // What the old name will count as once this correction no longer counts.
  const after = companyResolver(
    all.map((x) => ({ fromName: x.from, toName: x.to, at: x.at, reversed: !!x.reversal || x.id === c.id })),
    companies,
  );
  const fromAfter = after.name(c.from);
  const afterText =
    companyKey(fromAfter) === companyKey(c.from)
      ? `"${c.from}" and "${c.to}" count as separate companies again.`
      : `"${c.from}" counts as "${fromAfter}" again (its earlier correction), separate from "${c.to}".`;

  async function reverse() {
    if (reason.trim().length < 3 || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/companies/reverse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, correctionId: c.id, reason }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) return setError(d.error ?? "Couldn't reverse it.");
    setOpen(false);
    onDone(`Reversed. ${afterText}`);
  }

  return (
    <li className="rounded-lg border border-paper-line bg-paper-card px-3 py-2 text-xs text-ink">
      <p className={c.reversal ? "text-ink-mid line-through" : ""}>
        &quot;{c.from}&quot; → &quot;{c.to}&quot;
      </p>
      <p className="text-ink-mid">
        Corrected by {c.by}, {fmtAt(c.at)}
        {c.reason ? ` · ${c.reason}` : ""}
      </p>
      {c.reversal && (
        <p className="mt-1 text-ink">
          Reversed by {c.reversal.by}, {fmtAt(c.reversal.at)} · {c.reversal.reason}
        </p>
      )}
      {!c.reversal && canReverse && !open && (
        <button type="button" onClick={() => setOpen(true)} className="mt-1 text-xs font-semibold text-accent-deep">
          Reverse this correction
        </button>
      )}
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm text-ink">From now on {afterText} The correction and this reversal both stay in the history.</p>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it being reversed? (required)" className={input} />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={reverse}
              disabled={busy || reason.trim().length < 3}
              className="min-h-[44px] flex-1 rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
            >
              {busy ? "Reversing…" : "Reverse it"}
            </button>
            <button type="button" onClick={() => { setOpen(false); setError(null); }} className="min-h-[44px] flex-1 rounded-xl border border-paper-line bg-paper-card text-sm font-semibold text-ink">
              Cancel
            </button>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </li>
  );
}
