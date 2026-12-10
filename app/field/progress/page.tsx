"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { TagChip } from "../../_live/activity-tag";
import { orgQuery } from "../../_live/live-ui";
import { progressPct, useProgramme, type ProgrammeTask } from "../../_live/programme-data";
import { forecastLine } from "../../_live/forecast-view";
import { useOrgParam } from "../live-home";
import { NO_COMPANY, companyCounts, matchesCompany } from "../../_live/programme-groups";

// Phone daily progress: today's tasks first (in progress, or due to be), then
// the next 7 days, then search. Tap a task → quantity done today (or % complete
// where the activity has no planned quantity), men, hours → Save. Each save is a
// new, unchangeable entry with the time and the person's name. Each row shows
// ahead / behind and extra men needed (slice 2).

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const currentPct = (t: ProgrammeTask) => progressPct(t);
const isDone = (t: ProgrammeTask) => !!t.actualFinish || currentPct(t) >= 100;

export default function ProgressPage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <Progress org={org} />;
}

function Progress({ org }: { org: string | null }) {
  const { data, error, reload } = useProgramme(org);
  const [company, setCompany] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const q = orgQuery(org);

  const groups = useMemo(() => {
    if (!data) return null;
    const today = data.today;
    const week = addDays(today, 7);
    const tasks = data.tasks.filter((t) => !t.isMilestone && matchesCompany(t, company));
    const todayList: ProgrammeTask[] = [];
    const next: ProgrammeTask[] = [];
    for (const t of tasks) {
      if (isDone(t)) continue;
      const started = currentPct(t) > 0 || !!t.actualStart;
      if (started || (t.plannedStart && t.plannedStart <= today)) todayList.push(t);
      else if (t.plannedStart && t.plannedStart <= week) next.push(t);
    }
    const order = (a: ProgrammeTask, b: ProgrammeTask) =>
      Number(a.last?.date === today) - Number(b.last?.date === today) ||
      Number(b.isCritical) - Number(a.isCritical) ||
      (a.plannedFinish ?? "9999").localeCompare(b.plannedFinish ?? "9999");
    todayList.sort(order);
    next.sort((a, b) => (a.plannedStart ?? "").localeCompare(b.plannedStart ?? ""));
    const s = search.trim().toLowerCase();
    const found = s
      ? tasks.filter((t) => t.code.toLowerCase().includes(s) || t.name.toLowerCase().includes(s)).slice(0, 40)
      : [];
    const live = tasks.filter((t) => t.forecast.daysAhead !== null && t.forecast.status !== "complete");
    return {
      todayList, next, found,
      doneToday: tasks.filter((t) => t.last?.date === today).length,
      behind: live.filter((t) => (t.forecast.daysAhead ?? 0) < 0).length,
      onTrack: live.filter((t) => (t.forecast.daysAhead ?? 0) >= 0).length,
    };
  }, [data, company, search]);
  const companies = useMemo(() => (data ? companyCounts(data.tasks.filter((t) => !t.isMilestone)) : []), [data]);

  return (
    <div className="space-y-4">
      <header>
        <Link href={`/field${q}`} className="text-xs font-medium text-accent">← Home</Link>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Daily progress</h1>
        {data?.project && (
          <p className="text-xs text-ink-mid">
            {data.project.name} · {groups?.doneToday ?? 0} entered today
            {groups && groups.behind + groups.onTrack > 0 && (
              <>
                {" · "}
                <span className={groups.behind ? "font-semibold text-red-700" : "text-green-700"}>{groups.behind} behind</span>, {groups.onTrack} on track or ahead
                {company ? ` (${company})` : ""}
              </>
            )}
          </p>
        )}
      </header>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-mid">Loading…</p>}
      {data && !data.tasks.length && (
        <p className="rounded-2xl border border-paper-line bg-paper-card p-4 text-sm text-ink-mid">
          No programme loaded yet. An org admin loads it on the web under Settings → Programme.
        </p>
      )}
      {data && data.tasks.length > 0 && groups && (
        <>
          {companies.length > 1 && (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {[{ key: "", label: "All" }, ...companies.map((c) => ({ key: c.company ?? NO_COMPANY, label: `${c.company ?? NO_COMPANY} (${c.count})` }))].map((c) => (
                <button
                  key={c.key || "__all"}
                  onClick={() => setCompany(c.key)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${
                    company === c.key ? "bg-accent-deep text-paper" : "border border-paper-line text-ink"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          {data.canSetOwner && (
            <Link href={`/field/owners${q}`} className="block text-sm font-medium text-accent">
              Set owners in bulk →
            </Link>
          )}
          <Link href={`/field/calendar${q}`} className="block text-sm font-medium text-accent">
            Site calendar: holidays and shutdowns →
          </Link>
          <input
            className="w-full min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent"
            placeholder="Find any task by ID or name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.trim() ? (
            <TaskGroup title="Found" tasks={groups.found} today={data.today} org={org} open={open} setOpen={setOpen} onSaved={reload} canEnter={data.canEnter} />
          ) : (
            <>
              <TaskGroup title="Today" tasks={groups.todayList} today={data.today} org={org} open={open} setOpen={setOpen} onSaved={reload} canEnter={data.canEnter} empty="Nothing in progress or due today." />
              <TaskGroup title="Starting in the next 7 days" tasks={groups.next} today={data.today} org={org} open={open} setOpen={setOpen} onSaved={reload} canEnter={data.canEnter} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function TaskGroup(props: {
  title: string;
  tasks: ProgrammeTask[];
  today: string;
  org: string | null;
  open: string | null;
  setOpen: (id: string | null) => void;
  onSaved: () => void;
  canEnter: boolean;
  empty?: string;
}) {
  if (!props.tasks.length && !props.empty) return null;
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-mid">
        {props.title} ({props.tasks.length})
      </h2>
      {!props.tasks.length && <p className="text-sm text-ink-mid">{props.empty}</p>}
      <ul className="space-y-2">
        {props.tasks.slice(0, 60).map((t) => (
          <TaskRow key={t.id} t={t} {...props} />
        ))}
      </ul>
      {props.tasks.length > 60 && <p className="mt-2 text-xs text-ink-mid">Showing 60. Pick a company or search to narrow down.</p>}
    </section>
  );
}

function TaskRow({
  t, today, org, open, setOpen, onSaved, canEnter,
}: {
  t: ProgrammeTask; today: string; org: string | null; open: string | null; setOpen: (id: string | null) => void; onSaved: () => void; canEnter: boolean;
}) {
  const isOpen = open === t.id;
  const enteredToday = t.last?.date === today;
  const late = !!t.plannedFinish && t.plannedFinish < today;
  return (
    <li className={`rounded-2xl border bg-paper-card ${isOpen ? "border-accent" : "border-paper-line"}`}>
      <button className="flex w-full items-start justify-between gap-3 p-4 text-left" onClick={() => setOpen(isOpen ? null : t.id)}>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">
            {t.isCritical && <span className="mr-1 text-red-600" title="Critical">●</span>}
            {t.name}
          </p>
          <p className="mt-0.5 text-xs text-ink-mid">
            {t.code} · finish {t.plannedFinish ?? "—"}
            {late && <span className="text-red-600"> (past)</span>}
          </p>
          {(() => {
            const fl = forecastLine(t.forecast);
            if (t.forecast.status === "no-data" && !t.plan) return null;
            return (
              <p className={`mt-0.5 text-xs font-medium ${fl.tone === "bad" ? "text-red-700" : fl.tone === "good" ? "text-green-700" : "text-ink-mid"}`}>
                {fl.text}
              </p>
            );
          })()}
          <p className={`mt-0.5 text-xs ${t.owner ? "text-ink" : "font-semibold text-red-600"}`}>
            {t.owner ? `${t.owner.name} · ${t.owner.company}` : "No owner"}
            {t.noteCount > 0 && <span className="font-normal text-ink-mid"> · {t.noteCount} note{t.noteCount === 1 ? "" : "s"}</span>}
          </p>
          {((t.holdUps?.open ?? 0) > 0 || t.tag) && (
            <p className="mt-0.5 flex items-center gap-1 text-xs">
              {(t.holdUps?.open ?? 0) > 0 && (
                <span className={`font-semibold ${(t.holdUps?.overdue ?? 0) > 0 ? "text-red-700" : "text-amber-800"}`}>
                  {t.holdUps!.open} open hold-up{t.holdUps!.open === 1 ? "" : "s"}
                  {(t.holdUps?.overdue ?? 0) > 0 ? ` (${t.holdUps!.overdue} past date)` : ""}
                </span>
              )}
              {(t.holdUps?.open ?? 0) > 0 && t.tag && <span className="text-ink-mid">·</span>}
              {t.tag && <TagChip tag={t.tag.tag} />}
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-lg font-semibold text-ink">{currentPct(t)}%</p>
          {t.plan && (
            <p className="text-[11px] text-ink-mid">
              {Math.round(t.forecast.doneSoFar * 10) / 10}/{t.plan.qty} {t.plan.unit}
            </p>
          )}
          <p className={`text-[11px] ${enteredToday ? "text-accent-deep" : "text-ink-mid"}`}>{enteredToday ? "✓ today" : t.last ? t.last.date : "no entry"}</p>
        </div>
      </button>
      {isOpen && (
        <Link
          href={`/field/activity${orgQuery(org)}${org ? "&" : "?"}id=${encodeURIComponent(t.id)}`}
          className="mx-4 mb-1 flex min-h-[44px] items-center justify-center rounded-xl border border-paper-line text-sm font-semibold text-accent-deep"
        >
          {t.owner ? "Forecast, owner, notes" : "Set the owner · forecast · notes"} →
        </Link>
      )}
      {isOpen && canEnter && <EntryForm t={t} org={org} onSaved={() => { setOpen(null); onSaved(); }} />}
      {isOpen && !canEnter && <p className="px-4 pb-4 text-sm text-ink-mid">Your role is read-only.</p>}
    </li>
  );
}

function Stepper({ label, value, set, step }: { label: string; value: number; set: (n: number) => void; step: number }) {
  return (
    <div>
      <p className="text-xs font-semibold text-ink-mid">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <button className="h-11 w-11 rounded-xl border border-paper-line text-xl text-ink" onClick={() => set(Math.max(0, Math.round((value - step) * 10) / 10))}>−</button>
        <input
          inputMode="decimal"
          className="h-11 w-16 rounded-xl border border-paper-line bg-paper text-center text-lg font-semibold text-ink"
          value={value}
          onChange={(e) => {
            const n = parseFloat(e.target.value);
            set(Number.isFinite(n) ? n : 0);
          }}
        />
        <button className="h-11 w-11 rounded-xl border border-paper-line text-xl text-ink" onClick={() => set(Math.round((value + step) * 10) / 10)}>+</button>
      </div>
    </div>
  );
}

function EntryForm({ t, org, onSaved }: { t: ProgrammeTask; org: string | null; onSaved: () => void }) {
  const start = currentPct(t);
  const qtyMode = !!t.plan;
  const [pct, setPct] = useState(start);
  const [qty, setQty] = useState<string>("");
  const [people, setPeople] = useState(t.last?.people ?? t.plannedPeople ?? 0);
  const [hours, setHours] = useState(t.last?.hoursEach ?? t.hoursPerDay ?? 8);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const qtyNum = qty.trim() === "" ? NaN : Number(qty);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/programme/progress", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          qtyMode
            ? { org, taskId: t.id, qty: qtyNum, people, hoursEach: hours }
            : { org, taskId: t.id, pct, people, hoursEach: hours },
        ),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Couldn't save.");
      onSaved();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 border-t border-paper-line p-4">
      {t.last && (
        <p className="text-xs text-ink-mid">
          Last: {t.last.qty !== null ? `${t.last.qty} ${t.plan?.unit ?? ""}` : `${t.last.pct}%`} · {t.last.people} men × {t.last.hoursEach}h on {t.last.date} by {t.last.by ?? "unknown"}
        </p>
      )}
      {qtyMode && t.plan ? (
        <div>
          <label className="block text-xs font-semibold text-ink-mid" htmlFor={`qty-${t.id}`}>
            Quantity done today ({t.plan.unit})
          </label>
          <input
            id={`qty-${t.id}`}
            inputMode="decimal"
            className="mt-1 h-14 w-full rounded-xl border border-paper-line bg-paper px-3 text-2xl font-semibold text-ink"
            placeholder="0"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ""))}
          />
          <p className="mt-1 text-xs text-ink-mid">
            {Math.round(t.forecast.doneSoFar * 10) / 10} of {t.plan.qty} {t.plan.unit} done so far
            {Number.isFinite(qtyNum) && qtyNum > 0 ? ` → ${Math.round((t.forecast.doneSoFar + qtyNum) * 10) / 10} with today's` : ""}.
          </p>
        </div>
      ) : (
        <div>
          <div className="flex items-baseline justify-between">
            <p className="text-xs font-semibold text-ink-mid">% complete</p>
            <p className="text-2xl font-semibold text-ink">{pct}%</p>
          </div>
          <input type="range" min={0} max={100} step={1} value={pct} onChange={(e) => setPct(+e.target.value)} className="mt-2 w-full accent-[var(--color-accent-deep)]" />
          <div className="mt-2 grid grid-cols-4 gap-2">
            {[5, 10, 25].map((n) => (
              <button key={n} className="min-h-[40px] rounded-xl border border-paper-line text-sm font-semibold text-ink" onClick={() => setPct(Math.min(100, pct + n))}>
                +{n}
              </button>
            ))}
            <button className="min-h-[40px] rounded-xl border border-paper-line text-sm font-semibold text-ink" onClick={() => setPct(100)}>Done</button>
          </div>
          {pct < start && <p className="mt-1 text-xs text-amber-700">Lower than the last entry ({start}%).</p>}
          <p className="mt-1 text-xs text-ink-mid">No planned quantity on this activity, so it uses % complete. Set one on the activity screen to enter quantities.</p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Stepper label="Men on it" value={people} set={setPeople} step={1} />
        <Stepper label="Hours each" value={hours} set={(n) => setHours(Math.min(24, n))} step={0.5} />
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <button
        className="flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-accent-deep text-base font-semibold text-paper disabled:opacity-50"
        onClick={save}
        disabled={busy || (qtyMode && !(Number.isFinite(qtyNum) && qtyNum >= 0))}
      >
        {busy ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
