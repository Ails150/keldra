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
  /** The programme activity it holds up. */
  activity?: { id: string; code: string; name: string } | null;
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
  notes24h: number;
  areas: string[];
  timeline: TimelineItem[];
  people: { name: string; company: string | null; email: string | null }[];
  places: string[];
};

export type TimelineItem = {
  id: string;
  at: string;
  source: "scopey" | "summary" | "note";
  sourceLabel: string;
  body: string;
  area: string | null;
  kind: "blocker" | "progress" | "flagged";
  blockerId: string | null;
  noteId: string | null;
  photoUrl: string | null;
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
      "id, ref_code, description, title, affects_room, blocker_type, holds_up, needed_by, current_owner, current_owner_org, owner_email, state, status, source, raised_by, raised_date, since_timestamp, cost_per_day, gate, photo_path, kind, programme_task_id, programme_tasks(id, code, name)",
    )
    .eq("org_id", orgId)
    .order("raised_date", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  // "Held us up" records are past events, not open blockers: never listed or chased here.
  const open = (data ?? []).filter(
    (b: any) => b.kind !== "held_up" && b.state !== "closed" && b.status !== "closed" && b.status !== "resolved",
  );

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
      activity: b.programme_tasks ? { id: b.programme_tasks.id, code: b.programme_tasks.code, name: b.programme_tasks.name } : null,
    };
  });
}

// "Scopey" when the forwarded summary came from Scopey; otherwise a generic
// site summary. Notes are labelled with the author's name.
function summarySource(from: string | null, subject: string | null, body: string | null): "scopey" | "summary" {
  return /scopey/i.test(`${from ?? ""} ${subject ?? ""} ${(body ?? "").slice(0, 3000)}`) ? "scopey" : "summary";
}

