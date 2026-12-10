// Pure arithmetic for "held us up" records: no database, no server code.
// Totals are always called "Time held up" and "Man hours held up".

export const DEFAULT_HOURS_PER_DAY = 8;

export function heldAmounts(i: {
  value: number;
  unit: "hours" | "days";
  hoursPerDay: number;
  men: number | null;
  happenedOn: string;
  today: string;
}): { heldHours: number; manHours: number | null; loggedDaysAfter: number } {
  const heldHours = Math.round((i.unit === "hours" ? i.value : i.value * i.hoursPerDay) * 100) / 100;
  const manHours = i.men ? Math.round(heldHours * i.men * 100) / 100 : null;
  const loggedDaysAfter = Math.max(
    0,
    Math.round((Date.parse(`${i.today}T00:00:00Z`) - Date.parse(`${i.happenedOn}T00:00:00Z`)) / 86400000),
  );
  return { heldHours, manHours, loggedDaysAfter };
}

export type HeldUpTotal = {
  company: string;
  records: number;
  hours: number;
  days: number;
  manHours: number;
  menNotRecorded: number;
};

export function heldUpTotals(
  records: { ownerCompany: string; heldHours: number; hoursPerDay: number; manHours: number | null }[],
): HeldUpTotal[] {
  const m = new Map<string, HeldUpTotal>();
  for (const r of records) {
    const key = r.ownerCompany.trim().toLowerCase();
    const t = m.get(key) ?? { company: r.ownerCompany.trim(), records: 0, hours: 0, days: 0, manHours: 0, menNotRecorded: 0 };
    t.records++;
    t.hours += r.heldHours;
    t.days += r.heldHours / r.hoursPerDay;
    if (r.manHours === null) t.menNotRecorded++;
    else t.manHours += r.manHours;
    m.set(key, t);
  }
  return [...m.values()]
    .map((t) => ({ ...t, hours: Math.round(t.hours * 10) / 10, days: Math.round(t.days * 100) / 100, manHours: Math.round(t.manHours * 10) / 10 }))
    .sort((a, b) => b.hours - a.hours);
}
