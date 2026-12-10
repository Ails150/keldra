"use client";

import { useMemo, useState } from "react";
import {
  REGIONS,
  calendarFromSettings,
  publicHolidays,
  type CalendarChange,
  type HolidayRegion,
  type Shutdown,
} from "@/lib/programme/holidays";

/* eslint-disable @typescript-eslint/no-explicit-any */

// The project's site calendar: which public holidays apply, and shutdown
// periods such as the Christmas close. Forecasts, working days left and men
// needed skip these days. Shared by the phone and the web programme page.

const fmt = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const addDays = (iso: string, n: number) => {
  const x = new Date(`${iso}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export function SiteCalendar({
  settings,
  org,
  today,
  canEdit,
  onSaved,
  phone = false,
}: {
  settings: Record<string, any>;
  org: string | null;
  today: string;
  canEdit: boolean;
  onSaved: () => void;
  phone?: boolean;
}) {
  const saved = calendarFromSettings(settings);
  const history: CalendarChange[] = Array.isArray(settings?.calendarHistory) ? settings.calendarHistory : [];
  const [region, setRegion] = useState<HolidayRegion | "">(saved?.region ?? "");
  const [shutdowns, setShutdowns] = useState<Shutdown[]>(saved?.shutdowns ?? []);
  const [closeFrom, setCloseFrom] = useState("");
  const [reopen, setReopen] = useState("");
  const [label, setLabel] = useState("Christmas shutdown");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const upcoming = useMemo(() => {
    if (!region) return [];
    const y = Number(today.slice(0, 4));
    const end = addDays(today, 365);
    return [...publicHolidays(region, y), ...publicHolidays(region, y + 1)].filter((h) => h.date >= today && h.date <= end);
  }, [region, today]);

  const dirty =
    region !== (saved?.region ?? "") || JSON.stringify(shutdowns) !== JSON.stringify(saved?.shutdowns ?? []);

  const addShutdown = () => {
    setErr(null);
    if (!closeFrom || !reopen) return setErr("Add the first day closed and the day it reopens.");
    if (reopen <= closeFrom) return setErr("The reopen date must be after the first day closed.");
    setShutdowns((s) => [...s, { from: closeFrom, to: addDays(reopen, -1), label: label.trim() || "Site shutdown" }].sort((a, b) => a.from.localeCompare(b.from)));
    setCloseFrom("");
    setReopen("");
  };

  const save = async () => {
    if (!region) return setErr("Pick which public holidays apply.");
    setBusy(true);
    setErr(null);
    setMsg(null);
    const r = await fetch("/api/programme/calendar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ org, region, shutdowns }),
    });
    const d = (await r.json().catch(() => ({}))) as any;
    setBusy(false);
    if (!r.ok) return setErr(d.error ?? "Couldn't save.");
    setMsg(d.unchanged ? "No change." : "Saved. Forecasts now skip these days.");
    onSaved();
  };

  const field = phone
    ? "mt-1 min-h-[48px] w-full rounded-xl border border-paper-line bg-paper px-3 text-base text-ink"
    : "mt-1 min-h-[36px] w-full rounded-lg border border-paper-line bg-paper px-2 text-sm text-ink";

  return (
    <div className="space-y-4">
      <label className="block text-xs font-semibold text-ink-mid">
        Public holidays for this site
        <select className={field} value={region} disabled={!canEdit} onChange={(e) => setRegion(e.target.value as HolidayRegion)}>
          <option value="">Not set: forecasts skip weekends only</option>
          {REGIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </label>
      {upcoming.length > 0 && (
        <details className="text-xs text-ink-mid">
          <summary className="cursor-pointer">Public holidays in the next 12 months ({upcoming.length})</summary>
          <ul className="mt-2 space-y-0.5">
            {upcoming.map((h) => <li key={h.date}>{fmt(h.date)} · {h.name}</li>)}
          </ul>
        </details>
      )}

      <div>
        <p className="text-xs font-semibold text-ink-mid">Site shutdowns</p>
        {!shutdowns.length && <p className="mt-1 text-sm text-ink-mid">None set.</p>}
        <ul className="mt-1 space-y-1">
          {shutdowns.map((s, i) => (
            <li key={`${s.from}-${i}`} className="flex items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2 text-sm text-ink">
              <span>
                <strong>{s.label}</strong>: closed {fmt(s.from)} to {fmt(s.to)}, reopens {fmt(addDays(s.to, 1))}
              </span>
              {canEdit && (
                <button type="button" className="text-xs font-semibold text-red-700" onClick={() => setShutdowns((x) => x.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className={`mt-2 grid gap-2 ${phone ? "grid-cols-1" : "grid-cols-4"}`}>
            <label className="block text-xs text-ink-mid">
              Name
              <input className={field} value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label className="block text-xs text-ink-mid">
              First day closed
              <input type="date" className={field} value={closeFrom} onChange={(e) => setCloseFrom(e.target.value)} />
            </label>
            <label className="block text-xs text-ink-mid">
              Reopens on
              <input type="date" className={field} value={reopen} onChange={(e) => setReopen(e.target.value)} />
            </label>
            <button type="button" onClick={addShutdown} className={`${phone ? "min-h-[48px]" : "mt-5 min-h-[36px]"} rounded-xl border border-paper-line text-sm font-semibold text-accent-deep`}>
              Add shutdown
            </button>
          </div>
        )}
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}
      {msg && <p className="text-sm font-medium text-green-700">{msg}</p>}
      {canEdit && (
        <button
          type="button"
          onClick={save}
          disabled={busy || !dirty || !region}
          className={`${phone ? "min-h-[52px] w-full" : "min-h-[40px] px-4"} rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50`}
        >
          {busy ? "Saving…" : "Save site calendar"}
        </button>
      )}
      {saved?.setBy && (
        <p className="text-[11px] text-ink-mid">
          Last changed by {saved.setBy}, {saved.setAt ? new Date(saved.setAt).toLocaleString("en-GB", { timeZone: "Europe/London" }) : ""}.
        </p>
      )}
      {history.length > 0 && (
        <details className="text-[11px] text-ink-mid">
          <summary className="cursor-pointer">Change history ({history.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {history.map((h, i) => (
              <li key={i}>
                {new Date(h.at).toLocaleString("en-GB", { timeZone: "Europe/London" })} · {h.by}: {h.summary}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
