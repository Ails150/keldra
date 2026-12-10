// When an overdue hold-up is chased and escalated. Pure: no database.
//
// A blocker with a needed-by date that has passed, still open:
//   level 1  the day after its needed-by date: chase the owner
//   level 2  `escalateAfterDays` later: escalate to the activity's accountable person
//            (no accountable person, or no activity → straight to level 3)
//   level 3  `adminAfterDays` after level 2: escalate to the org admin(s)
// Each level fires once per needed-by date: a new needed-by date starts again.

export type ChaseConfig = {
  /** Record chase and escalation steps for this workspace. */
  enabled: boolean;
  /** Also email each step. */
  emails: boolean;
  escalateAfterDays: number;
  adminAfterDays: number;
};

export const CHASE_DEFAULTS: ChaseConfig = { enabled: false, emails: false, escalateAfterDays: 2, adminAfterDays: 2 };

export function chaseConfig(raw: unknown): ChaseConfig {
  const r = (raw ?? {}) as Record<string, unknown>;
  const days = (v: unknown, d: number) => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 30 ? v : d);
  return {
    enabled: r.enabled === true,
    emails: r.emails === true,
    escalateAfterDays: days(r.escalate_after_days, CHASE_DEFAULTS.escalateAfterDays),
    adminAfterDays: days(r.admin_after_days, CHASE_DEFAULTS.adminAfterDays),
  };
}

const dayNo = (iso: string) => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86400000);

export type ChaseStep = { level: 1 | 2 | 3; to: "owner" | "accountable" | "admin" };

/**
 * The next step due today, or null. `done` are the steps already recorded for
 * this needed-by date, with the day each fired.
 */
export function nextChaseStep(i: {
  neededBy: string | null;
  today: string;
  hasAccountable: boolean;
  done: { level: number; on: string }[];
  cfg: ChaseConfig;
}): ChaseStep | null {
  if (!i.cfg.enabled || !i.neededBy || i.today <= i.neededBy.slice(0, 10)) return null;
  const at = (lvl: number) => i.done.find((d) => d.level === lvl)?.on ?? null;
  const l1 = at(1);
  const l2 = at(2);
  const l3 = at(3);
  if (l3) return null;
  if (!l1) return { level: 1, to: "owner" };
  if (!l2) {
    if (dayNo(i.today) - dayNo(l1) < i.cfg.escalateAfterDays) return null;
    return i.hasAccountable ? { level: 2, to: "accountable" } : { level: 3, to: "admin" };
  }
  if (dayNo(i.today) - dayNo(l2) < i.cfg.adminAfterDays) return null;
  return { level: 3, to: "admin" };
}
