"use client";

import { useEffect, useMemo, useState } from "react";
import { companyKey } from "@/lib/org/company-key";

/* "Held us up on a day": a hold-up that has already happened. Shown on the
   "Blocker made. Who owns this?" screen next to "Needed by a date". Saved once,
   never changed, not chased. Totals are "Time held up" and "Man hours held up". */

const input =
  "w-full min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent";

export type HeldUpRecord = {
  id: string;
  blockerId: string;
  ref: string | null;
  what: string | null;
  happenedOn: string;
  durationValue: number;
  durationUnit: "hours" | "days";
  hoursPerDay: number;
  heldHours: number;
  menAffected: number | null;
  manHours: number | null;
  ownerName: string;
  ownerCompany: string;
  /** The company name the record was saved with, if since corrected. */
  savedCompany?: string;
  ownerEmail: string | null;
  whatHeldUp: string | null;
  task: { id: string; code: string; name: string } | null;
  loggedDaysAfter: number;
  savedBy: string;
  savedAt: string;
  ongoingBlocker: { id: string; ref: string | null } | null;
};

export type HeldUpTotal = { company: string; records: number; hours: number; days: number; manHours: number; menNotRecorded: number };

const fmtDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const n1 = (x: number) => (Math.round(x * 10) / 10).toLocaleString("en-GB");
const plural = (n: number, one: string, many = `${one}s`) => `${n1(n)} ${n === 1 ? one : many}`;
const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

export function heldForText(r: { durationValue: number; durationUnit: "hours" | "days" }) {
  return plural(r.durationValue, r.durationUnit === "hours" ? "hour" : "day");
}

/** The saved record, as it shows on the blocker, activity and timeline. */
export function HeldUpCard({ org, record, canAct, onChanged }: { org?: string | null; record: HeldUpRecord; canAct: boolean; onChanged?: () => void }) {
  const [asking, setAsking] = useState(false);
  const [neededBy, setNeededBy] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [made, setMade] = useState<{ ref: string } | null>(record.ongoingBlocker?.ref ? { ref: record.ongoingBlocker.ref } : null);
  const r = record;
  const days = r.heldHours / r.hoursPerDay;

  async function continueIt() {
    if (!neededBy || busy) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/blockers/held-up/ongoing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, heldUpId: r.id, neededBy }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; ref?: string; emailNote?: string };
    setBusy(false);
    if (!res.ok) return setMsg(data.error ?? "Couldn't make the blocker.");
    setMade({ ref: data.ref ?? "" });
    setAsking(false);
    setMsg(`Blocker ${data.ref} made. It counts time from today. ${data.emailNote ?? ""}`.trim());
    onChanged?.();
  }

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-ink">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
        Held up · {fmtDay(r.happenedOn)} · {heldForText(r)}
        {r.menAffected ? ` · ${r.menAffected} ${r.menAffected === 1 ? "man" : "men"}` : ""}
      </p>
      <p className="mt-1">
        Time held up: <strong>{plural(days, "day")}</strong> ({plural(r.heldHours, "hour")}) · Man hours held up:{" "}
        <strong>{r.manHours === null ? "men not recorded" : n1(r.manHours)}</strong>
      </p>
      {r.task && (
        <p className="mt-1 text-xs text-ink-mid">
          Activity: {r.task.code} · {r.task.name}
        </p>
      )}
      {r.whatHeldUp && <p className="mt-1 text-xs text-ink-mid">Held up: {r.whatHeldUp}</p>}
      <p className="mt-1 text-xs text-ink-mid">
        Owner: {r.ownerName} · {r.ownerCompany}
        {r.savedCompany && companyKey(r.savedCompany) !== companyKey(r.ownerCompany) ? ` (saved as "${r.savedCompany}")` : ""}
      </p>
      <p className="mt-1 text-xs text-ink-mid">
        Saved by {r.savedBy}, {fmtAt(r.savedAt)}
        {r.loggedDaysAfter > 0 ? ` · logged ${plural(r.loggedDaysAfter, "day")} after` : ""}. Can&apos;t be changed.
      </p>
      {made ? (
        <p className="mt-2 text-xs font-semibold text-ink">Still ongoing: continued as blocker {made.ref}, counting from the day it was made.</p>
      ) : (
        canAct &&
        (asking ? (
          <div className="mt-2 space-y-2">
            <label className="block text-xs text-ink-mid">
              Needed by
              <input type="date" min={todayIso()} value={neededBy} onChange={(e) => setNeededBy(e.target.value)} className={`${input} mt-1`} />
            </label>
            <p className="text-[11px] text-ink-mid">Makes a new blocker with the same owner. It counts time from today, so nothing is counted twice.</p>
            <button
              type="button"
              onClick={continueIt}
              disabled={!neededBy || busy}
              className="min-h-[44px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
            >
              {busy ? "Making blocker…" : "Make it a blocker"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setAsking(true)} className="mt-2 min-h-[40px] rounded-xl border border-paper-line bg-paper-card px-3 text-sm font-semibold text-ink">
            Still ongoing? Make it a blocker with a needed-by date
          </button>
        ))
      )}
      {msg && <p className="mt-2 text-xs text-ink">{msg}</p>}
    </div>
  );
}

