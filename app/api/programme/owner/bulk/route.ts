import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";
import { CAN_SET_OWNER, fetchAll, workspaceProject } from "@/lib/programme/server";

/* eslint-disable @typescript-eslint/no-explicit-any */

// POST { org, taskIds[], name, company, email?, scope } — set the accountable
// person and company on many activities at once (a WBS group or a filtered
// list). Each activity still gets its OWN append-only owner row with who set
// it and when; the rows share a batch_id and batch_label (what was picked).
// Activities that already have exactly this owner are skipped. All rows are
// written in a single insert, so the bulk change is saved whole or not at all.

const MAX_TASKS = 5000;

export async function POST(request: NextRequest) {
  let body: { org?: string; taskIds?: unknown; name?: unknown; company?: unknown; email?: unknown; scope?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (!CAN_SET_OWNER.has(actor.role)) {
    return NextResponse.json({ error: "Only an admin or manager can set activity owners." }, { status: 403 });
  }

  const name = cleanText(body.name, 120);
  const company = cleanText(body.company, 120);
  const emailRaw = cleanText(body.email, 200);
  const scope = cleanText(body.scope, 300) || "Selected activities";
  if (!name) return NextResponse.json({ error: "Add the accountable person's name." }, { status: 400 });
  if (!company) return NextResponse.json({ error: "Add the company doing the work." }, { status: 400 });
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "That email address doesn't look right." }, { status: 400 });
  }

  const ids = Array.isArray(body.taskIds)
    ? [...new Set(body.taskIds.map((x) => String(x)).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))]
    : [];
  if (!ids.length) return NextResponse.json({ error: "No activities picked." }, { status: 400 });
  if (ids.length > MAX_TASKS) {
    return NextResponse.json({ error: `Pick at most ${MAX_TASKS} activities at once.` }, { status: 400 });
  }

  const admin = createAdminClient();
  const project = await workspaceProject(admin, orgId);
  if (!project) return NextResponse.json({ error: "No project in this workspace." }, { status: 404 });

  try {
    // Every id must be a live activity in this workspace's project.
    const wanted = new Set(ids);
    const valid = (
      await fetchAll<any>((a, b) =>
        admin.from("programme_tasks").select("id").eq("project_id", project.id).is("removed_at", null).range(a, b),
      )
    )
      .map((t) => t.id as string)
      .filter((id) => wanted.has(id));
    if (valid.length !== ids.length) {
      return NextResponse.json(
        { error: `${ids.length - valid.length} of the picked activities aren't in this programme any more. Reload and try again.` },
        { status: 409 },
      );
    }

    // Current owner per activity = newest row.
    const rows = await fetchAll<any>((a, b) =>
      admin
        .from("programme_task_owners")
        .select("task_id, accountable_name, accountable_email, company")
        .eq("project_id", project.id)
        .order("created_at", { ascending: false })
        .range(a, b),
    );
    const current = new Map<string, any>();
    for (const r of rows) if (!current.has(r.task_id)) current.set(r.task_id, r);

    const toSet = valid.filter((id) => {
      const c = current.get(id);
      return !(c && c.accountable_name === name && c.company === company && (c.accountable_email ?? null) === email);
    });
    const changed = toSet.filter((id) => current.has(id)).length;
    if (!toSet.length) {
      return NextResponse.json({ ok: true, set: 0, changed: 0, skipped: valid.length, batchId: null });
    }

    const batchId = randomUUID();
    const setBy = actorLabel(actor);
    const { error } = await admin.from("programme_task_owners").insert(
      toSet.map((taskId) => ({
        org_id: orgId,
        project_id: project.id,
        task_id: taskId,
        accountable_name: name,
        accountable_email: email,
        company,
        set_by_user: actor.userId,
        set_by_name: setBy,
        batch_id: batchId,
        batch_label: scope,
      })),
    );
    if (error) return NextResponse.json({ error: `Couldn't save the owners: ${error.message}` }, { status: 500 });
    return NextResponse.json({ ok: true, set: toSet.length, changed, skipped: valid.length - toSet.length, batchId });
  } catch (e) {
    return NextResponse.json({ error: `Couldn't save the owners: ${(e as Error).message}` }, { status: 500 });
  }
}
