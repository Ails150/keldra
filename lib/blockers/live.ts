import "server-only";
import { randomBytes } from "crypto";
import type { createAdminClient } from "@/lib/supabase/admin";
import { appendBlockerEvent } from "@/lib/blockers/events";
import { sendTaskEmail } from "@/lib/email/task-email";

type Admin = ReturnType<typeof createAdminClient>;

export const BLOCKER_TYPES = [
  "Access",
  "Materials",
  "Information / RFI",
  "Labour",
  "Defect / damage",
  "Permit / sign-off",
  "Other",
] as const;

export type OrgConfig = {
  owner_emails?: { enabled?: boolean };
  daily_summary?: { enabled?: boolean; hour?: number; timezone?: string; recipients?: string[] };
  site_inbox?: { allowed_senders?: string[] };
  sequence?: { timezone?: string };
  commercials?: { standing_rate?: number | null; gate_rates?: Record<string, number> };
};

export async function getOrgConfig(admin: Admin, orgId: string): Promise<OrgConfig> {
  const { data } = await admin
    .from("org_config")
    .select("config")
    .eq("org_id", orgId)
    .maybeSingle<{ config: OrgConfig | null }>();
  return data?.config ?? {};
}

// Owner emails are OFF unless the org's config says exactly true. A missing
// row, a missing key or any other value means no email leaves Keldra.
export function ownerEmailsEnabled(cfg: OrgConfig): boolean {
  return cfg.owner_emails?.enabled === true;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function cleanEmail(v: unknown): string | null {
  const e = String(v ?? "").trim().toLowerCase();
  return e && EMAIL_RE.test(e) ? e : null;
}
export function cleanDate(v: unknown): string | null {
  const d = String(v ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : null;
}
export function cleanText(v: unknown, max = 500): string | null {
  const t = String(v ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

// The blocker's own email key: its thread is task_threads(org_id, ref_code),
// so it sends FROM and receives replies AT its own reply.keldra.io address.
function newRefCode(): string {
  return `BLK-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export type NewBlocker = {
  orgId: string;
  what: string;
  where?: string | null;
  type?: string | null;
  holdsUp?: string | null;
  neededBy?: string | null;
  photoPath?: string | null;
  source: "email" | "phone" | "unfiled" | "note";
  sourceNoteId?: string | null;
  /** The programme activity it holds up (slice 3). */
  programmeTaskId?: string | null;
  raisedBy: string;
  eventPayload?: Record<string, unknown>;
};

export async function createLiveBlocker(admin: Admin, b: NewBlocker): Promise<{ id: string; refCode: string }> {
  const now = new Date().toISOString();
  let lastError = "unknown";
  for (let attempt = 0; attempt < 4; attempt++) {
    const refCode = newRefCode();
    const { data, error } = await admin
      .from("blockers")
      .insert({
        org_id: b.orgId,
        task_code: null,
        title: b.what.slice(0, 120),
        description: b.what,
        affects_room: b.where ?? null,
        blocker_type: b.type ?? null,
        holds_up: b.holdsUp ?? null,
        needed_by: b.neededBy ?? null,
        photo_path: b.photoPath ?? null,
        source: b.source,
        ...(b.sourceNoteId ? { source_note_id: b.sourceNoteId } : {}),
        ...(b.programmeTaskId ? { programme_task_id: b.programmeTaskId } : {}),
        ref_code: refCode,
        state: "unowned",
        status: "open",
        cost_per_day: 0,
        priority: "Medium",
        raised_by: b.raisedBy,
        since_timestamp: now,
        raised_date: now,
        linked_assets: [],
      })
      .select("id")
      .single<{ id: string }>();
    if (data) {
      await appendBlockerEvent(admin, {
        blockerId: data.id,
        orgId: b.orgId,
        eventType: "raised",
        actor: b.raisedBy,
        payload: {
          source: b.source,
          ref_code: refCode,
          ...(b.programmeTaskId ? { programme_task_id: b.programmeTaskId } : {}),
          ...(b.eventPayload ?? {}),
        },
      });
      return { id: data.id, refCode };
    }
    lastError = error?.message ?? "unknown";
    // Only a ref_code clash is retried. A second blocker from the same note
    // (blockers_source_note_key) is a real refusal, not a clash to retry.
    if (!/duplicate key|unique/i.test(lastError) || /source_note/i.test(lastError)) break;
  }
  throw new Error(`Couldn't save blocker: ${lastError}`);
}

export type OwnerInput = {
  name: string;
  company?: string | null;
  email?: string | null;
  neededBy?: string | null;
  holdsUp?: string | null;
};

export type OwnerResult = {
  emailed: boolean;
  emailNote: string;
};

// Name the owner (no Keldra account needed), then email them from the
// blocker's own address IF the org has owner emails switched on.
export async function assignOwner(
  admin: Admin,
  opts: { orgId: string; blockerId: string; owner: OwnerInput; actor: string; actorUserId?: string | null; origin?: string },
): Promise<OwnerResult> {
  const { orgId, blockerId, owner, actor } = opts;
  const { data: blk } = await admin
    .from("blockers")
    .select("id, ref_code, description, title, affects_room, blocker_type, holds_up, needed_by, raised_by")
    .eq("id", blockerId)
    .eq("org_id", orgId)
    .maybeSingle<{
      id: string;
      ref_code: string | null;
      description: string | null;
      title: string | null;
      affects_room: string | null;
      blocker_type: string | null;
      holds_up: string | null;
      needed_by: string | null;
      raised_by: string | null;
    }>();
  if (!blk) throw new Error("Blocker not found in this workspace.");

  const patch: Record<string, unknown> = {
    current_owner: owner.name,
    current_owner_org: owner.company ?? null,
    owner_email: owner.email ?? null,
    state: "pending-acceptance",
  };
  if (owner.neededBy) patch.needed_by = owner.neededBy;
  if (owner.holdsUp) patch.holds_up = owner.holdsUp;
  let refCode = blk.ref_code;
  if (!refCode) {
    refCode = newRefCode();
    patch.ref_code = refCode;
  }
  const { error } = await admin.from("blockers").update(patch).eq("id", blockerId).eq("org_id", orgId);
  if (error) throw new Error(`Couldn't save the owner: ${error.message}`);

  await appendBlockerEvent(admin, {
    blockerId,
    orgId,
    eventType: "owner_assigned",
    actor,
    payload: { owner: owner.name, company: owner.company ?? null, email: owner.email ?? null, needed_by: owner.neededBy ?? null },
  });

  // Keep the person on the org roster so the next "Who owns this?" can pick them.
  if (owner.email) {
    const { data: existing } = await admin
      .from("roster")
      .select("id")
      .eq("org_id", orgId)
      .ilike("email", owner.email)
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (!existing) {
      await admin.from("roster").insert({ org_id: orgId, name: owner.name, email: owner.email, company: owner.company ?? null, role: "Owner" });
    }
  }

  if (!owner.email) return { emailed: false, emailNote: "No email given, so nothing was sent." };

  const cfg = await getOrgConfig(admin, orgId);
  if (!ownerEmailsEnabled(cfg)) {
    return { emailed: false, emailNote: "Owner emails are switched off for this workspace. Nothing was sent." };
  }

  const what = blk.description || blk.title || "A blocker";
  const neededBy = owner.neededBy ?? blk.needed_by;
  const holdsUp = owner.holdsUp ?? blk.holds_up;
  const rows: [string, string | null][] = [
    ["What", what],
    ["Where", blk.affects_room],
    ["Type", blk.blocker_type],
    ["Needed by", neededBy ? fmtDate(neededBy) : null],
    ["Holds up", holdsUp],
    ["Raised by", blk.raised_by],
  ];
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a0f2b;line-height:1.5;">
    <p>Hi ${esc(owner.name.split(" ")[0] || owner.name)},</p>
    <p>You've been named as the owner of this blocker.</p>
    <table style="border-collapse:collapse;font-size:14px;">${rows
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b5f80;">${k}</td><td style="padding:4px 0;">${esc(v as string)}</td></tr>`)
      .join("")}</table>
    <p><strong>Reply to this email</strong> with an update. Your reply goes straight onto the blocker's record.</p>
  </div>`;
  const text = [
    `Hi ${owner.name.split(" ")[0] || owner.name},`,
    "",
    "You've been named as the owner of this blocker.",
    "",
    ...rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
    "",
    "Reply to this email with an update. Your reply goes straight onto the blocker's record.",
  ].join("\n");

  try {
    await sendTaskEmail({
      orgId,
      taskCode: refCode,
      to: owner.email,
      subject: `You own this: ${what.slice(0, 70)}`,
      html,
      text,
      actorUserId: opts.actorUserId ?? null,
    });
    await appendBlockerEvent(admin, {
      blockerId,
      orgId,
      eventType: "owner_emailed",
      actor,
      payload: { to: owner.email, ref_code: refCode },
    });
    return { emailed: true, emailNote: `Emailed ${owner.email}.` };
  } catch (err) {
    return { emailed: false, emailNote: `Owner saved, but the email failed: ${(err as Error).message}` };
  }
}

export function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function fmtDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
