import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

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
};

export function ownerFromRow(r: any): ActivityOwner {
  return {
    name: r.accountable_name,
    email: r.accountable_email ?? null,
    company: r.company,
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
