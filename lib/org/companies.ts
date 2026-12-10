import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { companyKey } from "./company-key";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// The workspace's company list lives in the append-only workspace_companies
// table: one row per company, with who added it and when, never edited or
// deleted by the app. Companies already used on the roster, activity owners or
// held-up records are offered too; the first time one is used for a held-up
// record it is written to the table ("first use"). Spellings that differ only
// in capitals, spaces, punctuation, "&"/"and" or a Ltd / Limited ending are the
// same company (company_key in the database, companyKey here).

export async function listCompanies(admin: Admin, orgId: string): Promise<string[]> {
  const [table, roster, owners, held] = await Promise.all([
    admin.from("workspace_companies").select("name").eq("org_id", orgId).order("created_at").limit(5000),
    admin.from("roster").select("company").eq("org_id", orgId).not("company", "is", null).limit(2000),
    admin.from("programme_task_owners").select("company").eq("org_id", orgId).limit(5000),
    admin.from("held_up_records").select("owner_company").eq("org_id", orgId).limit(5000),
  ]);
  for (const r of [table, roster, owners, held]) if (r.error) throw new Error(`Couldn't load the company list: ${r.error.message}`);
  const out = new Map<string, string>();
  const put = (n: unknown) => {
    const name = String(n ?? "").trim().replace(/\s+/g, " ");
    const k = companyKey(name);
    if (k && !out.has(k)) out.set(k, name);
  };
  // The table's spelling wins.
  for (const r of (table.data ?? []) as any[]) put(r.name);
  for (const r of (roster.data ?? []) as any[]) put(r.company);
  for (const r of (owners.data ?? []) as any[]) put(r.company);
  for (const r of (held.data ?? []) as any[]) put(r.owner_company);
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * The company as the workspace spells it, making sure it is in the
 * append-only table. An existing company (any matching spelling) comes back in
 * the list's spelling. A new one is refused unless `addNew` is set.
 */
export async function resolveCompany(
  admin: Admin,
  orgId: string,
  input: string,
  opts: { addNew: boolean; actor: string; actorUserId?: string | null },
): Promise<{ ok: true; name: string; added: boolean } | { ok: false; error: string }> {
  const name = input.trim().replace(/\s+/g, " ").slice(0, 120);
  const key = companyKey(name);
  if (!key) return { ok: false, error: "Pick the company." };

  const inTable = async () => {
    const { data, error } = await admin.from("workspace_companies").select("name").eq("org_id", orgId).eq("name_key", key).maybeSingle();
    if (error) throw new Error(`Couldn't check the company list: ${error.message}`);
    return (data?.name as string | undefined) ?? null;
  };
  const existing = await inTable();
  if (existing) return { ok: true, name: existing, added: false };

  const list = await listCompanies(admin, orgId);
  const used = list.find((c) => companyKey(c) === key) ?? null;
  if (!used && !opts.addNew) return { ok: false, error: "Pick the company from the list, or add it as a new company." };

  const spelling = used ?? name;
  const { error } = await admin.from("workspace_companies").insert({
    org_id: orgId,
    name: spelling,
    source: used ? "first_use" : "added",
    added_by_user: opts.actorUserId ?? null,
    added_by_name: opts.actor,
  });
  if (error) {
    // Someone else added the same company a moment ago: use theirs.
    if (/duplicate key|unique/i.test(error.message)) {
      const again = await inTable();
      if (again) return { ok: true, name: again, added: false };
    }
    return { ok: false, error: `Couldn't add the company: ${error.message}` };
  }
  return { ok: true, name: spelling, added: !used };
}