// One timeline per project: forwarded-summary events and phone notes, newest
// first, each marked with where it came from.
export async function loadTimeline(admin: Admin, orgId: string, limit = 150): Promise<TimelineItem[]> {
  const [evR, notesR] = await Promise.all([
    admin
      .from("site_events")
      .select("id, kind, body, location, blocker_id, created_at, seq, summary_id, site_summaries(from_email, subject, body_text, received_at)")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(limit),
    admin
      .from("site_notes")
      .select("id, author_name, body, input, area, photo_path, flagged_reason, created_at, task_id, programme_tasks(code, name)")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);
  const noteIds = (notesR.data ?? []).map((n: any) => n.id);
  const promoted = new Map<string, string>();
  if (noteIds.length) {
    const { data: bl } = await admin.from("blockers").select("id, source_note_id").eq("org_id", orgId).in("source_note_id", noteIds);
    for (const b of (bl ?? []) as any[]) promoted.set(b.source_note_id, b.id);
  }
  const photoPaths = (notesR.data ?? []).map((n: any) => n.photo_path).filter(Boolean) as string[];
  const urls = new Map<string, string>();
  if (photoPaths.length) {
    const { data: signed } = await admin.storage.from("mer-field-photos").createSignedUrls(photoPaths, 3600);
    for (const x of signed ?? []) if (x.path && x.signedUrl) urls.set(x.path, x.signedUrl);
  }

  const items: TimelineItem[] = [];
  for (const e of (evR.data ?? []) as any[]) {
    const sum = Array.isArray(e.site_summaries) ? e.site_summaries[0] : e.site_summaries;
    const src = summarySource(sum?.from_email ?? null, sum?.subject ?? null, sum?.body_text ?? null);
    items.push({
      id: `e-${e.id}`,
      at: e.created_at,
      source: src,
      sourceLabel: src === "scopey" ? "Scopey" : `Site summary${sum?.from_email ? ` · ${sum.from_email}` : ""}`,
      body: e.body,
      area: e.location ?? null,
      kind: e.kind === "blocker" ? "blocker" : "progress",
      blockerId: e.blocker_id ?? null,
      noteId: null,
      photoUrl: null,
    });
  }
  for (const n of (notesR.data ?? []) as any[]) {
    const blockerId = promoted.get(n.id) ?? null;
    items.push({
      id: `n-${n.id}`,
      at: n.created_at,
      source: "note",
      sourceLabel: `${n.author_name}${n.input === "voice" ? " · voice" : n.input === "photo" ? " · photo" : ""}`,
      body: n.body || "(photo)",
      area: (() => {
        const pt = Array.isArray(n.programme_tasks) ? n.programme_tasks[0] : n.programme_tasks;
        const act = pt ? `${pt.code} ${pt.name}` : null;
        return [act, n.area].filter(Boolean).join(" · ") || null;
      })(),
      kind: blockerId ? "blocker" : n.flagged_reason ? "flagged" : "progress",
      blockerId,
      noteId: n.id,
      photoUrl: n.photo_path ? urls.get(n.photo_path) ?? null : null,
    });
  }
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
}

// The list Johnny picks the area / asset from: the project's tasks and assets,
// plus every area already used by blockers, summaries and notes.
export async function loadAreas(admin: Admin, orgId: string): Promise<string[]> {
  const [projR, tasksR, blR, evR, notesR, tagsR] = await Promise.all([
    admin.from("projects").select("areas").eq("org_id", orgId).limit(20),
    admin.from("tasks").select("code, name, affects_room").eq("org_id", orgId).limit(500),
    admin.from("blockers").select("affects_room").eq("org_id", orgId).not("affects_room", "is", null).limit(500),
    admin.from("site_events").select("location").eq("org_id", orgId).not("location", "is", null).limit(500),
    admin.from("site_notes").select("area").eq("org_id", orgId).not("area", "is", null).limit(500),
    admin.from("asset_tags").select("asset_id").eq("org_id", orgId).limit(500),
  ]);
  const out = new Set<string>();
  for (const p of (projR.data ?? []) as any[]) for (const a of (p.areas ?? []) as string[]) if (a) out.add(String(a));
  for (const t of (tasksR.data ?? []) as any[]) {
    if (t.affects_room) out.add(String(t.affects_room));
    if (t.code) out.add(t.name ? `${t.code} · ${t.name}` : String(t.code));
  }
  for (const r of (blR.data ?? []) as any[]) out.add(String(r.affects_room));
  for (const r of (evR.data ?? []) as any[]) out.add(String(r.location));
  for (const r of (notesR.data ?? []) as any[]) out.add(String(r.area));
  for (const r of (tagsR.data ?? []) as any[]) if (r.asset_id) out.add(String(r.asset_id));
  return [...out].filter(Boolean).sort((a, b) => a.localeCompare(b)).slice(0, 400);
}

// Notes in the last 24 hours that stayed notes (not turned into a blocker):
// these count as progress, with their authors' names for the 7am line.
export async function loadNoteProgress(admin: Admin, orgId: string, now = new Date()): Promise<{ count: number; authors: string[] }> {
  const { data: notes } = await admin
    .from("site_notes")
    .select("id, author_name")
    .eq("org_id", orgId)
    .gte("created_at", new Date(now.getTime() - DAY).toISOString())
    .limit(1000);
  const ids = (notes ?? []).map((n: any) => n.id);
  const promoted = new Set<string>();
  if (ids.length) {
    const { data: bl } = await admin.from("blockers").select("source_note_id").eq("org_id", orgId).in("source_note_id", ids);
    for (const b of (bl ?? []) as any[]) promoted.add(b.source_note_id);
  }
  const kept = (notes ?? []).filter((n: any) => !promoted.has(n.id));
  return { count: kept.length, authors: [...new Set(kept.map((n: any) => String(n.author_name)))] };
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

  const [blockers, timeline, areas, noteProgress] = await Promise.all([
    loadOpenBlockers(admin, orgId, cfg, now),
    loadTimeline(admin, orgId),
    loadAreas(admin, orgId),
    loadNoteProgress(admin, orgId, now),
  ]);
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
    notes24h: noteProgress.count,
    areas,
    timeline,
    people: (rosterR.data ?? []).map((p: any) => ({ name: p.name, company: p.company ?? null, email: p.email ?? null })),
    places,
  };
}
