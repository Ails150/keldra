import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { companyKey } from "./company-key";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// The workspace's company list: companies added on purpose (kept in
// org_config.config.companies with who added them and when), plus companies
// already used on the roster, activity owners and held-up records. Two
// spellings that differ only in capitals, spaces, punctuation or a Ltd /
// Limited ending are the same company, so totals and duplicate checks match.

export type CompanyEntry = { name: string; addedBy: string; addedAt: string };

export async function listCompanies(admin: Admin, orgId: string): Promise<string[]> {
  const [cfg, roster, owners, held] = await Promise.all([
    admin.from("org_config").select("config").eq("org_id", orgId).maybeSingle(),
    admin.from("roster").select("company").eq("org_id", orgId).not("company", "is", null).limit(2000),
    admin.from("programme_task_owners").select("company").eq("org_id", orgId).limit(5000),
    admin.from("held_up_records").select("owner_company").eq("org_id", orgId).limit(5000),
  ]);
  for (const r of [cfg, roster, owners, held]) if (r.error) throw new Error(`Couldn't load the company list: ${r.error.message}`);
  const added: CompanyEntry[] = Array.isArray((cfg.data?.config as any)?.companies) ? (cfg.data!.config as any).companies : [];
  const out = new Map<string, string>();
  const put = (n: unknown) => {
    const name = String(n ?? "").trim().replace(/\s+/g, " ");
    const k = companyKey(name);
    if (k && !out.has(k)) out.set(k, name);
  };
  for (const c of added) put(c?.name);
  for (const r of (roster.data ?? []) as any[]) put(r.company);
  for (const r of (owners.data ?? []) as any[]) put(r.company);
  for (const r of (held.data ?? []) as any[]) put(r.owner_company);
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

/**
 * The company as the workspace spells it. An existing company (any spelling
 * that matches) comes back in the list's spelling. A new one is refused unless
 * `addNew` is set, in which case it is added once, with who and when.
 */
export async function resolveCompany(
  admin: Admin,
  orgId: string,
  input: string,
  opts: { addNew: boolean; actor: string },
): Promise<{ ok: true; name: string; added: boolean } | { ok: false; error: string }> {
  const name = input.trim().replace(/\s+/g, " ").slice(0, 120);
  const key = companyKey(name);
  if (!key) return { ok: false, error: "Pick the company." };
  const list = await listCompanies(admin, orgId);
  const hit = list.find((c) => companyKey(c) === key);
  if (hit) return { ok: true, name: hit, added: false };
  if (!opts.addNew) return { ok: false, error: "Pick the company from the list, or add it as a new company." };

  // Re-read just before writing so nothing else in the settings is lost.
  const { data: row } = await admin.from("org_config").select("config").eq("org_id", orgId).maybeSingle();
  const config = { ...((row?.config as Record<string, any> | null) ?? {}) };
  const companies: CompanyEntry[] = Array.isArray(config.companies) ? [...config.companies] : [];
  if (!companies.some((c) => companyKey(c?.name ?? "") === key)) {
    companies.push({ name, addedBy: opts.actor, addedAt: new Date().toISOString() });
  }
  config.companies = companies;
  const { error } = row
    ? await admin.from("org_config").update({ config }).eq("org_id", orgId)
    : await admin.from("org_config").insert({ org_id: orgId, config });
  if (error) return { ok: false, error: `Couldn't add the company: ${error.message}` };
  return { ok: true, name, added: true };
}
