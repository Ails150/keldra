"use client";

import { useMemo, useState } from "react";
import type { ProgrammeData, ProgrammeTask } from "./programme-data";
import { inWbsGroup, wbsGroups } from "./programme-groups";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Set the accountable person and company on many activities at once.
// Pick a WBS group (any level, everything under it included) or use the list
// the page is currently showing. Each activity still gets its own unchangeable
// owner record with the name and time; single activities can be changed after.

export function BulkOwners({
  data,
  org,
  shown,
  shownLabel,
  onDone,
  phone = false,
}: {
  data: ProgrammeData;
  org: string | null;
  /** The activities the page is currently showing (its filters applied). */
  shown: ProgrammeTask[];
  /** Plain description of that list, e.g. 'Filtered list: search "cable", No company yet'. */
  shownLabel: string;
  onDone: () => void;
  phone?: boolean;
}) {
  const groups = useMemo(() => wbsGroups(data.tasks), [data.tasks]);
  const [mode, setMode] = useState<"wbs" | "list">("wbs");
  const [groupSearch, setGroupSearch] = useState("");
  const [group, setGroup] = useState<string>("");
  const [onlyNoOwner, setOnlyNoOwner] = useState(true);
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const known = useMemo(() => {
    const people = new Map<string, { name: string; company: string; email: string | null }>();
    const companies = new Set<string>();
    for (const t of data.tasks) {
      if (!t.owner) continue;
      companies.add(t.owner.company);
      people.set(`${t.owner.name}|${t.owner.company}`, { name: t.owner.name, company: t.owner.company, email: t.owner.email });
    }
    return { people: [...people.values()], companies: [...companies].sort() };
  }, [data.tasks]);

  const gs = groupSearch.trim().toLowerCase();
  const groupOptions = gs ? groups.filter((g) => g.path.toLowerCase().includes(gs)).slice(0, 200) : groups.slice(0, 400);

  const base = mode === "wbs" ? (group ? data.tasks.filter((t) => inWbsGroup(t, group)) : []) : shown;
  const picked = onlyNoOwner ? base.filter((t) => !t.owner) : base;
  const n = name.trim();
  const c = company.trim();
  const e = email.trim().toLowerCase() || null;
  const same = picked.filter((t) => t.owner && t.owner.name === n && t.owner.company === c && (t.owner.email ?? null) === e).length;
  const replacing = picked.filter((t) => t.owner).length - same;
  const toSet = picked.length - same;
  const scope =
    (mode === "wbs" ? `WBS group: ${group}` : shownLabel) + (onlyNoOwner ? " (activities with no owner only)" : "");

  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch("/api/programme/owner/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ org, taskIds: picked.map((t) => t.id), name: n, company: c, email: e ?? "", scope }),
    });
    const d = (await r.json().catch(() => ({}))) as any;
    setBusy(false);
    setConfirming(false);
    if (!r.ok) return setErr(d.error ?? "Couldn't save the owners.");
    setResult(
      `Owner set on ${d.set} activit${d.set === 1 ? "y" : "ies"}` +
        (d.changed ? ` (${d.changed} changed from an earlier owner)` : "") +
        (d.skipped ? `. ${d.skipped} already had this owner.` : "."),
    );
    onDone();
  };

  const field = phone
    ? "mt-1 min-h-[48px] w-full rounded-xl border border-paper-line bg-paper px-3 text-base text-ink"
    : "mt-1 min-h-[36px] w-full rounded-lg border border-paper-line bg-paper px-2 text-sm text-ink";
  const tab = (on: boolean) =>
    `rounded-full px-3 py-1.5 text-sm font-medium ${on ? "bg-accent-deep text-paper" : "border border-paper-line text-ink"}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={tab(mode === "wbs")} onClick={() => { setMode("wbs"); setConfirming(false); }}>
          A WBS group
        </button>
        <button type="button" className={tab(mode === "list")} onClick={() => { setMode("list"); setConfirming(false); }}>
          The list shown ({shown.length})
        </button>
      </div>

      {mode === "wbs" ? (
        <div className="space-y-2">
          <input className={field} placeholder="Find a WBS group" value={groupSearch} onChange={(ev) => setGroupSearch(ev.target.value)} />
          <select className={field} value={group} onChange={(ev) => { setGroup(ev.target.value); setConfirming(false); }} size={phone ? 1 : 8}>
            <option value="">Pick a group…</option>
            {groupOptions.map((g) => (
              <option key={g.path} value={g.path}>
                {"  ".repeat(gs ? 0 : g.depth - 1)}
                {gs ? g.path : g.path.split(" / ").pop()} — {g.count} activit{g.count === 1 ? "y" : "ies"}
                {g.noOwner ? `, ${g.noOwner} with no owner` : ""}
              </option>
            ))}
          </select>
          {group && <p className="text-xs text-ink-mid">Includes every activity under {group}.</p>}
        </div>
      ) : (
        <p className="text-xs text-ink-mid">{shownLabel}</p>
      )}

      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" checked={onlyNoOwner} onChange={(ev) => { setOnlyNoOwner(ev.target.checked); setConfirming(false); }} />
        Only activities with no owner yet
      </label>

      <label className="block text-xs font-semibold text-ink-mid">
        Accountable person
        <input className={field} list="bulk-owner-people" value={name} autoComplete="off"
          onChange={(ev) => {
            setName(ev.target.value);
            const p = known.people.find((x) => x.name === ev.target.value);
            if (p && !company) { setCompany(p.company); if (p.email) setEmail(p.email); }
          }} placeholder="Name" />
        <datalist id="bulk-owner-people">{known.people.map((p) => <option key={`${p.name}|${p.company}`} value={p.name}>{p.company}</option>)}</datalist>
      </label>
      <label className="block text-xs font-semibold text-ink-mid">
        Company doing the work
        <input className={field} list="bulk-owner-companies" value={company} onChange={(ev) => setCompany(ev.target.value)} placeholder="Company" autoComplete="off" />
        <datalist id="bulk-owner-companies">{known.companies.map((x) => <option key={x} value={x} />)}</datalist>
      </label>
      <label className="block text-xs font-semibold text-ink-mid">
        Email <span className="font-normal">(optional, no account needed)</span>
        <input className={field} value={email} onChange={(ev) => setEmail(ev.target.value)} placeholder="name@company.com" inputMode="email" autoComplete="off" />
      </label>

      {err && <p className="text-sm text-red-600">{err}</p>}
      {result && <p className="text-sm font-medium text-green-700">{result}</p>}

      {!confirming ? (
        <button
          type="button"
          disabled={!picked.length || !n || !c || toSet === 0}
          onClick={() => { setResult(null); setConfirming(true); }}
          className={`${phone ? "min-h-[48px] w-full" : "min-h-[40px] px-4"} rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50`}
        >
          {picked.length ? `Set owner on ${toSet} activit${toSet === 1 ? "y" : "ies"}` : "Pick some activities"}
        </button>
      ) : (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-ink">
          <p>
            This sets <strong>{n}</strong> ({c}) as accountable for <strong>{toSet}</strong> activit{toSet === 1 ? "y" : "ies"}.
            {replacing > 0 && <> {replacing} already have a different owner, which will be changed (the earlier owner stays in each activity&apos;s history).</>}
            {same > 0 && <> {same} already have this owner and are left as they are.</>}
          </p>
          <p className="mt-1 text-xs text-ink-mid">Each activity gets its own record with your name and the time. You can still change single activities afterwards.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setConfirming(false)} className="min-h-[44px] rounded-xl border border-paper-line font-semibold">Cancel</button>
            <button type="button" onClick={save} disabled={busy} className="min-h-[44px] rounded-xl bg-accent-deep font-semibold text-paper disabled:opacity-50">
              {busy ? "Saving…" : "Confirm"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
