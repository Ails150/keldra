import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { CAN_ENTER, currentPlan } from "@/lib/programme/server";
import { addDays, todayLondon } from "@/lib/programme/dates";

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST { org?, taskId, qty | pct, people, hoursEach, date? } — the daily phone
// entry for one programme task: the quantity done that day when the activity
// has a planned quantity, otherwise its % complete. task_progress is
// append-only: a correction is a new entry, and every entry keeps who made it
// and when.
export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body?.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  if (!CAN_ENTER.has(ws.actor.role)) return NextResponse.json({ error: "Your role is read-only." }, { status: 403 });

  const taskId = String(body?.taskId ?? "");
  if (!UUID.test(taskId)) return NextResponse.json({ error: "Pick a task." }, { status: 400 });
  const people = Number(body?.people);
  const hoursEach = Number(body?.hoursEach);
  if (!Number.isFinite(people) || people < 0 || people > 1000) return NextResponse.json({ error: "People must be 0 to 1,000." }, { status: 400 });
  if (!Number.isFinite(hoursEach) || hoursEach < 0 || hoursEach > 24) return NextResponse.json({ error: "Hours must be 0 to 24." }, { status: 400 });
  if (people > 0 && hoursEach === 0) return NextResponse.json({ error: "Add the hours worked." }, { status: 400 });

  const today = todayLondon();
  const date = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : today;
  if (date > today) return NextResponse.json({ error: "That date is in the future." }, { status: 400 });
  if (date < addDays(today, -7)) return NextResponse.json({ error: "Entries can be back-dated up to 7 days." }, { status: 400 });

  const admin = createAdminClient();
  const { data: task } = await admin
    .from("programme_tasks")
    .select("id, project_id, code, quantity, unit")
    .eq("id", taskId)
    .eq("org_id", ws.orgId)
    .is("removed_at", null)
    .maybeSingle<{ id: string; project_id: string; code: string; quantity: number | null; unit: string | null }>();
  if (!task) return NextResponse.json({ error: "That task isn't in this workspace's programme." }, { status: 404 });

  // Quantity when the activity has a planned quantity; % complete only when it hasn't.
  const { data: planRow } = await admin
    .from("programme_task_plans")
    .select("planned_qty, unit, set_by_name, created_at")
    .eq("task_id", task.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const plan = currentPlan(task, planRow ?? null);
  let qty: number | null = null;
  let pct: number | null = null;
  if (plan) {
    qty = Number(body?.qty);
    if (body?.qty === undefined || body?.qty === null || body?.qty === "" || !Number.isFinite(qty) || qty < 0 || qty > 1e9) {
      return NextResponse.json({ error: `Add the quantity done today, in ${plan.unit}.` }, { status: 400 });
    }
    qty = Math.round(qty * 1000) / 1000;
  } else {
    pct = Number(body?.pct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return NextResponse.json({ error: "% complete must be 0 to 100." }, { status: 400 });
    pct = Math.round(pct * 10) / 10;
  }

  const { data, error } = await admin
    .from("task_progress")
    .insert({
      org_id: ws.orgId,
      project_id: task.project_id,
      task_id: task.id,
      entry_date: date,
      pct_complete: pct,
      qty_done: qty,
      people: Math.round(people * 10) / 10,
      hours_each: Math.round(hoursEach * 10) / 10,
      entered_by: ws.actor.userId,
      entered_by_name: actorLabel(ws.actor),
    })
    .select("id, entry_date, pct_complete, qty_done, people, hours_each, entered_by_name, created_at")
    .single<any>();
  if (error || !data) return NextResponse.json({ error: `Couldn't save: ${error?.message ?? "unknown"}` }, { status: 500 });

  return NextResponse.json({
    ok: true,
    entry: {
      date: data.entry_date,
      pct: data.pct_complete === null ? null : Number(data.pct_complete),
      qty: data.qty_done === null ? null : Number(data.qty_done),
      people: Number(data.people),
      hoursEach: Number(data.hours_each),
      by: data.entered_by_name,
      at: data.created_at,
    },
  });
}
