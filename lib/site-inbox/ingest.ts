import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { REPLY_DOMAIN } from "@/lib/email/task-email";
import { createLiveBlocker, getOrgConfig } from "@/lib/blockers/live";
import { splitSiteSummary } from "@/lib/site-inbox/parse";

type Admin = ReturnType<typeof createAdminClient>;

export type AliasOrg = { orgId: string; orgName: string; alias: string; to: string };

const ALIAS_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

// <alias>@reply.keldra.io → the org that owns that alias. Task thread
// addresses (task-…) never match: the alias format refuses that prefix.
export async function findAliasOrg(admin: Admin, recipients: string[]): Promise<AliasOrg | null> {
  for (const addr of recipients) {
    const [local, domain] = addr.toLowerCase().split("@");
    if (domain !== REPLY_DOMAIN || !local || !ALIAS_RE.test(local) || local.startsWith("task-")) continue;
    const { data } = await admin
      .from("organisations")
      .select("id, name, inbound_alias")
      .eq("inbound_alias", local)
      .maybeSingle<{ id: string; name: string; inbound_alias: string }>();
    if (data) return { orgId: data.id, orgName: data.name, alias: data.inbound_alias, to: addr };
  }
  return null;
}

// Who may file into an org by email: that org's own users, Keldra superadmins,
// and the org's allowed_senders list (full addresses, or "@domain" entries).
// Anyone else lands in the Unfiled queue for a person to look at.
export async function senderAllowed(admin: Admin, orgId: string, fromEmail: string): Promise<boolean> {
  const from = fromEmail.trim().toLowerCase();
  if (!from) return false;
  const cfg = await getOrgConfig(admin, orgId);
  for (const entry of cfg.site_inbox?.allowed_senders ?? []) {
    const e = String(entry).trim().toLowerCase();
    if (!e) continue;
    if (e.startsWith("@") ? from.endsWith(e) : from === e) return true;
  }
  const { data: uid } = await admin.rpc("user_id_by_email", { p_email: from });
  if (typeof uid !== "string") return false;
  const { data: prof } = await admin
    .from("users")
    .select("org_id, role")
    .eq("id", uid)
    .maybeSingle<{ org_id: string | null; role: string }>();
  return !!prof && (prof.role === "superadmin" || prof.org_id === orgId);
}

export type IngestInput = {
  org: AliasOrg;
  resendEmailId: string | null;
  fromEmail: string;
  subject: string;
  body: string;
  fetchError?: string | null;
};

export type IngestResult =
  | { status: "duplicate" }
  | { status: "summary"; summaryId: string; blockers: number; progress: number }
  | { status: "unfiled"; unfiledId: string | null; reason: string };

export async function ingestOrgForward(admin: Admin, input: IngestInput): Promise<IngestResult> {
  const { org, resendEmailId } = input;

  // Resend retries webhooks: one email is processed once.
  if (resendEmailId) {
    const [{ data: s }, { data: u }] = await Promise.all([
      admin.from("site_summaries").select("id").eq("resend_email_id", resendEmailId).maybeSingle(),
      admin.from("inbound_unfiled").select("id").eq("resend_email_id", resendEmailId).maybeSingle(),
    ]);
    if (s || u) return { status: "duplicate" };
  }

  if (input.fetchError) {
    return unfile(admin, input, `couldn't load the email body: ${input.fetchError}`);
  }
  if (!(await senderAllowed(admin, org.orgId, input.fromEmail))) {
    return unfile(admin, input, "sender is not a member of this workspace");
  }
  const split = splitSiteSummary(input.subject, input.body);
  if (!split.looksLikeSummary) {
    return unfile(
      admin,
      input,
      input.body.trim() ? "not recognised as a site summary" : "no text in the email (attachment only?)",
    );
  }
  return processSummary(admin, {
    orgId: org.orgId,
    resendEmailId,
    fromEmail: input.fromEmail,
    subject: input.subject,
    body: input.body,
  });
}

// Split + store a summary. Also used when a person files an Unfiled email as a
// site summary by hand (the sender check is theirs to make, not ours).
export async function processSummary(
  admin: Admin,
  s: { orgId: string; resendEmailId: string | null; fromEmail: string; subject: string; body: string },
): Promise<{ status: "summary"; summaryId: string; blockers: number; progress: number }> {
  const split = splitSiteSummary(s.subject, s.body);
  const blockerEvents = split.events.filter((e) => e.kind === "blocker");
  const progressEvents = split.events.filter((e) => e.kind === "progress");

  const { data: summary, error } = await admin
    .from("site_summaries")
    .insert({
      org_id: s.orgId,
      resend_email_id: s.resendEmailId,
      from_email: s.fromEmail || null,
      subject: s.subject || null,
      body_text: s.body.slice(0, 100_000),
      blocker_count: blockerEvents.length,
      progress_count: progressEvents.length,
    })
    .select("id")
    .single<{ id: string }>();
  if (error || !summary) throw new Error(`Couldn't store the summary: ${error?.message ?? "unknown"}`);

  const raisedBy = `Site summary${s.fromEmail ? ` · ${s.fromEmail}` : ""}`;
  // Create the blockers in small parallel batches: a long summary must finish
  // well inside the webhook's time limit. Each blocker's own event chain is
  // independent, so parallel creation keeps every chain intact.
  const blockerIdByIndex = new Map<number, string>();
  const todo = split.events.map((ev, i) => ({ ev, i })).filter(({ ev }) => ev.kind === "blocker");
  for (let k = 0; k < todo.length; k += 8) {
    await Promise.all(
      todo.slice(k, k + 8).map(async ({ ev, i }) => {
        const b = await createLiveBlocker(admin, {
          orgId: s.orgId,
          what: ev.text,
          where: ev.location,
          source: "email",
          raisedBy,
          eventPayload: { summary_id: summary.id, reason: ev.reason, section: ev.section, subject: s.subject || null },
        });
        blockerIdByIndex.set(i, b.id);
      }),
    );
  }
  const rows = split.events.map((ev, i) => ({
    org_id: s.orgId,
    summary_id: summary.id,
    seq: i,
    kind: ev.kind,
    body: ev.text,
    location: ev.location,
    section: ev.section,
    reason: ev.reason,
    blocker_id: blockerIdByIndex.get(i) ?? null,
  }));
  if (rows.length) {
    const { error: evErr } = await admin.from("site_events").insert(rows);
    if (evErr) throw new Error(`Couldn't store the summary's events: ${evErr.message}`);
  }
  return { status: "summary", summaryId: summary.id, blockers: blockerEvents.length, progress: progressEvents.length };
}

async function unfile(admin: Admin, input: IngestInput, reason: string): Promise<IngestResult> {
  const { data } = await admin
    .from("inbound_unfiled")
    .insert({
      org_id: input.org.orgId,
      resend_email_id: input.resendEmailId,
      from_email: input.fromEmail || null,
      to_email: input.org.to,
      subject: input.subject || null,
      body_text: input.body.slice(0, 100_000),
      reason,
    })
    .select("id")
    .maybeSingle<{ id: string }>();
  return { status: "unfiled", unfiledId: data?.id ?? null, reason };
}
