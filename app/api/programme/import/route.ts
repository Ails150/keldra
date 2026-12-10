import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { CAN_IMPORT, workspaceProject } from "@/lib/programme/server";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_TASKS = 20000;
const MAX_LINKS = 60000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
const date = (v: unknown): string | null => (typeof v === "string" && DATE.test(v) ? v : null);
const numb = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null;

// POST { org?, payload, subRule, excelMapping? } — an org admin loads the
// programme (parsed in the browser from P6 XER, Excel or PDF) into their own
// workspace. One transaction: tasks are matched by activity ID, so re-imports
// update dates and keep the daily progress already recorded against them.
export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body?.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  if (!CAN_IMPORT.has(ws.actor.role)) {
    return NextResponse.json({ error: "Only an org admin can load the programme." }, { status: 403 });
  }
  const p = body?.payload;
  if (!p || !Array.isArray(p.tasks) || p.tasks.length === 0) {
    return NextResponse.json({ error: "The programme has no activities." }, { status: 400 });
  }
  if (p.tasks.length > MAX_TASKS) return NextResponse.json({ error: `Too many activities (${MAX_TASKS} max).` }, { status: 413 });
  if (!["xer", "excel", "pdf"].includes(p.source)) return NextResponse.json({ error: "Unknown programme type." }, { status: 400 });

  const admin = createAdminClient();
  const project = await workspaceProject(admin, ws.orgId);
  if (!project) return NextResponse.json({ error: "Create your project first." }, { status: 409 });

  const calendars = (Array.isArray(p.calendars) ? p.calendars : []).slice(0, 200).map((c: any) => ({
    extId: str(c?.extId, 80),
    name: str(c?.name, 120),
    workDays: Array.isArray(c?.workDays) ? [...new Set(c.workDays.filter((d: any) => Number.isInteger(d) && d >= 0 && d <= 6))] : [1, 2, 3, 4, 5],
    hoursPerDay: numb(c?.hoursPerDay, 0.5, 24) ?? 8,
    holidays: Array.isArray(c?.holidays) ? c.holidays.map(date).filter(Boolean).slice(0, 2000) : [],
  })).filter((c: any) => c.extId);

  const tasks = p.tasks.map((t: any) => {
    const codes: Record<string, string> = {};
    if (t?.activityCodes && typeof t.activityCodes === "object") {
      for (const [k, v] of Object.entries(t.activityCodes).slice(0, 20)) {
        const kk = str(k, 60);
        const vv = str(v, 120);
        if (kk && vv) codes[kk] = vv;
      }
    }
    return {
      code: str(t?.code, 80),
      name: str(t?.name, 300),
      wbsPath: str(t?.wbsPath, 300),
      subCompany: str(t?.subCompany, 120),
      calendarExt: str(t?.calendarExt, 80),
      plannedStart: date(t?.plannedStart),
      plannedFinish: date(t?.plannedFinish),
      baselineStart: date(t?.baselineStart),
      baselineFinish: date(t?.baselineFinish),
      actualStart: date(t?.actualStart),
      actualFinish: date(t?.actualFinish),
      originalDurationDays: numb(t?.originalDurationDays, 0, 10000),
      remainingDurationDays: numb(t?.remainingDurationDays, 0, 10000),
      programmePct: numb(t?.programmePct, 0, 100),
      totalFloatDays: numb(t?.totalFloatDays, -10000, 10000),
      isCritical: t?.isCritical === true,
      isMilestone: t?.isMilestone === true,
      plannedPeople: numb(t?.plannedPeople, 0, 1000),
      plannedHours: numb(t?.plannedHours, 0, 10000000),
      quantity: numb(t?.quantity, 0, 1e9),
      unit: str(t?.unit, 20),
      activityCodes: codes,
    };
  }).filter((t: any) => t.code);
  if (!tasks.length) return NextResponse.json({ error: "No activity has an activity ID." }, { status: 400 });

  const links = (Array.isArray(p.links) ? p.links : []).slice(0, MAX_LINKS).map((l: any) => ({
    pred: str(l?.pred, 80),
    succ: str(l?.succ, 80),
    type: ["FS", "SS", "FF", "SF"].includes(l?.type) ? l.type : "FS",
    lagDays: numb(l?.lagDays, -1000, 1000) ?? 0,
  })).filter((l: any) => l.pred && l.succ && l.pred !== l.succ);

  const payload = {
    source: p.source,
    fileName: str(p.fileName, 200),
    dataDate: date(p.dataDate),
    resetBaseline: p.resetBaseline === true,
    hasBaseline: p.hasBaseline === true,
    calendars,
    tasks,
    links,
  };

  const { data, error } = await admin.rpc("import_programme", {
    p_org: ws.orgId,
    p_project: project.id,
    p_payload: payload,
    p_user: ws.actor.userId,
    p_user_name: actorLabel(ws.actor),
  });
  if (error) return NextResponse.json({ error: `Import failed: ${error.message}` }, { status: 500 });

  // Remember how the sub was found (and the Excel columns) for the next import.
  const rule = body?.subRule;
  // Re-read the settings just before writing, so a site calendar changed while
  // the import ran isn't lost.
  const { data: fresh } = await admin.from("projects").select("programme_settings").eq("id", project.id).maybeSingle();
  const settings = { ...((fresh?.programme_settings as Record<string, unknown> | null) ?? project.programme_settings ?? {}) } as Record<string, unknown>;
  if (rule && typeof rule === "object" && typeof rule.kind === "string") settings.subRule = rule;
  if (p.source === "excel" && body?.excelMapping && typeof body.excelMapping === "object") settings.excelMapping = body.excelMapping;
  settings.lastSource = p.source;
  await admin.from("projects").update({ programme_settings: settings }).eq("id", project.id).eq("org_id", ws.orgId);

  return NextResponse.json({ ok: true, result: data });
}
