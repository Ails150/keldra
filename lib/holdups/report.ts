import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { verifyBlockerChain } from "@/lib/blockers/event-hash";
import { listHeldUp } from "@/lib/blockers/held-up";
import { heldUpTotals } from "@/lib/blockers/held-up-math";
import { loadCompanyResolver } from "@/lib/org/companies";
import type { AuditReport, CompanyRow, OpenHoldUp, PersonRow } from "./report-types";
export type { AuditReport, CompanyRow, OpenHoldUp, PersonRow };

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// Live data for the existing Holding back, People and Audit screens in a real
// workspace (slice 3): hold-ups per company, accountable people, and the
// tamper-evident histories with each chain checked.

const NO_OWNER = "No owner yet";

function todayLondon(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}



async function loadBlockers(admin: Admin, orgId: string) {
  const { data, error } = await admin
    .from("blockers")
    .select("id, ref_code, title, description, current_owner, current_owner_org, needed_by, state, status, kind, raised_date, programme_task_id, programme_tasks(code, name)")
    .eq("org_id", orgId)
    .limit(5000);
  if (error) throw new Error(error.message);
  return (data ?? []) as any[];
}

export async function holdingBack(admin: Admin, orgId: string): Promise<{ companies: CompanyRow[]; open: OpenHoldUp[] }> {
  const today = todayLondon();
  const resolver = await loadCompanyResolver(admin, orgId);
  const [blockers, held] = await Promise.all([loadBlockers(admin, orgId), listHeldUp(admin, orgId, { resolver })]);
  const ids = blockers.map((b) => b.id);
  const levelOf = new Map<string, number>();
  if (ids.length) {
    const { data: ev } = await admin
      .from("blocker_events")
      .select("blocker_id, payload, event_type")
      .in("blocker_id", ids)
      .in("event_type", ["holdup_chased", "holdup_escalated"]);
    for (const e of (ev ?? []) as any[]) levelOf.set(e.blocker_id, Math.max(levelOf.get(e.blocker_id) ?? 0, Number(e.payload?.level) || 0));
  }

  const rows = new Map<string, CompanyRow>();
  const row = (company: string) => {
    const k = resolver.key(company) || company.toLowerCase();
    const r = rows.get(k) ?? { company, open: 0, pastDate: 0, escalated: 0, cleared: 0, heldUpRecords: 0, hoursHeldUp: 0, daysHeldUp: 0, manHoursHeldUp: 0 };
    rows.set(k, r);
    return r;
  };
  const open: OpenHoldUp[] = [];
  for (const b of blockers) {
    if (b.kind === "held_up") continue;
    const company = b.current_owner_org ? resolver.name(b.current_owner_org) : NO_OWNER;
    const r = row(company);
    const cleared = b.state === "closed" || b.status === "resolved" || b.status === "closed";
    if (cleared) {
      r.cleared++;
      continue;
    }
    const neededBy = b.needed_by ? String(b.needed_by).slice(0, 10) : null;
    const pastDate = !!neededBy && neededBy < today;
    const level = (levelOf.get(b.id) ?? 0) as 0 | 1 | 2 | 3;
    r.open++;
    if (pastDate) r.pastDate++;
    if (level >= 2 || b.state === "escalated") r.escalated++;
    const raised = String(b.raised_date ?? "");
    open.push({
      id: b.id,
      ref: b.ref_code ?? null,
      what: String(b.description || b.title || "Blocker"),
      owner: b.current_owner ?? null,
      company,
      activity: b.programme_tasks ? `${b.programme_tasks.code} ${b.programme_tasks.name}` : null,
      neededBy,
      daysOpen: raised ? Math.max(0, Math.floor((Date.now() - Date.parse(raised)) / 86400000)) : 0,
      pastDate,
      escalation: level,
    });
  }
  for (const t of heldUpTotals(held)) {
    const r = row(t.company);
    r.heldUpRecords += t.records;
    r.hoursHeldUp += t.hours;
    r.daysHeldUp += t.days;
    r.manHoursHeldUp += t.manHours;
  }
  const companies = [...rows.values()].sort(
    (a, b) => b.open - a.open || b.pastDate - a.pastDate || b.hoursHeldUp - a.hoursHeldUp || a.company.localeCompare(b.company),
  );
  open.sort((a, b) => b.escalation - a.escalation || Number(b.pastDate) - Number(a.pastDate) || b.daysOpen - a.daysOpen);
  return { companies, open };
}


