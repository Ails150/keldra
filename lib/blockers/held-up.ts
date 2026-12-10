import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { appendBlockerEvent } from "@/lib/blockers/events";
import { assignOwner, createLiveBlocker } from "@/lib/blockers/live";
import { workspaceProject } from "@/lib/programme/server";
import { addDays, todayLondon } from "@/lib/programme/dates";
import { DEFAULT_HOURS_PER_DAY, heldAmounts } from "./held-up-math";
import { loadCompanyResolver } from "@/lib/org/companies";
import type { CompanyResolver } from "@/lib/org/company-resolve";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// "Held us up": a hold-up that has already happened. Saved once, never
// changed (held_up_records is append-only and its blocker is locked). Not
// chased. "Still ongoing" makes a NEW normal blocker that counts time only
// from the day it is made, so nothing is counted twice.
//
// Totals are always called "Time held up" and "Man hours held up".

export { heldUpTotals, type HeldUpTotal } from "./held-up-math";

export type HeldUpInput = {
  orgId: string;
  blockerId: string;
  ownerName: string;
  ownerCompany: string;
  ownerEmail: string | null;
  happenedOn: string;
  durationValue: number;
  durationUnit: "hours" | "days";
  menAffected: number | null;
  taskId: string | null;
  whatHeldUp: string | null;
  actor: string;
  actorUserId: string | null;
  confirmDuplicate: boolean;
};

export type HeldUpRecord = {
  id: string;
  blockerId: string;
  ref: string | null;
  what: string | null;
  happenedOn: string;
  durationValue: number;
  durationUnit: "hours" | "days";
  hoursPerDay: number;
  heldHours: number;
  menAffected: number | null;
  manHours: number | null;
  ownerName: string;
  ownerCompany: string;
  savedCompany: string;
  ownerEmail: string | null;
  whatHeldUp: string | null;
  task: { id: string; code: string; name: string } | null;
  loggedDaysAfter: number;
  savedBy: string;
  savedAt: string;
  ongoingBlocker: { id: string; ref: string | null } | null;
};

export type SaveResult =
  | { ok: true; record: HeldUpRecord }
  | { ok: false; duplicate: { by: string; at: string; ref: string | null } }
  | { ok: false; error: string; status: number };

