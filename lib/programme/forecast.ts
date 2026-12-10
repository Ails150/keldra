// Slice 2: forecast per programme activity from what has actually been done.
//
// Quantity mode (the activity has a planned quantity): each daily entry gives
// the quantity done that day, the men on it and the hours each.
//   rate            = total quantity done ÷ total man-hours        (per man-hour)
//   daily output    = rate × usual crew × usual hours               (crew/hours = average of the last 5 entries)
//   forecast finish = next working day + remaining ÷ daily output   (working days: Mon–Fri, minus the
//                     project's public holidays and site shutdowns)
//   ahead / behind  = working days between forecast and planned finish,
//                     and quantity done against what a straight line from
//                     planned start to planned finish says should be done by today
//   men needed      = remaining man-hours ÷ (working days left × usual hours), minus the usual crew
// % mode (no planned quantity): the same, with 100% as the "quantity" and the
// latest % entered as the amount done.
// Fewer than 3 entries → marked "Early estimate".
//
// Pure and dependency-free, so the server and the phone show the same numbers.

export type ForecastEntry = {
  date: string; // YYYY-MM-DD
  qty: number | null;
  pct: number | null;
  people: number;
  hoursEach: number;
  at: string; // created_at, for ordering same-day corrections
};

export type ForecastInput = {
  plannedQty: number | null;
  unit: string | null;
  plannedStart: string | null;
  plannedFinish: string | null;
  done: boolean; // the programme already shows an actual finish
  /** % mode: the % the programme showed before Keldra entries began (so the rate counts only progress made since). */
  startPct?: number | null;
  entries: ForecastEntry[];
  today: string;
  /** Public holidays and site shutdown days to skip (see holidays.ts). */
  nonWorking?: Set<string>;
};

export type Forecast = {
  mode: "qty" | "pct";
  unit: string; // "m", "nr" … or "%"
  planned: number;
  doneSoFar: number;
  remaining: number;
  entries: number;
  early: boolean; // fewer than 3 entries
  ratePerManHour: number | null;
  crew: number | null;
  hoursEach: number | null;
  forecastFinish: string | null;
  /** Working days: positive = ahead of the planned finish, negative = behind. */
  daysAhead: number | null;
  /** Quantity (or %) ahead (+) or behind (−) a straight line from planned start to finish. */
  qtyAhead: number | null;
  menNeeded: number | null;
  extraMen: number | null;
  status: "complete" | "no-data" | "no-rate" | "finish-passed" | "ok";
  note: string | null;
};

const MIN_ENTRIES = 3;

function d(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}
function iso(x: Date): string {
  return x.toISOString().slice(0, 10);
}
/** Monday to Friday, and not a public holiday or site shutdown day. */
function isWorkday(x: Date, off?: Set<string>): boolean {
  const w = x.getUTCDay();
  return w !== 0 && w !== 6 && !(off && off.has(iso(x)));
}
/** Working days from `from` to `to`, both included. 0 if `to` is before `from`. */
export function workingDaysInclusive(from: string, to: string, off?: Set<string>): number {
  if (to < from) return 0;
  let n = 0;
  for (const x = d(from); iso(x) <= to; x.setUTCDate(x.getUTCDate() + 1)) if (isWorkday(x, off)) n++;
  return n;
}
/** The date `n` working days after `from` (n ≥ 1 moves at least one working day). */
export function addWorkingDays(from: string, n: number, off?: Set<string>): string {
  const x = d(from);
  let left = Math.max(0, Math.ceil(n));
  let guard = 0;
  while (left > 0 && guard++ < 20000) {
    x.setUTCDate(x.getUTCDate() + 1);
    if (isWorkday(x, off)) left--;
  }
  return iso(x);
}
/** Signed working-day gap between two finish dates: positive when `a` is before `b`. */
function workingGap(a: string, b: string, off?: Set<string>): number {
  if (a === b) return 0;
  return a < b ? workingDaysInclusive(addDay(a), b, off) : -workingDaysInclusive(addDay(b), a, off);
}
function addDay(s: string): string {
  const x = d(s);
  x.setUTCDate(x.getUTCDate() + 1);
  return iso(x);
}
const round1 = (n: number) => Math.round(n * 10) / 10;

