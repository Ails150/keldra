import "server-only";
import type { CompanyResolver } from "@/lib/org/company-resolve";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Forecast, ForecastEntry } from "./forecast";
import { forecastActivity } from "./forecast";
import { calendarFromSettings, nonWorkingDays } from "./holidays";

/* eslint-disable @typescript-eslint/no-explicit-any */

// The workspace's project (self-serve workspaces have one; the first is used).
export async function workspaceProject(admin: SupabaseClient, orgId: string) {
  const { data } = await admin
    .from("projects")
    .select("id, name, programme_settings")
    .eq("org_id", orgId)
    .order("created_at")
    .limit(1)
    .maybeSingle<{ id: string; name: string; programme_settings: Record<string, any> | null }>();
  return data ?? null;
}

// Supabase returns at most 1,000 rows per request: page through.
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  max = 50000,
): Promise<T[]> {
  const out: T[] = [];
  const size = 1000;
  for (let from = 0; from < max; from += size) {
    const { data, error } = await build(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < size) break;
  }
  return out;
}

export const CAN_IMPORT = new Set(["org_admin", "superadmin"]);
export const CAN_ENTER = new Set(["org_admin", "superadmin", "manager", "field", "member"]);

// Who may set or change an activity's accountable person and company.
export const CAN_SET_OWNER = new Set(["org_admin", "superadmin", "manager"]);

export type ActivityOwner = {
  name: string;
  email: string | null;
  company: string;
  setBy: string;
  at: string;
  /** What was picked when this was set in bulk, e.g. "WBS group: Construction / COLO L2". */
  batch: string | null;
  /** The name it was saved with, when that company's name has since been corrected. */
  savedCompany?: string;
};

/** With a company resolver, the company shown is the one it belongs to now (after name corrections). */
export function ownerFromRow(r: any, resolver?: CompanyResolver): ActivityOwner {
  const now = resolver ? resolver.name(r.company) : r.company;
  return {
    name: r.accountable_name,
    email: r.accountable_email ?? null,
    company: now,
    ...(now !== r.company ? { savedCompany: r.company } : {}),
    setBy: r.set_by_name,
    at: r.created_at,
    batch: r.batch_label ?? null,
  };
}

// A programme activity in this workspace's project that hasn't been removed by a re-import.
export async function workspaceTask(admin: SupabaseClient, projectId: string, taskId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(taskId)) return null;
  const { data } = await admin
    .from("programme_tasks")
    .select("id, code, name")
    .eq("id", taskId)
    .eq("project_id", projectId)
    .is("removed_at", null)
    .maybeSingle<{ id: string; code: string; name: string }>();
  return data ?? null;
}

// ── Slice 2: planned quantity and forecast ────────────────────────────────


/** The planned quantity in use: Johnny's (set on the phone, newest wins) or, failing that, the programme's own. */
export type ActivityPlan = {
  qty: number;
  unit: string;
  source: "phone" | "programme";
  setBy: string | null;
  at: string | null;
};

export function currentPlan(task: any, latestPlanRow: any | null): ActivityPlan | null {
  if (latestPlanRow) {
    return {
      qty: Number(latestPlanRow.planned_qty),
      unit: latestPlanRow.unit,
      source: "phone",
      setBy: latestPlanRow.set_by_name,
      at: latestPlanRow.created_at,
    };
  }
  const q = task.quantity === null || task.quantity === undefined ? null : Number(task.quantity);
  if (q && q > 0) return { qty: q, unit: task.unit || "units", source: "programme", setBy: null, at: null };
  return null;
}

export function entryFromRow(p: any): ForecastEntry {
  return {
    date: p.entry_date,
    qty: p.qty_done === null || p.qty_done === undefined ? null : Number(p.qty_done),
    pct: p.pct_complete === null || p.pct_complete === undefined ? null : Number(p.pct_complete),
    people: Number(p.people),
    hoursEach: Number(p.hours_each),
    at: p.created_at,
  };
}

/** Public holidays + shutdown days for the project's site calendar, from last year to 4 years ahead. */
export function projectNonWorking(settings: Record<string, unknown> | null | undefined, today: string): Set<string> {
  const y = Number(today.slice(0, 4));
  return nonWorkingDays(calendarFromSettings(settings), y - 1, y + 4);
}

export function forecastFor(
  task: any,
  plan: ActivityPlan | null,
  progressRows: any[],
  today: string,
  nonWorking?: Set<string>,
): Forecast {
  return forecastActivity({
    plannedQty: plan?.qty ?? null,
    unit: plan?.unit ?? null,
    plannedStart: task.planned_start,
    plannedFinish: task.planned_finish,
    done: !!task.actual_finish,
    startPct: task.programme_pct === null || task.programme_pct === undefined ? null : Number(task.programme_pct),
    entries: progressRows.map(entryFromRow),
    today,
    nonWorking,
  });
}
