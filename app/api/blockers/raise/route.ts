import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace, actorLabel } from "@/lib/auth/workspace";
import { assignOwner, cleanDate, cleanEmail, cleanText, createLiveBlocker, BLOCKER_TYPES } from "@/lib/blockers/live";
import { activityInWorkspace } from "@/lib/blockers/activity-link";

const PHOTO_BUCKET = "mer-field-photos";
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

// Phone "I'm blocked": what, where, type, photo, owner (no account needed),
// needed-by date. Org and identity come from the verified session only.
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
  if (actor.role === "viewer") {
    return NextResponse.json({ error: "Your role is read-only." }, { status: 403 });
  }

  const what = cleanText(form.get("what"), 1000);
  if (!what) return NextResponse.json({ error: "Say what's blocking you." }, { status: 400 });
  const where = cleanText(form.get("where"), 120);
  const typeRaw = cleanText(form.get("type"), 60);
  const type = typeRaw && (BLOCKER_TYPES as readonly string[]).includes(typeRaw) ? typeRaw : typeRaw ? "Other" : null;
  const neededBy = cleanDate(form.get("neededBy"));
  const ownerName = cleanText(form.get("ownerName"), 120);
  const ownerCompany = cleanText(form.get("ownerCompany"), 120);
  const ownerEmailRaw = String(form.get("ownerEmail") ?? "").trim();
  const ownerEmail = cleanEmail(ownerEmailRaw);
  if (ownerEmailRaw && !ownerEmail) {
    return NextResponse.json({ error: "That owner email doesn't look right." }, { status: 400 });
  }

  const admin = createAdminClient();
  // Optional: the programme activity it holds up.
  const taskIdRaw = String(form.get("taskId") ?? "").trim();
  const activity = taskIdRaw ? await activityInWorkspace(admin, orgId, taskIdRaw) : null;
  if (taskIdRaw && !activity) return NextResponse.json({ error: "That activity isn't in this programme." }, { status: 404 });

  let photoPath: string | null = null;
  const photo = form.get("photo");
  if (photo instanceof File && photo.size > 0) {
    if (photo.size > MAX_PHOTO_BYTES) {
      return NextResponse.json({ error: "Photo is too large (8 MB max)." }, { status: 413 });
    }
    if (!/^image\//.test(photo.type || "image/jpeg")) {
      return NextResponse.json({ error: "Photo must be an image." }, { status: 400 });
    }
    photoPath = `${orgId}/blockers/${randomUUID()}.jpg`;
    const { error: upErr } = await admin.storage
      .from(PHOTO_BUCKET)
      .upload(photoPath, Buffer.from(await photo.arrayBuffer()), { contentType: "image/jpeg", upsert: false });
    if (upErr) return NextResponse.json({ error: `Photo upload failed: ${upErr.message}` }, { status: 502 });
  }

  let created: { id: string; refCode: string };
  try {
    created = await createLiveBlocker(admin, {
      orgId,
      what,
      where,
      type,
      neededBy,
      photoPath,
      source: "phone",
      programmeTaskId: activity?.id ?? null,
      raisedBy: actorLabel(actor),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }

  let emailNote = "No owner yet. It shows as \"Who owns this?\".";
  let emailed = false;
  if (ownerName) {
    try {
      const r = await assignOwner(admin, {
        orgId,
        blockerId: created.id,
        owner: { name: ownerName, company: ownerCompany, email: ownerEmail, neededBy },
        actor: actorLabel(actor),
        actorUserId: actor.userId,
      });
      emailed = r.emailed;
      emailNote = r.emailNote;
    } catch (err) {
      emailNote = `Blocker saved, but the owner wasn't: ${(err as Error).message}`;
    }
  }

  return NextResponse.json({ ok: true, blockerId: created.id, ref: created.refCode, emailed, emailNote });
}
