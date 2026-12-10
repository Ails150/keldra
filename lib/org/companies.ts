import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { companyKey } from "./company-key";
import { companyResolver, type CompanyCorrection, type CompanyResolver } from "./company-resolve";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// The workspace's company list lives in the append-only workspace_companies
// table: one row per company, with who added it and when, never edited or
// deleted by the app. Name corrections are append-only rows in
// workspace_company_corrections linking an old name to a new one; totals and
// duplicate checks treat both as one company.
//
// Also offered: companies already used on the roster, activity owners and
// held-up records, and any still in the old settings list
// (org_config.config.companies, written before slice 3). The first time one of
// those is used it is written to the table, so nothing added in the old list
// is lost.

type Legacy = { name: string; addedBy: string | null; addedAt: string | null };

async function loadSources(admin: Admin, orgId: string) {
  const [table, corrections, reversals, cfg, roster, owners, held] = await Promise.all([
    admin.from("workspace_companies").select("name, source, added_by_name, created_at").eq("org_id", orgId).order("created_at").limit(5000),
    admin.from("workspace_company_corrections").select("id, from_name, to_name, reason, corrected_by_name, created_at").eq("org_id", orgId).order("created_at").limit(5000),
    admin.from("workspace_company_correction_reversals").select("correction_id, reason, reversed_by_name, created_at").eq("org_id", orgId).limit(5000),
    admin.from("org_config").select("config").eq("org_id", orgId).maybeSingle(),
    admin.from("roster").select("company").eq("org_id", orgId).not("company", "is", null).limit(2000),
    admin.from("programme_task_owners").select("company").eq("org_id", orgId).limit(5000),
    admin.from("held_up_records").select("owner_company").eq("org_id", orgId).limit(5000),
  ]);
  for (const r of [table, corrections, reversals, cfg, roster, owners, held]) {
    if (r.error) throw new Error(`Couldn't load the company list: ${r.error.message}`);
  }
  const legacyRaw = (cfg.data?.config as any)?.companies;
  const legacy: Legacy[] = (Array.isArray(legacyRaw) ? legacyRaw : [])
    .map((c: any) => ({ name: String(c?.name ?? "").trim(), addedBy: c?.addedBy ?? null, addedAt: c?.addedAt ?? null }))
    .filter((c: Legacy) => companyKey(c.name));
  const tableRows = (table.data ?? []) as any[];
  const reversalOf = new Map(((reversals.data ?? []) as any[]).map((r) => [r.correction_id, r]));
  const corr: CompanyCorrection[] = ((corrections.data ?? []) as any[]).map((c) => ({
    fromName: c.from_name,
    toName: c.to_name,
    at: c.created_at,
    reversed: reversalOf.has(c.id),
  }));
  const used = [
    ...((roster.data ?? []) as any[]).map((r) => r.company),
    ...((owners.data ?? []) as any[]).map((r) => r.company),
    ...((held.data ?? []) as any[]).map((r) => r.owner_company),
  ].filter((n) => typeof n === "string" && companyKey(n));
  const resolver = companyResolver(corr, tableRows.map((r) => r.name));
  return { tableRows, corrections: (corrections.data ?? []) as any[], reversalOf, legacy, used, resolver };
}

/** For totals and owner views: which company a saved name belongs to now. */
export async function loadCompanyResolver(admin: Admin, orgId: string): Promise<CompanyResolver> {
  return (await loadSources(admin, orgId)).resolver;
}

export type CompanyListing = {
  companies: string[];
  corrections: {
    id: string;
    from: string;
    to: string;
    reason: string | null;
    by: string;
    at: string;
    reversal: { reason: string; by: string; at: string } | null;
  }[];
};

/** The names to pick from: one per company after corrections, in the list's spelling. */
export async function listCompanies(admin: Admin, orgId: string): Promise<CompanyListing> {
  const src = await loadSources(admin, orgId);
  const out = new Map<string, string>();
  for (const n of [...src.tableRows.map((r) => r.name), ...src.legacy.map((l) => l.name), ...src.used]) {
    const k = src.resolver.key(n);
    if (k && !out.has(k)) out.set(k, src.resolver.name(n));
  }
  return {
    companies: [...out.values()].sort((a, b) => a.localeCompare(b)),
    corrections: src.corrections
      .map((c) => {
        const r = src.reversalOf.get(c.id);
        return {
          id: c.id,
          from: c.from_name,
          to: c.to_name,
          reason: c.reason ?? null,
          by: c.corrected_by_name,
          at: c.created_at,
          reversal: r ? { reason: r.reason, by: r.reversed_by_name, at: r.created_at } : null,
        };
      })
      .reverse(),
  };
}

