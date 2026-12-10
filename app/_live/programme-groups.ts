// Grouping helpers shared by the web programme page and the phone.
//
// Per-company views always use the ACCOUNTABLE company set per activity (slice
// 1), never the WBS / import "sub" rule. Activities without one are grouped as
// "No company yet".

import type { ProgrammeTask } from "./programme-data";

export const NO_COMPANY = "No company yet";

export function companyOf(t: ProgrammeTask): string | null {
  return t.owner?.company ?? null;
}

export function companyCounts(tasks: ProgrammeTask[]): { company: string | null; count: number }[] {
  const m = new Map<string, number>();
  for (const t of tasks) {
    const c = companyOf(t) ?? "";
    m.set(c, (m.get(c) ?? 0) + 1);
  }
  return [...m.entries()]
    .map(([company, count]) => ({ company: company || null, count }))
    .sort((a, b) => Number(a.company === null) - Number(b.company === null) || b.count - a.count);
}

export function matchesCompany(t: ProgrammeTask, filter: string): boolean {
  if (!filter) return true;
  if (filter === NO_COMPANY) return companyOf(t) === null;
  return companyOf(t) === filter;
}

// Every WBS group at every level ("A", "A / B", "A / B / C" …) with how many
// activities sit in it or below it.
export type WbsGroup = { path: string; depth: number; count: number; noOwner: number };

export function wbsGroups(tasks: ProgrammeTask[]): WbsGroup[] {
  const m = new Map<string, WbsGroup>();
  for (const t of tasks) {
    const parts = (t.wbs ?? "").split(" / ").map((s) => s.trim()).filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join(" / ");
      const g = m.get(path) ?? { path, depth: i, count: 0, noOwner: 0 };
      g.count++;
      if (!t.owner) g.noOwner++;
      m.set(path, g);
    }
  }
  return [...m.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function inWbsGroup(t: ProgrammeTask, path: string): boolean {
  const w = t.wbs ?? "";
  return w === path || w.startsWith(`${path} / `);
}
