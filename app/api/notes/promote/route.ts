import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { createLiveBlocker } from "@/lib/blockers/live";

// POST { noteId } — "Make this a blocker?": one tap turns a note into an
// unowned blocker (then "Who owns this?"). The note itself is never changed;
// the blocker points back at it (blockers.source_note_id, one per note).
export async function POST(request: NextRequest) {
  let body: { org?: string; noteId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, body.org);
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (actor.role === "viewer") return NextResponse.json({ error: "Your role is read-only." }, { status: 403 });

  const admin = createAdminClient();
  const { data: note } = await admin
    .from("site_notes")
    .select("id, body, area, photo_path, author_name, flagged_reason, created_at, task_id")
    .eq("id", String(body.noteId ?? ""))
    .eq("org_id", orgId)
    .maybeSingle<{
      id: string;
      body: string;
      area: string | null;
      photo_path: string | null;
      author_name: string;
      flagged_reason: string | null;
      created_at: string;
      task_id: string | null;
    }>();
  if (!note) return NextResponse.json({ error: "Note not found in this workspace." }, { status: 404 });

  // Already a blocker? Return that one rather than making a second.
  const { data: existing } = await admin
    .from("blockers")
    .select("id")
    .eq("org_id", orgId)
    .eq("source_note_id", note.id)
    .maybeSingle<{ id: string }>();
  if (existing) return NextResponse.json({ ok: true, blockerId: existing.id, existed: true });

  try {
    const b = await createLiveBlocker(admin, {
      orgId,
      what: note.body || "Photo note (see photo)",
      where: note.area,
      photoPath: note.photo_path,
      source: "note",
      sourceNoteId: note.id,
      // A blocker made from a note on an activity holds up that activity.
      programmeTaskId: note.task_id,
      raisedBy: note.author_name,
      eventPayload: { note_id: note.id, note_at: note.created_at, reason: note.flagged_reason, promoted_by: actor.userId },
    });
    return NextResponse.json({ ok: true, blockerId: b.id, ref: b.refCode });
  } catch (err) {
    // Lost a race with a second tap: the unique index refused it. Return the winner.
    const { data: raced } = await admin
      .from("blockers")
      .select("id")
      .eq("org_id", orgId)
      .eq("source_note_id", note.id)
      .maybeSingle<{ id: string }>();
    if (raced) return NextResponse.json({ ok: true, blockerId: raced.id, existed: true });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
