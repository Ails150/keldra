import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { getOrgConfig, ownerEmailsEnabled, type OrgConfig } from "@/lib/blockers/live";

type Admin = ReturnType<typeof createAdminClient>;

export type LiveBlocker = {
  id: string;
  ref: string | null;
  what: string;
  where: string | null;
  type: string | null;
  holdsUp: string | null;
  neededBy: string | null;
  owner: string | null;
  ownerCompany: string | null;
  ownerEmail: string | null;
  state: string;
  source: string | null;
  raisedBy: string | null;
  raisedAt: string;
  daysOpen: number;
  costPerDay: number;
  overdue: boolean;
  photoUrl: string | null;
  replies: { from: string | null; text: string; at: string }[];
};

export type Workspace = {
  orgId: string;
  orgName: string;
  alias: string | null;
  address: string | null;
  project: { id: string; name: string } | null;
  ownerEmailsOn: boolean;
  dailySummaryOn: boolean;
  blockers: LiveBlocker[];
  unfiled: { id: string; from: string | null; subject: string | null; reason: string | null; at: string; excerpt: string }[];
  summaries: {
    id: string;
    from: string | null;
    subject: string | null;
    at: string;
    blockers: number;
    progress: number;
    events: { kind: string; body: string; location: string | null; reason: string | null }[];
  }[];
  progress24h: number;
  people: { name: string; company: string | null; email: string | null }[];
  places: string[];
};

const DAY = 86_400_000;

export function effectiveCost(raw: unknown, gate: string | null, cfg: OrgConfig): number {
  const c = Number(raw) || 0;
  if (c > 0) return c;
  const gr = cfg.commercials?.gate_rates ?? {};
  if (gate && gr[gate] != null) return Number(gr[gate]) || 0;
  return Number(cfg.commercials?.standing_rate ?? 0) || 0;
}