export async function saveHeldUp(admin: Admin, i: HeldUpInput): Promise<SaveResult> {
  const today = todayLondon();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.happenedOn)) return { ok: false, error: "Add the day it happened.", status: 400 };
  if (i.happenedOn > today) return { ok: false, error: "The day it happened can't be in the future.", status: 400 };
  if (i.happenedOn < addDays(today, -365)) return { ok: false, error: "The day it happened must be within the last year.", status: 400 };
  if (!(i.durationValue > 0) || i.durationValue > 1000) return { ok: false, error: "Add how long work was held up.", status: 400 };
  if (i.durationUnit === "days" && i.durationValue > 366) return { ok: false, error: "At most 366 days.", status: 400 };
  if (i.durationUnit === "hours" && i.durationValue > 24 * 31) return { ok: false, error: "Over a month: enter it in days.", status: 400 };
  if (i.menAffected !== null && (!Number.isInteger(i.menAffected) || i.menAffected < 1 || i.menAffected > 1000)) {
    return { ok: false, error: "Men affected must be a whole number from 1 to 1,000, or left empty.", status: 400 };
  }

  const { data: blk } = await admin
    .from("blockers")
    .select("id, kind, ref_code")
    .eq("id", i.blockerId)
    .eq("org_id", i.orgId)
    .maybeSingle<{ id: string; kind: string; ref_code: string | null }>();
  if (!blk) return { ok: false, error: "Blocker not found in this workspace.", status: 404 };
  if (blk.kind === "held_up") return { ok: false, error: "This is already a \"held us up\" record.", status: 409 };

  const project = await workspaceProject(admin, i.orgId);
  let hoursPerDay = DEFAULT_HOURS_PER_DAY;
  if (i.taskId) {
    if (!project) return { ok: false, error: "No programme in this workspace.", status: 404 };
    const { data: task } = await admin
      .from("programme_tasks")
      .select("id, calendar_id")
      .eq("id", i.taskId)
      .eq("project_id", project.id)
      .maybeSingle<{ id: string; calendar_id: string | null }>();
    if (!task) return { ok: false, error: "That activity isn't in this programme.", status: 404 };
    if (task.calendar_id) {
      const { data: cal } = await admin.from("programme_calendars").select("hours_per_day").eq("id", task.calendar_id).maybeSingle();
      const h = Number(cal?.hours_per_day);
      if (h > 0 && h <= 24) hoursPerDay = h;
    }
  }

  // Same company, same day, same activity (or both without one) → warn first.
  if (!i.confirmDuplicate) {
    // Old and corrected names count as one company.
    const resolver = await loadCompanyResolver(admin, i.orgId);
    let q = admin
      .from("held_up_records")
      .select("saved_by_name, created_at, owner_company, blocker_id")
      .eq("org_id", i.orgId)
      .eq("happened_on", i.happenedOn);
    q = i.taskId ? q.eq("task_id", i.taskId) : q.is("task_id", null);
    const { data: sameDay, error: dupErr } = await q.order("created_at", { ascending: true }).limit(500);
    if (dupErr) return { ok: false, error: `Couldn't check for duplicates: ${dupErr.message}`, status: 500 };
    const want = resolver.key(i.ownerCompany);
    const dup = ((sameDay ?? []) as any[]).find((r) => resolver.key(r.owner_company) === want);
    if (dup) {
      const { data: dupBlk } = await admin.from("blockers").select("ref_code").eq("id", dup.blocker_id).maybeSingle();
      return { ok: false, duplicate: { by: dup.saved_by_name, at: dup.created_at, ref: dupBlk?.ref_code ?? null } };
    }
  }

  const { heldHours, manHours, loggedDaysAfter } = heldAmounts({
    value: i.durationValue, unit: i.durationUnit, hoursPerDay, men: i.menAffected, happenedOn: i.happenedOn, today,
  });

  const { data: id, error } = await admin.rpc("record_held_up", {
    p: {
      org_id: i.orgId,
      project_id: project?.id ?? "",
      blocker_id: i.blockerId,
      task_id: i.taskId ?? "",
      happened_on: i.happenedOn,
      duration_value: i.durationValue,
      duration_unit: i.durationUnit,
      hours_per_day: hoursPerDay,
      held_hours: heldHours,
      men_affected: i.menAffected ?? "",
      man_hours: manHours ?? "",
      owner_name: i.ownerName,
      owner_company: i.ownerCompany,
      owner_email: i.ownerEmail ?? "",
      what_held_up: i.whatHeldUp ?? "",
      logged_days_after: loggedDaysAfter,
      saved_by_user: i.actorUserId ?? "",
      saved_by_name: i.actor,
    },
  });
  if (error || !id) return { ok: false, error: `Couldn't save: ${error?.message ?? "unknown"}`, status: 500 };

  await appendBlockerEvent(admin, {
    blockerId: i.blockerId,
    orgId: i.orgId,
    eventType: "held_up_recorded",
    actor: i.actor,
    payload: {
      held_up_id: id,
      happened_on: i.happenedOn,
      held_for: `${i.durationValue} ${i.durationUnit}`,
      held_hours: heldHours,
      men_affected: i.menAffected,
      man_hours: manHours,
      owner: i.ownerName,
      company: i.ownerCompany,
      task_id: i.taskId,
      logged_days_after: loggedDaysAfter,
    },
  });

  const rec = (await listHeldUp(admin, i.orgId, { id: id as string }))[0];
  return { ok: true, record: rec };
}

