// Date helpers for programme parsing. All dates are plain yyyy-mm-dd strings.

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const pad = (n: number) => n.toString().padStart(2, "0");

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

// Excel serial day number (1900 system) → yyyy-mm-dd.
export function fromExcelSerial(n: number): string | null {
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
  const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  return dt.toISOString().slice(0, 10);
}

// Accepts Date objects, Excel serials, ISO, UK dd/mm/yyyy and P6 "04-Sep-26"
// (an "A" or "*" suffix, as P6 marks actual / constrained dates, is ignored).
export function toIsoDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return iso(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === "number") return fromExcelSerial(value);
  const s = String(value).trim().replace(/\s*[A*]$/, "");
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})/);
  if (m) return iso(+m[3], +m[2], +m[1]); // UK day first
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,4})[-\s,]*(\d{2,4})/);
  if (m && MONTHS[m[2].toLowerCase()]) return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(s)) return fromExcelSerial(parseFloat(s));
  return null;
}

export function addDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function weekday(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay();
}

// Working days from start to finish inclusive on a calendar.
export function workingDaysBetween(
  start: string,
  finish: string,
  workDays: number[] = [1, 2, 3, 4, 5],
  holidays: string[] = [],
): number {
  if (finish < start) return 0;
  const hol = new Set(holidays);
  let n = 0;
  for (let d = start, guard = 0; d <= finish && guard < 4000; d = addDays(d, 1), guard++) {
    if (workDays.includes(weekday(d)) && !hol.has(d)) n++;
  }
  return n;
}

// Today in the UK/Ireland, as yyyy-mm-dd.
export function todayLondon(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);
}
