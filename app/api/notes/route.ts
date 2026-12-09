import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { cleanText } from "@/lib/blockers/live";
import { classify } from "@/lib/site-inbox/parse";
import { workspaceTask } from "@/lib/programme/server";

const PHOTO_BUCKET = "mer-field-photos";
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

// POST (multipart) — a daily note from the phone: text, voice (already turned
// into text on the phone) or a photo, with the area/asset picked from a list.
// Saved with the time and the author's name; site_notes is append-only, so it
// can't be edited afterwards. If it reads like a delay / issue / missing item /
// reopened, the response says so and the phone offers "Make this a blocker?".
export async function POST(request: NextRequest) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const ws = await resolveWorkspace(request, String(form.get("org") ?? ""));
  if ("error" in ws) return NextResponse.json({ error: ws.error }, { status: ws.status });
  const { actor, orgId } = ws;
  if (actor.role === "viewer") return NextResponse.json({ error: "Your role is read-only." }, { status: 403 });

  const body = cleanText(form.get("body"), 4000) ?? "";
  const inputRaw = String(form.get("input") ?? "text");
  const area = cleanText(form.get("area"), 120);
  const photo = form.get("photo");
  const hasPhoto = photo instanceof File && photo.size > 0;
  if (!body && !hasPhoto) return NextResponse.json({ error: "Add some text, a voice note or a photo." }, { status: 400 });
  const input = inputRaw === "voice" || inputRaw === "photo" ? inputRaw : "text";

  const admin = createAdminClient();

  let photoPath: string | null = null;
  if (hasPhoto) {
    const file = photo as File;
    if (file.size > MAX_PHOTO_BYTES) return NextResponse.json({ error: "Photo is too large (8 MB max)." }, { status: 413 });
    if (!/^image\//.test(file.type || "image/jpeg")) return NextResponse.json({ error: "Photo must be an image." }, { status: 400 });
    photoPath = `${orgId}/notes/${randomUUID()}.jpg`;
    const { error: upErr } = await admin.storage
      .from(PHOTO_BUCKET)
      .upload(photoPath, Buffer.from(await file.arrayBuffer()), { contentType: "image/jpeg", upsert: false });
    if (upErr) return NextResponse.json({ error: `Photo upload failed: ${upErr.message}` }, { status: 502 });
  }

  const verdict = body ? classify(body, null) : { kind: "progress" as const, reason: null };
  const { data: project } = await admin
    .from("projects")
    .select("id")
    .eq("org_id", orgId)
    .order("created_at")
    .limit(1)
    .maybeSingle<{ id: string }>();

  // Which activity the note is about (optional: empty = the whole day).
  const taskIdRaw = String(form.get("taskId") ?? "").trim();
  let task: { id: string; code: string; name: string } | null = null;
  if (taskIdRaw) {
    task = project ? await workspaceTask(admin, project.id, taskIdRaw) : null;
    if (!task) return NextResponse.json({ error: "That activity isn't in this workspace's programme." }, { status: 400 });
  }

  const { data: note, error } = await admin
    .from("site_notes")
    .insert({
      org_id: orgId,
      project_id: project?.id ?? null,
      author_user_id: actor.userId,
      author_name: actorLabel(actor),
      body,
      input,
      area,
      photo_path: photoPath,
      flagged_reason: verdict.kind === "blocker" ? verdict.reason : null,
      task_id: task?.id ?? null,
    })
    .select("id, created_at")
    .single<{ id: string; created_at: string }>();
  if (error || !note) return NextResponse.json({ error: `Couldn't save the note: ${error?.message ?? "unknown"}` }, { status: 500 });

  return NextResponse.json({
    ok: true,
    noteId: note.id,
    savedAt: note.created_at,
    author: actorLabel(actor),
    flagged: verdict.kind === "blocker" ? verdict.reason : null,
    activity: task ? { id: task.id, code: task.code, name: task.name } : null,
  });
}