export function todayIn(tz: string, now = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function loadOpenBlockers(admin: Admin, orgId: string, cfg: OrgConfig, now = new Date()): Promise<LiveBlocker[]> {
  const tz = cfg.daily_summary?.timezone || cfg.sequence?.timezone || "Europe/Dublin";
  const today = todayIn(tz, now);
  const { data, error } = await admin
    .from("blockers")
    .select(
      "id, ref_code, description, title, affects_room, blocker_type, holds_up, needed_by, current_owner, current_owner_org, owner_email, state, status, source, raised_by, raised_date, since_timestamp, cost_per_day, gate, photo_path",
    )
    .eq("org_id", orgId)
    .order("raised_date", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  const open = (data ?? []).filter((b: any) => b.state !== "closed" && b.status !== "closed" && b.status !== "resolved");

  const refs = open.map((b: any) => b.ref_code).filter(Boolean) as string[];
  const replies = new Map<string, LiveBlocker["replies"]>();
  if (refs.length) {
    const { data: em } = await admin
      .from("task_emails")
      .select("task_code, from_email, body_text, created_at")
      .eq("org_id", orgId)
      .eq("direction", "inbound")
      .in("task_code", refs)
      .order("created_at", { ascending: true });
    for (const e of (em ?? []) as any[]) {
      const list = replies.get(e.task_code) ?? [];
      list.push({ from: e.from_email ?? null, text: String(e.body_text ?? "").slice(0, 600), at: e.created_at });
      replies.set(e.task_code, list);
    }
  }

  const photoPaths = open.map((b: any) => b.photo_path).filter(Boolean) as string[];
  const photoUrls = new Map<string, string>();
  if (photoPaths.length) {
    const { data: signed } = await admin.storage.from("mer-field-photos").createSignedUrls(photoPaths, 3600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) photoUrls.set(s.path, s.signedUrl);
  }

  return open.map((b: any) => {
    const raisedAt = String(b.raised_date || b.since_timestamp || now.toISOString());
    const neededBy = b.needed_by ? String(b.needed_by).slice(0, 10) : null;
    return {
      id: b.id,
      ref: b.ref_code ?? null,
      what: String(b.description || b.title || "Blocker"),
      where: b.affects_room ?? null,
      type: b.blocker_type ?? null,
      holdsUp: b.holds_up ?? null,
      neededBy,
      owner: b.current_owner ?? null,
      ownerCompany: b.current_owner_org ?? null,
      ownerEmail: b.owner_email ?? null,
      state: String(b.state || "unowned"),
      source: b.source ?? null,
      raisedBy: b.raised_by ?? null,
      raisedAt,
      daysOpen: Math.max(0, Math.floor((now.getTime() - new Date(raisedAt).getTime()) / DAY)),
      costPerDay: effectiveCost(b.cost_per_day, b.gate ?? null, cfg),
      overdue: !!neededBy && neededBy < today,
      photoUrl: b.photo_path ? photoUrls.get(b.photo_path) ?? null : null,
      replies: b.ref_code ? replies.get(b.ref_code) ?? [] : [],
    };
  });
}

export async function loadWorkspace(admin: Admin, orgId: string, now = new Date()): Promise<Workspace> {
  const cfg = await getOrgConfig(admin, orgId);
  const [{ data: org }, { data: proj }, unfiledR, summariesR, rosterR] = await Promise.all([
    admin.from("organisations").select("id, name, inbound_alias").eq("id", orgId).maybeSingle<{ id: string; name: string; inbound_alias: string | null }>(),
    admin.from("projects").select("id, name").eq("org_id", orgId).order("created_at").limit(1).maybeSingle<{ id: string; name: string }>(),
    admin
      .from("inbound_unfiled")
      .select("id, from_email, subject, reason, received_at, body_text")
      .eq("org_id", orgId)
      .is("filed_at", null)
      .order("received_at", { ascending: false })
      .limit(100),
    admin
      .from("site_summaries")
      .select("id, from_email, subject, received_at, blocker_count, progress_count")
      .eq("org_id", orgId)
      .order("received_at", { ascending: false })
      .limit(10),
    admin.from("roster").select("name, company, email").eq("org_id", orgId).limit(300),
  ]);
  if (!org) throw new Error("Workspace not found.");

  const summaryIds = (summariesR.data ?? []).map((s: any) => s.id);
  const eventsBySummary = new Map<string, Workspace["summaries"][number]["events"]>();
  if (summaryIds.length) {
    const { data: evs } = await admin
      .from("site_events")
      .select("summary_id, kind, body, location, reason, seq")
      .in("summary_id", summaryIds)
      .order("seq");
    for (const e of (evs ?? []) as any[]) {
      const list = eventsBySummary.get(e.summary_id) ?? [];
      list.push({ kind: e.kind, body: e.body, location: e.location ?? null, reason: e.reason ?? null });
      eventsBySummary.set(e.summary_id, list);
    }
  }

  const { count: progress24h } = await admin
    .from("site_events")
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId)
    .eq("kind", "progress")
    .gte("created_at", new Date(now.getTime() - DAY).toISOString());

  const blockers = await loadOpenBlockers(admin, orgId, cfg, now);
  const places = [...new Set(blockers.map((b) => b.where).filter(Boolean) as string[])].slice(0, 30);

  return {
    orgId,
    orgName: org.name,
    alias: org.inbound_alias,
    address: org.inbound_alias ? `${org.inbound_alias}@reply.keldra.io` : null,
    project: proj ?? null,
    ownerEmailsOn: ownerEmailsEnabled(cfg),
    dailySummaryOn: cfg.daily_summary?.enabled === true,
    blockers,
    unfiled: (unfiledR.data ?? []).map((u: any) => ({
      id: u.id,
      from: u.from_email ?? null,
      subject: u.subject ?? null,
      reason: u.reason ?? null,
      at: u.received_at,
      excerpt: String(u.body_text ?? "").replace(/\s+/g, " ").trim().slice(0, 280),
    })),
    summaries: (summariesR.data ?? []).map((s: any) => ({
      id: s.id,
      from: s.from_email ?? null,
      subject: s.subject ?? null,
      at: s.received_at,
      blockers: s.blocker_count ?? 0,
      progress: s.progress_count ?? 0,
      events: eventsBySummary.get(s.id) ?? [],
    })),
    progress24h: progress24h ?? 0,
    people: (rosterR.data ?? []).map((p: any) => ({ name: p.name, company: p.company ?? null, email: p.email ?? null })),
    places,
  };
}