/**
 * The company as the workspace spells it now, making sure it is in the
 * append-only table. Any spelling of an existing company, or an old name that
 * has been corrected, comes back as the current company. A new one is refused
 * unless `addNew` is set.
 */
export async function resolveCompany(
  admin: Admin,
  orgId: string,
  input: string,
  opts: { addNew: boolean; actor: string; actorUserId?: string | null },
): Promise<{ ok: true; name: string; added: boolean } | { ok: false; error: string }> {
  const typed = input.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!companyKey(typed)) return { ok: false, error: "Pick the company." };
  const src = await loadSources(admin, orgId);
  const key = src.resolver.key(typed);
  const inTable = src.tableRows.find((r) => companyKey(r.name) === key);
  if (inTable) return { ok: true, name: inTable.name, added: false };

  const legacy = src.legacy.find((l) => src.resolver.key(l.name) === key) ?? null;
  const used = src.used.find((n) => src.resolver.key(n) === key) ?? null;
  if (!legacy && !used && !opts.addNew) return { ok: false, error: "Pick the company from the list, or add it as a new company." };

  // Written to the table now: copied from the old list (keeping who added it
  // and when), first use of a company already on records, or a new company.
  const spelling = legacy ? src.resolver.name(legacy.name) : used ? src.resolver.name(used) : typed;
  const row: Record<string, unknown> = legacy
    ? {
        org_id: orgId,
        name: spelling,
        source: "copied",
        added_by_name: legacy.addedBy || opts.actor,
        ...(legacy.addedAt && !Number.isNaN(Date.parse(legacy.addedAt)) ? { created_at: legacy.addedAt } : {}),
      }
    : { org_id: orgId, name: spelling, source: used ? "first_use" : "added", added_by_user: opts.actorUserId ?? null, added_by_name: opts.actor };
  const { error } = await admin.from("workspace_companies").insert(row);
  if (error) {
    // Someone else added the same company a moment ago: use theirs.
    if (/duplicate key|unique/i.test(error.message)) {
      const { data } = await admin.from("workspace_companies").select("name").eq("org_id", orgId).eq("name_key", companyKey(spelling)).maybeSingle();
      if (data?.name) return { ok: true, name: data.name, added: false };
    }
    return { ok: false, error: `Couldn't add the company: ${error.message}` };
  }
  return { ok: true, name: spelling, added: !legacy && !used };
}

/** Correct a company name: an append-only row; nothing is edited or deleted. */
export async function correctCompany(
  admin: Admin,
  orgId: string,
  opts: { from: string; to: string; reason: string | null; actor: string; actorUserId: string | null },
): Promise<{ ok: true; from: string; to: string } | { ok: false; error: string }> {
  const from = opts.from.trim().replace(/\s+/g, " ").slice(0, 120);
  const to = opts.to.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!companyKey(from) || !companyKey(to)) return { ok: false, error: "Give the wrong name and the right one." };
  const src = await loadSources(admin, orgId);
  if (src.resolver.key(from) === src.resolver.key(to)) return { ok: false, error: "Those already count as the same company." };
  // The new name in the list's spelling if it is already a company here.
  const toName = [...src.tableRows.map((r) => r.name), ...src.legacy.map((l) => l.name), ...src.used].some((n) => companyKey(n) === companyKey(to))
    ? src.resolver.name(to)
    : to;
  const { error } = await admin.rpc("record_company_correction", {
    p_org: orgId,
    p_from: from,
    p_to: toName,
    p_reason: opts.reason ?? "",
    p_user: opts.actorUserId,
    p_user_name: opts.actor,
  });
  if (error) return { ok: false, error: error.message || "Couldn't save the correction." };
  return { ok: true, from, to: toName };
}

/** Reverse a correction made by mistake: an append-only row with a required reason. */
export async function reverseCorrection(
  admin: Admin,
  orgId: string,
  opts: { correctionId: string; reason: string; actor: string; actorUserId: string | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const reason = opts.reason.trim().slice(0, 300);
  if (reason.length < 3) return { ok: false, error: "Give a reason for reversing it." };
  const { error } = await admin.rpc("reverse_company_correction", {
    p_org: orgId,
    p_correction: opts.correctionId,
    p_reason: reason,
    p_user: opts.actorUserId,
    p_user_name: opts.actor,
  });
  if (error) return { ok: false, error: error.message || "Couldn't reverse the correction." };
  return { ok: true };
}
