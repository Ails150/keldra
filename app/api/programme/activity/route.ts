import { listHeldUp } from "@/lib/blockers/held-up";
import { loadActivityTag, unlinkedTags } from "@/lib/assets/activity-tag";
import { canWrite } from "@/lib/auth/profile";
import { loadCompanyResolver } from "@/lib/org/companies";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { CAN_ENTER, CAN_SET_OWNER, currentPlan, forecastFor, ownerFromRow, projectNonWorking, workspaceProject } from "@/lib/programme/server";
import { todayLondon } from "@/lib/programme/dates";

/* eslint-disable @typescript-eslint/no-explicit-any */

// GET ?org=&id= — one programme activity for the phone activity screen: its
// dates, the accountable person and company (with every earlier change), the
// notes attached to it, and its daily progress entries.
export async function GET(request: NextRequest) {
  const ws = await resolveWorkspace(request, request.nextUrl.searchParams.get("org"));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Activity not found." }, { status: 404 });

  const admin = createAdminClient();
  const project = await workspaceProject(admin, orgId);
  if (!project) return NextResponse.json({ error: "No project in this workspace." }, { status: 404 });

  const { data: t } = await admin
    .from("programme_tasks")
    .select(
      "id, code, name, wbs_path, sub_company, baseline_start, baseline_finish, planned_start, planned_finish, actual_start, actual_finish, programme_pct, is_critical, is_milestone, removed_at, quantity, unit",
    )
    .eq("id", id)
    .eq("project_id", project.id)
    .maybeSingle<any>();
  if (!t) return NextResponse.json({ error: "Activity not found in this programme." }, { status: 404 });

  const [owners, notes, progress, plans] = await Promise.all([
    admin
      .from("programme_task_owners")
      .select("accountable_name, accountable_email, company, set_by_name, created_at, batch_label")
      .eq("task_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("site_notes")
      .select("id, author_name, body, input, area, photo_path, flagged_reason, created_at")
      .eq("org_id", orgId)
      .eq("task_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    admin
      .from("task_progress")
      .select("entry_date, pct_complete, qty_done, people, hours_each, entered_by_name, created_at")
      .eq("task_id", id)
      .order("created_at", { ascending: false })
      .limit(2000),
    admin
      .from("programme_task_plans")
      .select("planned_qty, unit, set_by_name, created_at")
      .eq("task_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  if (progress.error) return NextResponse.json({ error: `Couldn't load progress: ${progress.error.message}` }, { status: 500 });
  if (plans.error) return NextResponse.json({ error: `Couldn't load the planned quantity: ${plans.error.message}` }, { status: 500 });
  const today = todayLondon();
  const planRows = (plans.data ?? []) as any[];
  const plan = currentPlan(t, planRows[0] ?? null);
  const forecast = forecastFor(t, plan, (progress.data ?? []) as any[], today, projectNonWorking(project.programme_settings, today));
  if (owners.error) return NextResponse.json({ error: `Couldn't load the owner: ${owners.error.message}` }, { status: 500 });
  if (notes.error) return NextResponse.json({ error: `Couldn't load the notes: ${notes.error.message}` }, { status: 500 });

  const noteRows = (notes.data ?? []) as any[];
  const promoted = new Map<string, string>();
  if (noteRows.length) {
    const { data: bl } = await admin
      .from("blockers")
      .select("id, ref_code, source_note_id")
      .eq("org_id", orgId)
      .in("source_note_id", noteRows.map((n) => n.id));
    for (const b of (bl ?? []) as any[]) promoted.set(b.source_note_id, b.ref_code ?? b.id);
  }
  const paths = noteRows.map((n) => n.photo_path).filter(Boolean) as string[];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await admin.storage.from("mer-field-photos").createSignedUrls(paths, 3600);
    for (const x of signed ?? []) if (x.path && x.signedUrl) urls.set(x.path, x.signedUrl);
  }

  const companies = await loadCompanyResolver(admin, orgId);
  const history = (owners.data ?? []).map((r) => ownerFromRow(r, companies));
  // "Held us up" records on this activity (read-only, newest day first).
  const heldUp = (await listHeldUp(admin, orgId, { resolver: companies })).filter((r) => r.task?.id === t.id);
  // Slice 3: open blockers on this activity, and its Red / Yellow / Green tag.
  const { data: blk, error: blkErr } = await admin
    .from("blockers")
    .select("id, ref_code, title, description, current_owner, current_owner_org, needed_by, state, status, kind, raised_date")
    .eq("org_id", orgId)
    .eq("programme_task_id", t.id)
    .order("raised_date", { ascending: false })
    .limit(200);
  if (blkErr) return NextResponse.json({ error: `Couldn't load the hold-ups: ${blkErr.message}` }, { status: 500 });
  const holdUps = ((blk ?? []) as any[])
    .filter((b) => b.kind !== "held_up" && b.state !== "closed" && b.status !== "closed" && b.status !== "resolved")
    .map((b) => ({
      id: b.id,
      ref: b.ref_code ?? null,
      what: String(b.description || b.title || "Blocker"),
      owner: b.current_owner ?? null,
      company: b.current_owner_org ? companies.name(b.current_owner_org) : null,
      neededBy: b.needed_by ? String(b.needed_by).slice(0, 10) : null,
      overdue: !!b.needed_by && String(b.needed_by).slice(0, 10) < today,
      escalated: b.state === "escalated",
    }));
  const [tag, freeTags] = await Promise.all([loadActivityTag(admin, orgId, t.id), unlinkedTags(admin, orgId)]);
  return NextResponse.json({
    today,
    plan,
    planHistory: planRows.map((r) => ({ qty: Number(r.planned_qty), unit: r.unit, setBy: r.set_by_name, at: r.created_at })),
    programmeQty: t.quantity === null ? null : { qty: Number(t.quantity), unit: t.unit ?? null },
    forecast,
    heldUp,
    holdUps,
    tag,
    freeTags,
    canTag: canWrite(actor.role),
    canSetOwner: CAN_SET_OWNER.has(actor.role),
    canEnter: CAN_ENTER.has(actor.role),
    activity: {
      id: t.id,
      code: t.code,
      name: t.name,
      wbs: t.wbs_path,
      sub: t.sub_company,
      baselineStart: t.baseline_start,
      baselineFinish: t.baseline_finish,
      plannedStart: t.planned_start,
      plannedFinish: t.planned_finish,
      actualStart: t.actual_start,
      actualFinish: t.actual_finish,
      programmePct: t.programme_pct === null ? null : Number(t.programme_pct),
      isCritical: t.is_critical,
      isMilestone: t.is_milestone,
      removed: !!t.removed_at,
    },
    owner: history[0] ?? null,
    ownerHistory: history,
    notes: noteRows.map((n) => ({
      id: n.id,
      at: n.created_at,
      author: n.author_name,
      body: n.body || "(photo)",
      input: n.input,
      area: n.area,
      flagged: n.flagged_reason,
      blocker: promoted.get(n.id) ?? null,
      photoUrl: n.photo_path ? urls.get(n.photo_path) ?? null : null,
    })),
    progress: ((progress.data ?? []) as any[]).map((p) => ({
      date: p.entry_date,
      pct: p.pct_complete === null ? null : Number(p.pct_complete),
      qty: p.qty_done === null ? null : Number(p.qty_done),
      people: Number(p.people),
      hoursEach: Number(p.hours_each),
      by: p.entered_by_name,
      at: p.created_at,
    })),
  });
}
