// Public holidays and site shutdowns, so forecasts skip days nobody works.
//
// Holidays are worked out from the official rules for each year (no table to
// keep up to date). When a holiday falls on a weekend, the next weekday that
// isn't already a holiday is taken off instead, as is the custom in both
// Ireland and the UK. One-off extra days (e.g. a royal event) aren't included:
// add them as a shutdown if a site closes.
//
// Pure and dependency-free: the server and the phone use the same rules.

/* eslint-disable @typescript-eslint/no-explicit-any */

export type HolidayRegion = "IE" | "GB-EAW" | "GB-SCT" | "GB-NIR" | "none";

export const REGIONS: { value: HolidayRegion; label: string }[] = [
  { value: "IE", label: "Republic of Ireland" },
  { value: "GB-NIR", label: "Northern Ireland" },
  { value: "GB-EAW", label: "England and Wales" },
  { value: "GB-SCT", label: "Scotland" },
  { value: "none", label: "No public holidays (weekends only)" },
];

export type Shutdown = { from: string; to: string; label: string };

/** A project's site calendar, kept in projects.programme_settings.calendar. */
export type SiteCalendar = {
  region: HolidayRegion;
  shutdowns: Shutdown[];
  setBy: string | null;
  setAt: string | null;
};

export type CalendarChange = { at: string; by: string; summary: string };

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun … 6 Sat

/** Easter Sunday (Gregorian), as [month, day]. */
function easter(y: number): [number, number] {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}
function shift(y: number, m: number, d: number, days: number): string {
  const x = new Date(Date.UTC(y, m - 1, d + days));
  return x.toISOString().slice(0, 10);
}
function firstMonday(y: number, m: number): string {
  for (let d = 1; d <= 7; d++) if (dow(y, m, d) === 1) return ymd(y, m, d);
  return ymd(y, m, 1);
}
function lastMonday(y: number, m: number): string {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = last; d > last - 7; d--) if (dow(y, m, d) === 1) return ymd(y, m, d);
  return ymd(y, m, last);
}

/** Fixed-date holidays that move to the next free weekday when they fall on a weekend. */
function withSubstitutes(fixed: string[], others: string[]): string[] {
  const taken = new Set(others);
  const out: string[] = [];
  for (const iso of [...fixed].sort()) {
    const x = new Date(`${iso}T00:00:00Z`);
    while (x.getUTCDay() === 0 || x.getUTCDay() === 6 || taken.has(x.toISOString().slice(0, 10))) {
      x.setUTCDate(x.getUTCDate() + 1);
    }
    const day = x.toISOString().slice(0, 10);
    taken.add(day);
    out.push(day);
  }
  return out;
}

