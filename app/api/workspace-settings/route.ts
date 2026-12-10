/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { authedActor } from "@/lib/auth/api-auth";
import { getOrgConfig } from "@/lib/blockers/live";
import { cleanSenderEntry, patchOrgConfig, SETUP_DEFAULTS, type SelfServeConfig } from "@/lib/workspace/self-serve";

// An org admin's own switches for their own workspace: owner emails, the 7am
// summary, and who may forward into it. Always the caller's own org from the
// session; a superadmin can't use this (their profile org is Ardmac).

function view(cfg: SelfServeConfig) {
  return {
    ownerEmails: cfg.owner_emails?.enabled === true,
    dailySummary: cfg.daily_summary?.enabled === true,
    allowedSenders: (cfg.site_inbox?.allowed_senders ?? []).map(String),
    holdupChase: (cfg as any).holdup_chase?.enabled === true,
    holdupChaseEmails: (cfg as any).holdup_chase?.emails === true,
  };
}

async function orgAdmin(request: NextRequest) {
  const actor = await authedActor(request);
  if (!actor) return { res: NextResponse.json({ error: "Not signed in." }, { status: 401 }) };
  if (actor.role !== "org_admin" || !actor.orgId) {
    return { res: NextResponse.json({ error: "Only an org admin can change these settings." }, { status: 403 }) };
  }
  return { orgId: actor.orgId };
}

export async function GET(request: NextRequest) {
  const g = await orgAdmin(request);
  if ("res" in g) return g.res;
  return NextResponse.json(view((await getOrgConfig(createAdminClient(), g.orgId)) as SelfServeConfig));
}

export async function PUT(request: NextRequest) {
  const g = await orgAdmin(request);
  if ("res" in g) return g.res;
  let body: { ownerEmails?: unknown; dailySummary?: unknown; allowedSenders?: unknown; holdupChase?: unknown; holdupChaseEmails?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  let senders: string[] | undefined;
  if (body.allowedSenders !== undefined) {
    if (!Array.isArray(body.allowedSenders)) return NextResponse.json({ error: "Invalid sender list." }, { status: 400 });
    senders = [];
    for (const raw of body.allowedSenders.slice(0, 100)) {
      const r = cleanSenderEntry(raw);
      if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
      if (!senders.includes(r.ok)) senders.push(r.ok);
    }
  }
  if (body.ownerEmails !== undefined && typeof body.ownerEmails !== "boolean") {
    return NextResponse.json({ error: "Invalid owner-email switch." }, { status: 400 });
  }
  for (const k of ["holdupChase", "holdupChaseEmails"] as const) {
    if (body[k] !== undefined && typeof body[k] !== "boolean") return NextResponse.json({ error: "Invalid chase switch." }, { status: 400 });
  }
  if (body.dailySummary !== undefined && typeof body.dailySummary !== "boolean") {
    return NextResponse.json({ error: "Invalid summary switch." }, { status: 400 });
  }

  const admin = createAdminClient();
  const err = await patchOrgConfig(admin, g.orgId, (c) => {
    const next: SelfServeConfig = { ...c };
    if (typeof body.ownerEmails === "boolean") next.owner_emails = { ...(c.owner_emails ?? {}), enabled: body.ownerEmails };
    if (typeof body.dailySummary === "boolean") {
      next.daily_summary = { ...SETUP_DEFAULTS.daily_summary, ...(c.daily_summary ?? {}), enabled: body.dailySummary };
    }
    if (senders) next.site_inbox = { ...(c.site_inbox ?? {}), allowed_senders: senders };
    // Chasing and escalating overdue hold-ups (slice 3). Emails need chasing on.
    if (typeof body.holdupChase === "boolean" || typeof body.holdupChaseEmails === "boolean") {
      const cur = ((c as any).holdup_chase ?? {}) as Record<string, unknown>;
      const enabled = typeof body.holdupChase === "boolean" ? body.holdupChase : cur.enabled === true;
      const emails = enabled && (typeof body.holdupChaseEmails === "boolean" ? body.holdupChaseEmails : cur.emails === true);
      (next as any).holdup_chase = { ...cur, enabled, emails };
    }
    return next;
  });
  if (err) return NextResponse.json({ error: err }, { status: 500 });
  return NextResponse.json(view((await getOrgConfig(admin, g.orgId)) as SelfServeConfig));
}