export async function listHeldUp(
  admin: Admin,
  orgId: string,
  opts: { id?: string; resolver?: CompanyResolver } = {},
): Promise<HeldUpRecord[]> {
  let q = admin
    .from("held_up_records")
    .select(
      "id, blocker_id, task_id, happened_on, duration_value, duration_unit, hours_per_day, held_hours, men_affected, man_hours, owner_name, owner_company, owner_email, what_held_up, logged_days_after, saved_by_name, created_at",
    )
    .eq("org_id", orgId)
    .order("happened_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1000);
  if (opts.id) q = q.eq("id", opts.id);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as any[];
  if (!rows.length) return [];

  const resolver = opts.resolver ?? (await loadCompanyResolver(admin, orgId));
  const ids = rows.map((r) => r.id);
  const [blk, tasks, ongoing] = await Promise.all([
    admin.from("blockers").select("id, ref_code, description, title").in("id", rows.map((r) => r.blocker_id)),
    admin.from("programme_tasks").select("id, code, name").in("id", rows.map((r) => r.task_id).filter(Boolean)),
    admin.from("blockers").select("id, ref_code, continues_held_up_id").in("continues_held_up_id", ids),
  ]);
  const bOf = new Map(((blk.data ?? []) as any[]).map((b) => [b.id, b]));
  const tOf = new Map(((tasks.data ?? []) as any[]).map((t) => [t.id, t]));
  const oOf = new Map(((ongoing.data ?? []) as any[]).map((b) => [b.continues_held_up_id, b]));

  return rows.map((r) => {
    const b = bOf.get(r.blocker_id);
    const t = r.task_id ? tOf.get(r.task_id) : null;
    const o = oOf.get(r.id);
    return {
      id: r.id,
      blockerId: r.blocker_id,
      ref: b?.ref_code ?? null,
      what: b?.description || b?.title || null,
      happenedOn: r.happened_on,
      durationValue: Number(r.duration_value),
      durationUnit: r.duration_unit,
      hoursPerDay: Number(r.hours_per_day),
      heldHours: Number(r.held_hours),
      menAffected: r.men_affected === null ? null : Number(r.men_affected),
      manHours: r.man_hours === null ? null : Number(r.man_hours),
      ownerName: r.owner_name,
      // The company now (after any name correction); the record keeps the name it was saved with.
      ownerCompany: resolver.name(r.owner_company),
      savedCompany: r.owner_company,
      ownerEmail: r.owner_email,
      whatHeldUp: r.what_held_up,
      task: t ? { id: t.id, code: t.code, name: t.name } : null,
      loggedDaysAfter: Number(r.logged_days_after),
      savedBy: r.saved_by_name,
      savedAt: r.created_at,
      ongoingBlocker: o ? { id: o.id, ref: o.ref_code } : null,
    };
  });
}

/** "Still ongoing": a NEW normal blocker, same owner and activity details, counting time only from today. */
export async function continueAsBlocker(
  admin: Admin,
  opts: { orgId: string; heldUpId: string; neededBy: string; actor: string; actorUserId: string | null },
): Promise<{ id: string; ref: string; emailNote: string }> {
  const today = todayLondon();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.neededBy) || opts.neededBy < today) throw new Error("Pick a needed-by date from today on.");
  const recs = await listHeldUp(admin, opts.orgId, { id: opts.heldUpId });
  const rec = recs[0];
  if (!rec) throw new Error("Held-up record not found in this workspace.");
  if (rec.ongoingBlocker) throw new Error(`Already continued as blocker ${rec.ongoingBlocker.ref ?? ""}.`.trim());

  const what = `${rec.what ?? "Held us up"} (still ongoing)`;
  const made = await createLiveBlocker(admin, {
    orgId: opts.orgId,
    what,
    holdsUp: rec.whatHeldUp ?? (rec.task ? `${rec.task.code} ${rec.task.name}` : null),
    neededBy: opts.neededBy,
    source: "phone",
    programmeTaskId: rec.task?.id ?? null,
    raisedBy: opts.actor,
    eventPayload: { continues_held_up_id: rec.id, continues_ref: rec.ref, counts_from: today },
  });
  // Link it. The new blocker is a normal one (kind needed_by), so it can be updated.
  const { error } = await admin.from("blockers").update({ continues_held_up_id: rec.id }).eq("id", made.id).eq("org_id", opts.orgId);
  if (error) throw new Error(`Blocker made (${made.refCode}) but couldn't link it: ${error.message}`);

  const owned = await assignOwner(admin, {
    orgId: opts.orgId,
    blockerId: made.id,
    owner: { name: rec.ownerName, company: rec.ownerCompany, email: rec.ownerEmail, neededBy: opts.neededBy, holdsUp: rec.whatHeldUp },
    actor: opts.actor,
    actorUserId: opts.actorUserId,
  });
  // Note it on the held-up record's own history (an event, not a change to the record).
  await appendBlockerEvent(admin, {
    blockerId: rec.blockerId,
    orgId: opts.orgId,
    eventType: "continued_as_blocker",
    actor: opts.actor,
    payload: { new_blocker_id: made.id, new_ref: made.refCode, needed_by: opts.neededBy, counts_from: today },
  });
  return { id: made.id, ref: made.refCode, emailNote: owned.emailNote };
}