/** The public holidays (days off) for one year in a region, as YYYY-MM-DD. */
export function publicHolidays(region: HolidayRegion, y: number): { date: string; name: string }[] {
  if (region === "none") return [];
  const [em, ed] = easter(y);
  const goodFriday = shift(y, em, ed, -2);
  const easterMonday = shift(y, em, ed, 1);
  const named: { date: string; name: string }[] = [];
  const add = (date: string, name: string) => named.push({ date, name });

  if (region === "IE") {
    // St Brigid's Day: first Monday in February, or 1 February when that is a Friday.
    const brigid = dow(y, 2, 1) === 5 ? ymd(y, 2, 1) : firstMonday(y, 2);
    const moving = [brigid, easterMonday, firstMonday(y, 5), firstMonday(y, 6), firstMonday(y, 8), lastMonday(y, 10)];
    const [ny, patrick, xmas, stephen] = withSubstitutes([ymd(y, 1, 1), ymd(y, 3, 17), ymd(y, 12, 25), ymd(y, 12, 26)], moving);
    add(ny, "New Year's Day");
    add(brigid, "St Brigid's Day");
    add(patrick, "St Patrick's Day");
    add(easterMonday, "Easter Monday");
    add(firstMonday(y, 5), "May bank holiday");
    add(firstMonday(y, 6), "June bank holiday");
    add(firstMonday(y, 8), "August bank holiday");
    add(lastMonday(y, 10), "October bank holiday");
    add(xmas, "Christmas Day");
    add(stephen, "St Stephen's Day");
    return named.sort((a, b) => a.date.localeCompare(b.date));
  }

  if (region === "GB-SCT") {
    const moving = [goodFriday, firstMonday(y, 5), lastMonday(y, 5), firstMonday(y, 8)];
    const [ny, ny2, andrew, xmas, boxing] = withSubstitutes(
      [ymd(y, 1, 1), ymd(y, 1, 2), ymd(y, 11, 30), ymd(y, 12, 25), ymd(y, 12, 26)],
      moving,
    );
    add(ny, "New Year's Day");
    add(ny2, "2nd January");
    add(goodFriday, "Good Friday");
    add(firstMonday(y, 5), "Early May bank holiday");
    add(lastMonday(y, 5), "Spring bank holiday");
    add(firstMonday(y, 8), "Summer bank holiday");
    add(andrew, "St Andrew's Day");
    add(xmas, "Christmas Day");
    add(boxing, "Boxing Day");
    return named.sort((a, b) => a.date.localeCompare(b.date));
  }

  // England and Wales; Northern Ireland adds St Patrick's Day and 12 July.
  const moving = [goodFriday, easterMonday, firstMonday(y, 5), lastMonday(y, 5), lastMonday(y, 8)];
  const fixed = [ymd(y, 1, 1), ymd(y, 12, 25), ymd(y, 12, 26)];
  if (region === "GB-NIR") fixed.push(ymd(y, 3, 17), ymd(y, 7, 12));
  const subs = withSubstitutes(fixed, moving);
  const byFixed = new Map(fixed.slice().sort().map((f, i) => [f, subs[i]]));
  add(byFixed.get(ymd(y, 1, 1))!, "New Year's Day");
  if (region === "GB-NIR") add(byFixed.get(ymd(y, 3, 17))!, "St Patrick's Day");
  add(goodFriday, "Good Friday");
  add(easterMonday, "Easter Monday");
  add(firstMonday(y, 5), "Early May bank holiday");
  add(lastMonday(y, 5), "Spring bank holiday");
  if (region === "GB-NIR") add(byFixed.get(ymd(y, 7, 12))!, "Battle of the Boyne");
  add(lastMonday(y, 8), "Summer bank holiday");
  add(byFixed.get(ymd(y, 12, 25))!, "Christmas Day");
  add(byFixed.get(ymd(y, 12, 26))!, "Boxing Day");
  return named.sort((a, b) => a.date.localeCompare(b.date));
}

/** Every non-working weekday (public holidays + shutdown days) for the years given. */
export function nonWorkingDays(cal: SiteCalendar | null, fromYear: number, toYear: number): Set<string> {
  const out = new Set<string>();
  if (!cal) return out;
  for (let y = fromYear; y <= toYear; y++) for (const h of publicHolidays(cal.region, y)) out.add(h.date);
  for (const s of cal.shutdowns ?? []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.from) || !/^\d{4}-\d{2}-\d{2}$/.test(s.to) || s.to < s.from) continue;
    for (const x = new Date(`${s.from}T00:00:00Z`); x.toISOString().slice(0, 10) <= s.to; x.setUTCDate(x.getUTCDate() + 1)) {
      out.add(x.toISOString().slice(0, 10));
    }
  }
  return out;
}

/** Read a calendar out of programme_settings, tolerating missing or odd values. */
export function calendarFromSettings(settings: Record<string, unknown> | null | undefined): SiteCalendar | null {
  const c = (settings as any)?.calendar;
  if (!c || typeof c !== "object") return null;
  const region = REGIONS.some((r) => r.value === c.region) ? (c.region as HolidayRegion) : "none";
  const shutdowns: Shutdown[] = Array.isArray(c.shutdowns)
    ? c.shutdowns
        .filter((s: any) => s && /^\d{4}-\d{2}-\d{2}$/.test(s.from) && /^\d{4}-\d{2}-\d{2}$/.test(s.to) && s.to >= s.from)
        .map((s: any) => ({ from: s.from, to: s.to, label: String(s.label ?? "Site shutdown").slice(0, 60) }))
    : [];
  return { region, shutdowns, setBy: c.setBy ?? null, setAt: c.setAt ?? null };
}
