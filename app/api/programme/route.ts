import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { loadCompanyResolver } from "@/lib/org/companies";
import { CAN_ENTER, CAN_IMPORT, CAN_SET_OWNER, currentPlan, fetchAll, forecastFor, ownerFromRow, projectNonWorking, workspaceProject } from "@/lib/programme/server";
import { todayLondon } from "@/lib/programme/dates";

/* eslint-disable @typescript-eslint/no-explicit-any */

// GET ?org= — the workspace's programme: tasks with their latest daily progress
// entry, the subs, and the import history. Read by the web programme page and
// the phone progress screen.
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  const admin = createAdminClient();
  const project = await workspaceProject(admin, orgId);
  const base = {
    today: todayLondon(),
    canImport: CAN_IMPORT.has(actor.role),
    canEnter: CAN_ENTER.has(actor.role),
    canSetOwner: CAN_SET_OWNER.has(actor.role),
  };
  if (!project) return NextResponse.json({ ...base, project: null, settings: {}, imports: [], tasks: [] });

  try {
    const [tasks, calendars, progress, imports, linkCount, owners, notes, plans] = await Promise.all([
      fetchAll<any>((a, b) =>
        admin
          .from("programme_tasks")
          .select(
            "id, code, name, wbs_path, sub_company, calendar_id, baseline_start, baseline_finish, planned_start, planned_finish, actual_start, actual_finish, original_duration_days, remaining_duration_days, programme_pct, total_float_days, is_critical, is_milestone, planned_people, quantity, unit",
          )
          .eq("project_id", project.id)
          .is("removed_at", null)
          .order("planned_start", { ascending: true, nullsFirst: false })
          .order("code")
          .range(a, b),
      ),
      admin.from("programme_calendars").select("id, hours_per_day").eq("project_id", project.id),
      fetchAll<any>((a, b) =>
        admin
          .from("task_progress")
          .select("task_id, entry_date, pct_complete, qty_done, people, hours_each, entered_by_name, created_at")
          .eq("project_id", project.id)
          .order("entry_date", { ascending: false })
          .order("created_at", { ascending: false })
          .range(a, b),
      ),
      admin
        .from("programme_imports")
        .select("id, source, file_name, data_date, imported_by_name, task_count, new_count, updated_count, removed_count, link_count, baseline_reset, created_at")
        .eq("project_id", project.id)
        .order("created_at", { ascending: false })
        .limit(10),
      admin.from("programme_links").select("id", { count: "exact", head: true }).eq("project_id", project.id),
      fetchAll<any>((a, b) =>
        admin
          .from("programme_task_owners")
          .select("task_id, accountable_name, accountable_email, company, set_by_name, created_at, batch_label")
          .eq("project_id", project.id)
          .order("created_at", { ascending: false })
          .range(a, b),
      ),
      fetchAll<any>((a, b) =>
        admin.from("site_notes").select("task_id").eq("org_id", orgId).not("task_id", "is", null).range(a, b),
      ),
      fetchAll<any>((a, b) =>
        admin
          .from("programme_task_plans")
          .select("task_id, planned_qty, unit, set_by_name, created_at")
          .eq("project_id", project.id)
          .order("created_at", { ascending: false })
          .range(a, b),
      ),
    ]);
    const planOf = new Map<string, any>();
    for (const p of plans) if (!planOf.has(p.task_id)) planOf.set(p.task_id, p);
    const today = base.today;
    const off = projectNonWorking(project.programme_settings, today);
    // Per-company views use the company each owner belongs to now (after name corrections).
    const companies = await loadCompanyResolver(admin, orgId);
    const { data: calRows } = await admin
      .from("site_calendar_changes")
      .select("summary, changed_by_name, created_at")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(200);
    const calHistory = (calRows ?? []).map((r: any) => ({ at: r.created_at, by: r.changed_by_name, summary: r.summary }));
    const oldHistory = Array.isArray((project.programme_settings as any)?.calendarHistory) ? (project.programme_settings as any).calendarHistory : [];
    // Slice 3: open hold-ups and the Red / Yellow / Green tag per activity.
    const [blkR, tagR] = await Promise.all([
      admin
        .from("blockers")
        .select("programme_task_id, state, status, kind, needed_by")
        .eq("org_id", orgId)
        .not("programme_task_id", "is", null)
        .limit(5000),
      admin.from("asset_tags").select("programme_task_id, tag, status").eq("org_id", orgId).not("programme_task_id", "is", null).limit(5000),
    ]);
    if (blkR.error) return NextResponse.json({ error: `Couldn't load hold-ups: ${blkR.error.message}` }, { status: 500 });
    if (tagR.error) return NextResponse.json({ error: `Couldn't load tags: ${tagR.error.message}` }, { status: 500 });
    const holdUpsOf = new Map<string, { open: number; overdue: number }>();
    for (const b of (blkR.data ?? []) as any[]) {
      if (b.kind === "held_up" || b.state === "closed" || b.status === "closed" || b.status === "resolved") continue;
      const h = holdUpsOf.get(b.programme_task_id) ?? { open: 0, overdue: 0 };
      h.open++;
      if (b.needed_by && String(b.needed_by).slice(0, 10) < today) h.overdue++;
      holdUpsOf.set(b.programme_task_id, h);
    }
    const tagOf = new Map<string, { tag: string; status: string }>();
    for (const g of (tagR.data ?? []) as any[]) tagOf.set(g.programme_task_id, { tag: g.tag, status: g.status });
    const ownerOf = new Map<string, any>();
    for (const o of owners) if (!ownerOf.has(o.task_id)) ownerOf.set(o.task_id, o);
    const noteCount = new Map<string, number>();
    for (const n of notes) noteCount.set(n.task_id, (noteCount.get(n.task_id) ?? 0) + 1);

    const hpd = new Map<string, number>((calendars.data ?? []).map((c: any) => [c.id, Number(c.hours_per_day)]));
    const latest = new Map<string, any>();
    const entries = new Map<string, number>();
    const rowsOf = new Map<string, any[]>();
    for (const p of progress) {
      if (!latest.has(p.task_id)) latest.set(p.task_id, p);
      entries.set(p.task_id, (entries.get(p.task_id) ?? 0) + 1);
      const list = rowsOf.get(p.task_id) ?? [];
      list.push(p);
      rowsOf.set(p.task_id, list);
    }
    // Per-company grouping uses the accountable company set per activity
    // (owner.company), worked out by the pages — never this import label.
    const out = tasks.map((t) => {
      const last = latest.get(t.id);
      const sub = t.sub_company ?? null;
      const plan = currentPlan(t, planOf.get(t.id) ?? null);
      const forecast = forecastFor(t, plan, rowsOf.get(t.id) ?? [], today, off);
      return {
        id: t.id,
        code: t.code,
        name: t.name,
        wbs: t.wbs_path,
        sub,
        baselineStart: t.baseline_start,
        baselineFinish: t.baseline_finish,
        plannedStart: t.planned_start,
        plannedFinish: t.planned_finish,
        actualStart: t.actual_start,
        actualFinish: t.actual_finish,
        durationDays: t.original_duration_days === null ? null : Number(t.original_duration_days),
        remainingDays: t.remaining_duration_days === null ? null : Number(t.remaining_duration_days),
        programmePct: t.programme_pct === null ? null : Number(t.programme_pct),
        floatDays: t.total_float_days === null ? null : Number(t.total_float_days),
        isCritical: t.is_critical,
        isMilestone: t.is_milestone,
        plannedPeople: t.planned_people === null ? null : Number(t.planned_people),
        hoursPerDay: (t.calendar_id && hpd.get(t.calendar_id)) || 8,
        entries: entries.get(t.id) ?? 0,
        owner: ownerOf.has(t.id) ? ownerFromRow(ownerOf.get(t.id), companies) : null,
        noteCount: noteCount.get(t.id) ?? 0,
        holdUps: holdUpsOf.get(t.id) ?? { open: 0, overdue: 0 },
        tag: tagOf.get(t.id) ?? null,
        plan,
        forecast,
        last: last
          ? {
              date: last.entry_date,
              pct: last.pct_complete === null ? null : Number(last.pct_complete),
              qty: last.qty_done === null ? null : Number(last.qty_done),
              people: Number(last.people),
              hoursEach: Number(last.hours_each),
              by: last.entered_by_name,
              at: last.created_at,
            }
          : null,
      };
    });

    return NextResponse.json({
      ...base,
      project: { id: project.id, name: project.name },
      // Calendar history comes from the append-only site_calendar_changes table;
      // older entries kept in the settings are shown after it.
      settings: { ...(project.programme_settings ?? {}), calendarHistory: [...calHistory, ...oldHistory] },
      imports: imports.data ?? [],
      linkCount: linkCount.count ?? 0,
      tasks: out,
    });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't load the programme: ${(e as Error).message}` }, { status: 500 });
  }
}