/** The "Held us up on a day" fields. The owner fields come from the parent form. */
export function HeldUpForm({
  org,
  blockerId,
  owner,
  defaultTask,
  onSaved,
}: {
  org?: string | null;
  blockerId: string;
  owner: { name: string; company: string; email: string };
  defaultTask?: { id: string; code: string; name: string } | null;
  onSaved: (record: HeldUpRecord) => void;
}) {
  const today = todayIso();
  const [happenedOn, setHappenedOn] = useState(today);
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState<"hours" | "days">("hours");
  const [men, setMen] = useState("");
  const [task, setTask] = useState<{ id: string; code: string; name: string } | null>(defaultTask ?? null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: string; code: string; name: string }[]>([]);
  const [whatHeldUp, setWhatHeldUp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dup, setDup] = useState<{ by: string; at: string; ref: string | null } | null>(null);
  // Company: picked from the workspace's list, or added once as new.
  const [companies, setCompanies] = useState<string[] | null>(null);
  const [company, setCompany] = useState("");
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/companies${org ? `?org=${encodeURIComponent(org)}` : ""}`);
      const d = (await res.json().catch(() => ({}))) as { companies?: string[] };
      const list = d.companies ?? [];
      setCompanies(list);
      const hit = list.find((c) => companyKey(c) === companyKey(owner.company));
      if (hit) setCompany(hit);
    })();
    // Only on first load: later owner-name picks are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org]);
  useEffect(() => {
    if (!companies || !owner.company.trim()) return;
    const hit = companies.find((c) => companyKey(c) === companyKey(owner.company));
    if (hit) {
      setCompany(hit);
      setAdding(false);
    }
  }, [owner.company, companies]);
  const sameAs = adding && newName.trim() ? (companies ?? []).find((c) => companyKey(c) === companyKey(newName)) ?? null : null;
  const chosen = adding ? (sameAs ?? newName.trim()) : company;

  useEffect(() => {
    if (q.trim().length < 2) return setHits([]);
    const t = setTimeout(async () => {
      const res = await fetch(`/api/programme/search?${new URLSearchParams({ ...(org ? { org } : {}), q })}`);
      const data = (await res.json().catch(() => ({}))) as { tasks?: { id: string; code: string; name: string }[] };
      setHits(data.tasks ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, org]);

  const v = Number(value);
  const m = men.trim() ? Number(men) : null;
  const preview = useMemo(() => {
    if (!(v > 0)) return null;
    const hours = unit === "hours" ? v : v * 8;
    const days = hours / 8;
    const companyName = chosen || "this company";
    const mh = m && m > 0 ? `${n1(hours * m)} man hours held up` : "man hours not counted (men not recorded)";
    return `Counts as about ${plural(days, "day")} time held up and ${mh} for ${companyName}. Not chased: it has already happened.`;
  }, [v, unit, m, chosen]);
  const daysAfter = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${happenedOn}T00:00:00Z`)) / 86400000);
  const ready = owner.name.trim() && chosen && v > 0 && happenedOn && happenedOn <= today && (m === null || (Number.isInteger(m) && m > 0));

  async function save(confirmDuplicate = false) {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/blockers/held-up", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        org: org ?? undefined,
        blockerId,
        name: owner.name,
        company: chosen,
        newCompany: adding && !sameAs,
        email: owner.email,
        happenedOn,
        value: v,
        unit,
        men: m,
        taskId: task?.id ?? null,
        whatHeldUp,
        confirmDuplicate,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; record?: HeldUpRecord; duplicate?: { by: string; at: string; ref: string | null } };
    setBusy(false);
    if (res.status === 409 && data.duplicate) return setDup(data.duplicate);
    if (!res.ok || !data.record) return setError(data.error ?? "Couldn't save.");
    setDup(null);
    onSaved(data.record);
  }

  return (
    <div className="space-y-2">
      <div className="text-xs text-ink-mid">
        Company
        {companies === null ? (
          <p className="mt-1 text-xs">Loading companies…</p>
        ) : adding ? (
          <>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New company name" className={`${input} mt-1`} />
            {sameAs ? (
              <p className="mt-1 text-[11px] text-ink">Already on the list as &quot;{sameAs}&quot;. That one will be used.</p>
            ) : (
              newName.trim() && <p className="mt-1 text-[11px]">Added to the company list once, with your name, when you save.</p>
            )}
            {companies.length > 0 && (
              <button type="button" onClick={() => setAdding(false)} className="mt-1 text-xs font-semibold text-accent-deep">
                Pick from the list instead
              </button>
            )}
          </>
        ) : (
          <select
            value={company}
            onChange={(e) => {
              if (e.target.value === "__new__") {
                setAdding(true);
                setNewName("");
              } else setCompany(e.target.value);
            }}
            className={`${input} mt-1`}
          >
            <option value="">Pick a company…</option>
            {companies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="__new__">+ Add a new company</option>
          </select>
        )}
      </div>
      <label className="block text-xs text-ink-mid">
        Day it happened
        <input type="date" max={today} value={happenedOn} onChange={(e) => setHappenedOn(e.target.value)} className={`${input} mt-1`} />
      </label>
      {daysAfter > 0 && <p className="text-[11px] text-ink-mid">The record will show &quot;logged {plural(daysAfter, "day")} after&quot;.</p>}
      <div className="flex items-end gap-2">
        <label className="block flex-1 text-xs text-ink-mid">
          Held up for
          <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="e.g. 4" className={`${input} mt-1`} />
        </label>
        <div className="flex overflow-hidden rounded-xl border border-paper-line">
          {(["hours", "days"] as const).map((u) => (
            <button
              key={u}
              type="button"
              onClick={() => setUnit(u)}
              className={`min-h-[44px] px-3 text-sm font-semibold ${unit === u ? "bg-accent-deep text-paper" : "bg-paper-card text-ink"}`}
            >
              {u}
            </button>
          ))}
        </div>
      </div>
      <label className="block text-xs text-ink-mid">
        Men affected (optional)
        <input inputMode="numeric" value={men} onChange={(e) => setMen(e.target.value.replace(/[^0-9]/g, ""))} placeholder="e.g. 6" className={`${input} mt-1`} />
      </label>
      <div className="text-xs text-ink-mid">
        Which activity? (optional)
        {task ? (
          <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-card px-3 py-2 text-sm text-ink">
            <span>
              {task.code} · {task.name}
            </span>
            <button type="button" onClick={() => setTask(null)} className="text-xs font-semibold text-accent-deep">
              Change
            </button>
          </div>
        ) : (
          <>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the programme by ID or name" className={`${input} mt-1`} />
            {hits.length > 0 && (
              <ul className="mt-1 max-h-48 overflow-auto rounded-xl border border-paper-line bg-paper-card">
                {hits.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setTask(t);
                        setQ("");
                        setHits([]);
                      }}
                      className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-paper"
                    >
                      {t.code} · {t.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <input value={whatHeldUp} onChange={(e) => setWhatHeldUp(e.target.value)} placeholder="What did it hold up? (optional)" className={input} />
      {preview && <p className="rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-900">{preview}</p>}
      <p className="text-[11px] text-ink-mid">The note, voice or photo this came from stays attached. Once saved it can&apos;t be changed.</p>
      {dup ? (
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm font-semibold text-ink">
            Already recorded by {dup.by}
            {dup.ref ? ` (${dup.ref})` : ""}, {fmtAt(dup.at)}
          </p>
          <p className="text-xs text-ink-mid">
            {chosen} already has a held-up record on {fmtDay(happenedOn)} for {task ? "this activity" : "no activity"}. Save anyway?
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => save(true)} disabled={busy} className="min-h-[44px] flex-1 rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50">
              {busy ? "Saving…" : "Save anyway"}
            </button>
            <button type="button" onClick={() => setDup(null)} className="min-h-[44px] flex-1 rounded-xl border border-paper-line bg-paper-card text-sm font-semibold text-ink">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => save(false)}
          disabled={!ready || busy}
          className="min-h-[44px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save held-up record"}
        </button>
      )}
      {!chosen && <p className="text-[11px] text-ink-mid">Pick the company: time held up is counted per company.</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

/** Per-company "Time held up" and "Man hours held up", plus the records. */
export function HeldUpSummary({ org, canAct }: { org?: string | null; canAct: boolean }) {
  const [data, setData] = useState<{ records: HeldUpRecord[]; totals: HeldUpTotal[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useMemo(
    () => async () => {
      const res = await fetch(`/api/blockers/held-up${org ? `?org=${encodeURIComponent(org)}` : ""}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return setError(d.error ?? "Couldn't load.");
      setData(d);
    },
    [org],
  );
  useEffect(() => {
    load();
  }, [load]);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-xs text-ink-mid">Loading…</p>;
  if (!data.records.length) return <p className="text-sm text-ink-mid">No held-up records yet.</p>;
  return (
    <div className="space-y-3">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-ink-mid">
            <th className="py-1">Company</th>
            <th className="py-1 text-right">Records</th>
            <th className="py-1 text-right">Time held up</th>
            <th className="py-1 text-right">Man hours held up</th>
          </tr>
        </thead>
        <tbody>
          {data.totals.map((t) => (
            <tr key={t.company} className="border-t border-paper-line">
              <td className="py-1.5">{t.company}</td>
              <td className="py-1.5 text-right">{t.records}</td>
              <td className="py-1.5 text-right">
                {plural(t.days, "day")} <span className="text-ink-mid">({plural(t.hours, "hour")})</span>
              </td>
              <td className="py-1.5 text-right">
                {n1(t.manHours)}
                {t.menNotRecorded > 0 && <span className="block text-[11px] text-ink-mid">{t.menNotRecorded} without men</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.records.map((r) => (
        <HeldUpCard key={r.id} org={org} record={r} canAct={canAct} onChanged={load} />
      ))}
    </div>
  );
}
