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
