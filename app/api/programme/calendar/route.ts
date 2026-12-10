import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { CAN_SET_OWNER, workspaceProject } from "@/lib/programme/server";
import { REGIONS, calendarFromSettings, type CalendarChange, type HolidayRegion, type Shutdown } from "@/lib/programme/holidays";

/* eslint-disable @typescript-eslint/no-explicit-any */

// POST { org, region, shutdowns: [{ from, to, label }] } — the project's site
// calendar: which public holidays apply (Republic of Ireland, Northern Ireland,
// England and Wales, Scotland, or none) and its shutdown periods (e.g. the
// Christmas close). Kept in projects.programme_settings.calendar with who set
// it and when; every change is also added to calendarHistory there. Forecasts,
// working days left and men needed skip these days.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const regionLabel = (r: HolidayRegion) => REGIONS.find((x) => x.value === r)?.label ?? r;

export async function POST(request: NextRequest) {
  let body: { org?: string; region?: unknown; shutdowns?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (!CAN_SET_OWNER.has(actor.role)) {
    return NextResponse.json({ error: "Only an admin or manager can change the site calendar." }, { status: 403 });
  }

  const region = String(body.region ?? "") as HolidayRegion;
  if (!REGIONS.some((r) => r.value === region)) return NextResponse.json({ error: "Pick which public holidays apply." }, { status: 400 });

  const raw = Array.isArray(body.shutdowns) ? body.shutdowns : [];
  if (raw.length > 20) return NextResponse.json({ error: "At most 20 shutdown periods." }, { status: 400 });
  const shutdowns: Shutdown[] = [];
  for (const s of raw as any[]) {
    const from = String(s?.from ?? "");
    const to = String(s?.to ?? "");
    if (!ISO.test(from) || !ISO.test(to)) return NextResponse.json({ error: "Each shutdown needs a close date and a reopen date." }, { status: 400 });
    if (to < from) return NextResponse.json({ error: "A shutdown can't end before it starts." }, { status: 400 });
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
    if (days > 366) return NextResponse.json({ error: "A shutdown can be at most a year long." }, { status: 400 });
    shutdowns.push({ from, to, label: String(s?.label ?? "").trim().slice(0, 60) || "Site shutdown" });
  }
  shutdowns.sort((a, b) => a.from.localeCompare(b.from));

  const admin = createAdminClient();
  const project = await workspaceProject(admin, orgId);
  if (!project) return NextResponse.json({ error: "No project in this workspace." }, { status: 404 });

  // Re-read just before writing so nothing else in the settings is lost.
  const { data: fresh } = await admin.from("projects").select("programme_settings").eq("id", project.id).maybeSingle();
  const settings = { ...((fresh?.programme_settings as Record<string, any> | null) ?? {}) };
  const before = calendarFromSettings(settings);

  const changes: string[] = [];
  if (!before || before.region !== region) changes.push(`public holidays: ${regionLabel(region)}`);
  const key = (x: Shutdown) => `${x.from}|${x.to}|${x.label}`;
  const was = new Set((before?.shutdowns ?? []).map(key));
  const now = new Set(shutdowns.map(key));
  for (const s of shutdowns) if (!was.has(key(s))) changes.push(`added shutdown "${s.label}" ${s.from} to ${s.to}`);
  for (const s of before?.shutdowns ?? []) if (!now.has(key(s))) changes.push(`removed shutdown "${s.label}" ${s.from} to ${s.to}`);
  if (!changes.length) return NextResponse.json({ ok: true, unchanged: true });

  const at = new Date().toISOString();
  const by = actorLabel(actor);
  const calendar = { region, shutdowns, setBy: by, setAt: at };
  // Calendar and its append-only history row (site_calendar_changes) are saved together.
  const { error } = await admin.rpc("set_site_calendar", {
    p_org: orgId,
    p_project: project.id,
    p_calendar: calendar,
    p_summary: changes.join("; "),
    p_user: actor.userId ?? null,
    p_user_name: by,
  });
  if (error) return NextResponse.json({ error: `Couldn't save the site calendar: ${error.message}` }, { status: 500 });
  settings.calendar = calendar;
  return NextResponse.json({ ok: true, calendar: settings.calendar, change: changes.join("; ") });
}
