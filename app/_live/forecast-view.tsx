"use client";

import type { Forecast } from "@/lib/programme/forecast";

// How an activity is doing against its planned finish, in plain words.
// Shared by the phone daily list (one line) and the activity screen (full card).

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "—";
const n = (x: number) => (Math.abs(x) >= 100 ? Math.round(x).toLocaleString("en-GB") : String(Math.round(x * 10) / 10));
const days = (x: number) => `${Math.abs(x)} working day${Math.abs(x) === 1 ? "" : "s"}`;

/** One line for the daily list, e.g. "3 days behind · +2 men needed". */
export function forecastLine(f: Forecast): { text: string; tone: "good" | "bad" | "neutral" } {
  if (f.status === "complete") return { text: "Complete", tone: "good" };
  if (f.status === "no-data") return { text: "No entries yet", tone: "neutral" };
  if (f.status === "no-rate") return { text: "Needs men, hours and progress to forecast", tone: "neutral" };
  const early = f.early ? " · early estimate" : "";
  if (f.daysAhead === null) return { text: `Forecast finish ${fmtDate(f.forecastFinish)}${early}`, tone: "neutral" };
  if (f.daysAhead >= 0) {
    return { text: `${f.daysAhead === 0 ? "On track" : `${days(f.daysAhead)} ahead`}${early}`, tone: "good" };
  }
  const men = f.status === "finish-passed" ? " · planned finish passed" : f.extraMen ? ` · +${f.extraMen} men needed` : "";
  return { text: `${days(f.daysAhead)} behind${men}${early}`, tone: "bad" };
}

export function ForecastCard({ f, plannedFinish }: { f: Forecast; plannedFinish: string | null }) {
  const line = forecastLine(f);
  const toneCls = line.tone === "bad" ? "text-red-700" : line.tone === "good" ? "text-green-700" : "text-ink";
  const unit = f.mode === "qty" ? ` ${f.unit}` : "%";
  const rows: [string, string][] = [
    ["Planned", f.mode === "qty" ? `${n(f.planned)}${unit}` : "100%"],
    ["Done so far", `${n(f.doneSoFar)}${unit}`],
    ["Still to do", `${n(f.remaining)}${unit}`],
  ];
  if (f.qtyAhead !== null && f.status !== "complete") {
    rows.push([
      "Against plan today",
      f.qtyAhead >= 0 ? `${n(f.qtyAhead)}${unit} ahead` : `${n(-f.qtyAhead)}${unit} behind`,
    ]);
  }
  if (f.ratePerManHour !== null) rows.push(["Rate so far", `${n(f.ratePerManHour)}${unit} per man-hour`]);
  if (f.crew !== null && f.hoursEach !== null) rows.push(["Usual crew", `${n(f.crew)} men × ${n(f.hoursEach)} h`]);
  rows.push(["Planned finish", fmtDate(plannedFinish)]);
  if (f.forecastFinish) rows.push([f.status === "complete" ? "Finished" : "Forecast finish at this rate", fmtDate(f.forecastFinish)]);
  if (f.menNeeded !== null && f.status === "ok" && f.daysAhead !== null && f.daysAhead < 0) {
    rows.push(["Men needed to hit the planned finish", `${f.menNeeded} (${f.extraMen ? `+${f.extraMen} on the usual crew` : "the usual crew"})`]);
  }

  return (
    <section className="rounded-2xl border border-paper-line bg-paper-card p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Forecast</h2>
      <p className={`mt-1 text-lg font-semibold ${toneCls}`}>{line.text}</p>
      {f.early && f.status !== "complete" && f.status !== "no-data" && (
        <p className="mt-1 text-xs text-amber-700">
          Early estimate: {f.entries} entr{f.entries === 1 ? "y" : "ies"} so far. It firms up after 3.
        </p>
      )}
      {f.status === "finish-passed" ? (
        <p className="mt-1 text-xs font-medium text-red-700">The planned finish has passed: no crew size can hit it now.</p>
      ) : (
        f.note && !f.early && <p className="mt-1 text-xs text-ink-mid">{f.note}</p>
      )}
      <dl className="mt-3 space-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-ink-mid">{k}</dt>
            <dd className="text-right font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[11px] text-ink-mid">
        Working days are Monday to Friday, less the site's public holidays and shutdowns (Site calendar). The rate uses every entry; the usual crew is the average of the last 5.
        {f.mode === "pct" ? " This activity has no planned quantity, so % complete is used." : ""}
      </p>
    </section>
  );
}
