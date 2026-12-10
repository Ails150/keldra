import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { appendBlockerEvent } from "@/lib/blockers/events";
import { workspaceProject, workspaceTask } from "@/lib/programme/server";

type Admin = ReturnType<typeof createAdminClient>;

// Which programme activity a blocker holds up. The blocker row holds the
// current link; every link, change and unlink is an event in the blocker's
// hash-chained history (blocker_events), with who and when.

/** The activity, if it is a live activity in this workspace's programme. */
export async function activityInWorkspace(admin: Admin, orgId: string, taskId: string | null | undefined) {
  if (!taskId) return null;
  const project = await workspaceProject(admin, orgId);
  if (!project) return null;
  return workspaceTask(admin, project.id, taskId);
}

export async function linkBlockerToActivity(
  admin: Admin,
  opts: { orgId: string; blockerId: string; taskId: string | null; actor: string },
): Promise<{ ok: true; activity: { id: string; code: string; name: string } | null } | { ok: false; status: number; error: string }> {
  const { data: blk } = await admin
    .from("blockers")
    .select("id, kind, programme_task_id")
    .eq("id", opts.blockerId)
    .eq("org_id", opts.orgId)
    .maybeSingle<{ id: string; kind: string; programme_task_id: string | null }>();
  if (!blk) return { ok: false, status: 404, error: "Blocker not found in this workspace." };
  if (blk.kind === "held_up") return { ok: false, status: 409, error: "A \"held us up\" record can't be changed. Its activity was set when it was saved." };

  const activity = opts.taskId ? await activityInWorkspace(admin, opts.orgId, opts.taskId) : null;
  if (opts.taskId && !activity) return { ok: false, status: 404, error: "That activity isn't in this programme." };
  if ((blk.programme_task_id ?? null) === (activity?.id ?? null)) return { ok: true, activity };

  const before = blk.programme_task_id ? await activityInWorkspace(admin, opts.orgId, blk.programme_task_id) : null;
  const { error } = await admin
    .from("blockers")
    .update({ programme_task_id: activity?.id ?? null })
    .eq("id", blk.id)
    .eq("org_id", opts.orgId);
  if (error) return { ok: false, status: 500, error: `Couldn't link it: ${error.message}` };

  await appendBlockerEvent(admin, {
    blockerId: blk.id,
    orgId: opts.orgId,
    eventType: activity ? "activity_linked" : "activity_unlinked",
    actor: opts.actor,
    payload: {
      from: before ? { id: before.id, code: before.code, name: before.name } : blk.programme_task_id ? { id: blk.programme_task_id } : null,
      to: activity ? { id: activity.id, code: activity.code, name: activity.name } : null,
    },
  });
  return { ok: true, activity };
}
