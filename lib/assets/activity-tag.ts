import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { appendAssetTagEvent } from "./tag-events";
import { RYG_TEMPLATE, type ChecklistItem, type Tag } from "./checklist";
import { computeAssetStatus } from "./tag-engine";
import { activityInWorkspace } from "@/lib/blockers/activity-link";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// Red / Yellow / Green tags on programme activities. Reuses the existing tag
// ladder (asset_tags, strict Red → Yellow → Green with a checklist) and its
// hash-chained history (asset_tag_events). One tag per activity; the tag's
// asset ID is the activity ID. Checklist items are owned by the activity's
// accountable company, not the demo names in the template.

export type ActivityTag = {
  assetId: string;
  tag: Tag;
  status: string;
  owner: string | null;
  ownerOrg: string | null;
  targetDate: string | null;
  achievedDate: string | null;
  checklist: ChecklistItem[];
  history: { seq: number; type: string; by: string | null; at: string; what: string | null }[];
};

export function checklistFor(tag: Tag, owner: string): ChecklistItem[] {
  if (tag === "green") return [];
  return RYG_TEMPLATE[tag].map((it) => ({ label: it.label, owner, status: "outstanding" as const }));
}

async function currentOwner(admin: Admin, taskId: string) {
  const { data } = await admin
    .from("programme_task_owners")
    .select("accountable_name, company")
    .eq("task_id", taskId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ accountable_name: string; company: string }>();
  return data ?? null;
}

async function openBlockerOnActivity(admin: Admin, orgId: string, taskId: string) {
  const { data } = await admin
    .from("blockers")
    .select("id, state, status, kind")
    .eq("org_id", orgId)
    .eq("programme_task_id", taskId)
    .limit(200);
  return ((data ?? []) as any[]).some((b) => b.kind !== "held_up" && b.state !== "closed" && b.status !== "closed" && b.status !== "resolved");
}

export async function loadActivityTag(admin: Admin, orgId: string, taskId: string): Promise<ActivityTag | null> {
  const { data: row } = await admin
    .from("asset_tags")
    .select("asset_id, tag, status, owner_name, owner_org, target_date, achieved_date, next_checklist")
    .eq("org_id", orgId)
    .eq("programme_task_id", taskId)
    .maybeSingle();
  if (!row) return null;
  const { data: ev } = await admin
    .from("asset_tag_events")
    .select("seq, event_type, actor_name, ts, payload")
    .eq("org_id", orgId)
    .eq("asset_id", row.asset_id)
    .order("seq", { ascending: false })
    .limit(20);
  return {
    assetId: row.asset_id,
    tag: row.tag,
    status: row.status ?? "in_progress",
    owner: row.owner_name ?? null,
    ownerOrg: row.owner_org ?? null,
    targetDate: row.target_date ?? null,
    achievedDate: row.achieved_date ?? null,
    checklist: Array.isArray(row.next_checklist) ? row.next_checklist : [],
    history: ((ev ?? []) as any[]).map((e) => ({
      seq: e.seq,
      type: e.event_type,
      by: e.actor_name ?? null,
      at: e.ts,
      what: (e.payload?.what as string | undefined) ?? null,
    })),
  };
}

/** Tags in this workspace not yet on any activity (to link one instead of starting new). */
export async function unlinkedTags(admin: Admin, orgId: string): Promise<{ assetId: string; tag: Tag }[]> {
  const { data } = await admin.from("asset_tags").select("asset_id, tag").eq("org_id", orgId).is("programme_task_id", null).order("asset_id").limit(500);
  return ((data ?? []) as any[]).map((r) => ({ assetId: r.asset_id, tag: r.tag }));
}

/**
 * Start a Red tag on an activity, or link an existing unlinked tag to it.
 * Recorded in the tag's hash-chained history with who and when.
 */
export async function tagActivity(
  admin: Admin,
  opts: { orgId: string; taskId: string; existingAssetId?: string | null; actor: string; actorOrg: string | null },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const activity = await activityInWorkspace(admin, opts.orgId, opts.taskId);
  if (!activity) return { ok: false, status: 404, error: "That activity isn't in this programme." };
  const { data: already } = await admin.from("asset_tags").select("asset_id").eq("org_id", opts.orgId).eq("programme_task_id", activity.id).maybeSingle();
  if (already) return { ok: false, status: 409, error: "This activity already has a tag." };

  const assetId = (opts.existingAssetId ?? "").trim() || activity.code;
  const { data: existing } = await admin
    .from("asset_tags")
    .select("asset_id, programme_task_id, tag")
    .eq("org_id", opts.orgId)
    .eq("asset_id", assetId)
    .maybeSingle();

  if (existing) {
    if (existing.programme_task_id) return { ok: false, status: 409, error: `Tag ${assetId} is already on another activity.` };
    if (!opts.existingAssetId) {
      return { ok: false, status: 409, error: `A tag called ${assetId} already exists. Pick it under "Link an existing tag".` };
    }
    const { error } = await admin.from("asset_tags").update({ programme_task_id: activity.id }).eq("org_id", opts.orgId).eq("asset_id", assetId);
    if (error) return { ok: false, status: 500, error: error.message };
    await appendAssetTagEvent(admin, {
      orgId: opts.orgId,
      assetId,
      eventType: "linked_to_activity",
      actorName: opts.actor,
      actorOrg: opts.actorOrg,
      payload: { what: `Linked to activity ${activity.code} ${activity.name}`, activity: { id: activity.id, code: activity.code, name: activity.name } },
    });
    return { ok: true };
  }
  if (opts.existingAssetId) return { ok: false, status: 404, error: "That tag isn't in this workspace." };

  const owner = await currentOwner(admin, activity.id);
  const { data: task } = await admin.from("programme_tasks").select("planned_finish").eq("id", activity.id).maybeSingle();
  const checklist = checklistFor("red", owner?.company || owner?.accountable_name || "Not set");
  const targetDate = (task?.planned_finish as string | null) ?? null;
  const status = computeAssetStatus("red", checklist, targetDate, await openBlockerOnActivity(admin, opts.orgId, activity.id));
  const { error } = await admin.from("asset_tags").insert({
    org_id: opts.orgId,
    asset_id: assetId,
    tag: "red",
    status,
    owner_name: owner?.accountable_name ?? null,
    owner_org: owner?.company ?? null,
    target_date: targetDate,
    next_checklist: checklist,
    programme_task_id: activity.id,
  });
  if (error) return { ok: false, status: /duplicate|unique/i.test(error.message) ? 409 : 500, error: error.message };
  await appendAssetTagEvent(admin, {
    orgId: opts.orgId,
    assetId,
    eventType: "red_started",
    actorName: opts.actor,
    actorOrg: opts.actorOrg,
    payload: {
      to_tag: "red",
      what: `Red tag started on activity ${activity.code} ${activity.name}`,
      activity: { id: activity.id, code: activity.code, name: activity.name },
      owner: owner ? `${owner.accountable_name} · ${owner.company}` : null,
      target_date: targetDate,
    },
  });
  return { ok: true };
}