export function forecastActivity(input: ForecastInput): Forecast {
  const qtyMode = !!(input.plannedQty && input.plannedQty > 0);
  const off = input.nonWorking;
  const entries = [...input.entries]
    .filter((e) => (qtyMode ? e.qty !== null : e.pct !== null))
    .sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
  const planned = qtyMode ? Number(input.plannedQty) : 100;
  const unit = qtyMode ? (input.unit || "units") : "%";

  // Done so far: quantities add up day by day; % is the latest figure entered.
  const doneSoFar = qtyMode
    ? entries.reduce((s, e) => s + (e.qty ?? 0), 0)
    : entries.length
      ? Number(entries[entries.length - 1].pct)
      : 0;
  const remaining = Math.max(0, planned - doneSoFar);
  const manHours = entries.reduce((s, e) => s + e.people * e.hoursEach, 0);
  // % mode: only progress made since entries began counts towards the rate.
  const startPct = qtyMode ? 0 : Math.min(Math.max(0, Number(input.startPct ?? 0)), entries.length ? Number(entries[0].pct) : 0);
  const madeSince = doneSoFar - startPct;
  const rate = manHours > 0 && madeSince > 0 ? madeSince / manHours : null;
  const recent = entries.filter((e) => e.people > 0).slice(-5);
  const crew = recent.length ? recent.reduce((s, e) => s + e.people, 0) / recent.length : null;
  const hoursEach = recent.length ? recent.reduce((s, e) => s + e.hoursEach, 0) / recent.length : null;

  const base: Forecast = {
    mode: qtyMode ? "qty" : "pct",
    unit,
    planned,
    doneSoFar: round1(doneSoFar),
    remaining: round1(remaining),
    entries: entries.length,
    early: entries.length < MIN_ENTRIES,
    ratePerManHour: rate === null ? null : Math.round(rate * 1000) / 1000,
    crew: crew === null ? null : round1(crew),
    hoursEach: hoursEach === null ? null : round1(hoursEach),
    forecastFinish: null,
    daysAhead: null,
    qtyAhead: null,
    menNeeded: null,
    extraMen: null,
    status: "ok",
    note: null,
  };

  // Where the work should be by today on a straight line from planned start to finish.
  if (input.plannedStart && input.plannedFinish) {
    const total = workingDaysInclusive(input.plannedStart, input.plannedFinish, off);
    const elapsed = workingDaysInclusive(input.plannedStart, input.today, off);
    if (total > 0) {
      const expected = planned * Math.min(1, elapsed / total);
      base.qtyAhead = round1(doneSoFar - expected);
    }
  }

  if (remaining <= 0 || (input.done && !entries.length)) {
    const finished = entries.length ? entries[entries.length - 1].date : null;
    return {
      ...base,
      status: "complete",
      forecastFinish: finished,
      daysAhead: finished && input.plannedFinish ? workingGap(finished, input.plannedFinish, off) : null,
      note: "Complete.",
    };
  }
  if (!entries.length) return { ...base, status: "no-data", note: "No entries yet." };
  if (rate === null || !crew || !hoursEach) {
    return { ...base, status: "no-rate", note: "Needs an entry with progress, men and hours to work out a rate." };
  }

  const dailyOutput = rate * crew * hoursEach;
  const daysNeeded = Math.ceil(remaining / dailyOutput);
  const forecastFinish = addWorkingDays(input.today, daysNeeded, off);
  const out: Forecast = { ...base, forecastFinish };
  if (input.plannedFinish) {
    out.daysAhead = workingGap(forecastFinish, input.plannedFinish, off);
    // Working days left to the planned finish, starting tomorrow.
    const daysLeft = workingDaysInclusive(addDay(input.today), input.plannedFinish, off);
    if (daysLeft <= 0) {
      out.status = "finish-passed";
      out.note = "The planned finish has passed: no crew size can hit it now.";
    } else {
      const manHoursLeft = remaining / rate;
      const menNeeded = Math.ceil(manHoursLeft / (daysLeft * hoursEach));
      out.menNeeded = menNeeded;
      out.extraMen = Math.max(0, menNeeded - Math.round(crew));
    }
  }
  if (out.early) {
    const early = `Early estimate: ${entries.length} entr${entries.length === 1 ? "y" : "ies"} so far, firmer after 3.`;
    out.note = out.note ? `${out.note} ${early}` : early;
  }
  return out;
}