export async function accountablePeople(admin: Admin, orgId: string): Promise<PersonRow[]> {
  const today = todayLondon();
  const resolver = await loadCompanyResolver(admin, orgId);
  const { data: owners, error } = await admin
    .from("programme_task_owners")
    .select("task_id, accountable_name, company, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(20000);
  if (error) throw new Error(error.message);
  const current = new Map<string, any>();
  for (const o of (owners ?? []) as any[]) if (!current.has(o.task_id)) current.set(o.task_id, o);
  const blockers = await loadBlockers(admin, orgId);
  const { data: esc } = await admin
    .from("blocker_events")
    .select("payload")
    .eq("org_id", orgId)
    .eq("event_type", "holdup_escalated")
    .limit(5000);
  const people = new Map<string, PersonRow>();
  const keyOf = (name: string, company: string) => `${name.trim().toLowerCase()}|${resolver.key(company)}`;
  for (const o of current.values()) {
    const company = resolver.name(o.company);
    const k = keyOf(o.accountable_name, company);
    const p = people.get(k) ?? { name: o.accountable_name, company, activities: 0, openHoldUps: 0, pastDate: 0, escalatedToThem: 0 };
    p.activities++;
    people.set(k, p);
  }
  for (const b of blockers) {
    if (b.kind === "held_up" || !b.programme_task_id || b.state === "closed" || b.status === "resolved" || b.status === "closed") continue;
    const o = current.get(b.programme_task_id);
    if (!o) continue;
    const p = people.get(keyOf(o.accountable_name, resolver.name(o.company)));
    if (!p) continue;
    p.openHoldUps++;
    if (b.needed_by && String(b.needed_by).slice(0, 10) < today) p.pastDate++;
  }
  for (const e of (esc ?? []) as any[]) {
    if (Number(e.payload?.level) !== 2) continue;
    for (const t of (e.payload?.to ?? []) as any[]) {
      const p = people.get(keyOf(String(t?.name ?? ""), resolver.name(String(t?.company ?? ""))));
      if (p) p.escalatedToThem++;
    }
  }
  return [...people.values()].sort((a, b) => b.openHoldUps - a.openHoldUps || b.activities - a.activities || a.name.localeCompare(b.name));
}


export async function auditReport(admin: Admin, orgId: string): Promise<AuditReport> {
  const [bEv, tEv, blk] = await Promise.all([
    admin.from("blocker_events").select("blocker_id, seq, event_type, actor, ts, created_at, payload, prev_hash, hash").eq("org_id", orgId).limit(50000),
    admin.from("asset_tag_events").select("asset_id, seq, event_type, actor_name, ts, created_at, payload, prev_hash, hash").eq("org_id", orgId).limit(50000),
    admin.from("blockers").select("id, ref_code").eq("org_id", orgId).limit(5000),
  ]);
  for (const r of [bEv, tEv, blk]) if (r.error) throw new Error(r.error.message);
  const refOf = new Map(((blk.data ?? []) as any[]).map((b) => [b.id, b.ref_code ?? b.id.slice(0, 8)]));
  const groups = new Map<string, { kind: "blocker" | "tag"; ref: string; events: any[] }>();
  for (const e of (bEv.data ?? []) as any[]) {
    const g = groups.get(`b:${e.blocker_id}`) ?? { kind: "blocker" as const, ref: refOf.get(e.blocker_id) ?? e.blocker_id.slice(0, 8), events: [] as any[] };
    g.events.push(e);
    groups.set(`b:${e.blocker_id}`, g);
  }
  for (const e of (tEv.data ?? []) as any[]) {
    const g = groups.get(`t:${e.asset_id}`) ?? { kind: "tag" as const, ref: e.asset_id, events: [] as any[] };
    g.events.push({ ...e, actor: e.actor_name });
    groups.set(`t:${e.asset_id}`, g);
  }
  const report: AuditReport = { chains: groups.size, events: 0, verified: 0, broken: [], recent: [] };
  const all: AuditReport["recent"] = [];
  for (const g of groups.values()) {
    report.events += g.events.length;
    const v = verifyBlockerChain(g.events);
    if (v.ok) report.verified++;
    else report.broken.push({ kind: g.kind, ref: g.ref, atSeq: v.brokenAtSeq });
    for (const e of g.events) all.push({ kind: g.kind, ref: g.ref, type: e.event_type, by: e.actor ?? null, at: e.ts ?? e.created_at });
  }
  report.recent = all.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 100);
  return report;
}
