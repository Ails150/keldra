import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { appendBlockerEvent } from "@/lib/blockers/events";
import { cleanEmail, esc, fmtDate } from "@/lib/blockers/live";
import { sendTaskEmail } from "@/lib/email/task-email";
import { chaseConfig, nextChaseStep, type ChaseStep } from "./holdup-chase-rules";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Admin = ReturnType<typeof createAdminClient>;

// Daily run: chase and escalate overdue hold-ups, only in workspaces that have
// switched it on (Settings → "Chase and escalate overdue hold-ups"; off by
// default). Every step is an event in the blocker's hash-chained history.
// Emails go only when that workspace has also switched on "Email each chase
// and escalation".

const CHASE_EVENTS = ["holdup_chased", "holdup_escalated"];

function todayIn(tz: string, now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

type Person = { name: string; company: string | null; email: string | null };

async function orgAdmins(admin: Admin, orgId: string): Promise<Person[]> {
  const { data: users } = await admin.from("users").select("id, full_name, role").eq("org_id", orgId).eq("role", "org_admin");
  const out: Person[] = [];
  for (const u of (users ?? []) as any[]) {
    const { data } = await admin.auth.admin.getUserById(u.id as string);
    out.push({ name: u.full_name || data.user?.email || "Org admin", company: null, email: cleanEmail(data.user?.email) });
  }
  return out;
}

async function sendStep(
  orgId: string,
  b: any,
  step: ChaseStep,
  to: Person[],
): Promise<{ emailed: string[]; note: string }> {
  const emailed: string[] = [];
  const failures: string[] = [];
  const what = String(b.description || b.title || "A hold-up");
  const intro =
    step.level === 1
      ? "This hold-up you own has passed its needed-by date."
      : step.level === 2
        ? "A hold-up on an activity you're accountable for has passed its needed-by date and its owner hasn't cleared it."
        : "A hold-up in your workspace is still open after being chased and escalated.";
  const rows: [string, string | null][] = [
    ["What", what],
    ["Activity", b.programme_tasks ? `${b.programme_tasks.code} ${b.programme_tasks.name}` : null],
    ["Owner", b.current_owner ? `${b.current_owner}${b.current_owner_org ? ` · ${b.current_owner_org}` : ""}` : "No owner yet"],
    ["Needed by", b.needed_by ? fmtDate(String(b.needed_by).slice(0, 10)) : null],
  ];
  for (const p of to) {
    if (!p.email) continue;
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a0f2b;line-height:1.5;">
      <p>Hi ${esc(p.name.split(" ")[0] || p.name)},</p><p>${esc(intro)}</p>
      <table style="border-collapse:collapse;font-size:14px;">${rows
        .filter(([, v]) => v)
        .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b5f80;">${k}</td><td style="padding:4px 0;">${esc(v as string)}</td></tr>`)
        .join("")}</table>
      <p><strong>Reply to this email</strong> with an update. Your reply goes straight onto the hold-up's record.</p></div>`;
    const text = [`Hi ${p.name.split(" ")[0] || p.name},`, "", intro, "", ...rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`), "", "Reply to this email with an update."].join("\n");
    try {
      await sendTaskEmail({
        orgId,
        taskCode: b.ref_code,
        to: p.email,
        subject: `${step.level === 1 ? "Overdue" : "Escalated"}: ${what.slice(0, 70)}`,
        html,
        text,
      });
      emailed.push(p.email);
    } catch (e) {
      failures.push(`${p.email}: ${(e as Error).message}`);
    }
  }
  const note = failures.length ? `Email failed: ${failures.join("; ")}` : emailed.length ? `Emailed ${emailed.join(", ")}` : "No email address to send to.";
  return { emailed, note };
}

export type ChaseRunResult = { orgId: string; steps: number; emailed: number; errors: string[] };

export async function runHoldupChase(admin: Admin, now = new Date()): Promise<ChaseRunResult[]> {
  const { data: cfgRows, error } = await admin.from("org_config").select("org_id, config");
  if (error) throw new Error(error.message);
  const results: ChaseRunResult[] = [];
  for (const row of (cfgRows ?? []) as any[]) {
    const cfg = chaseConfig(row.config?.holdup_chase);
    if (!cfg.enabled) continue; // off by default: nothing is read or written for this workspace
    const orgId = row.org_id as string;
    const tz = row.config?.daily_summary?.timezone || row.config?.sequence?.timezone || "Europe/Dublin";
    const today = todayIn(tz, now);
    const res: ChaseRunResult = { orgId, steps: 0, emailed: 0, errors: [] };
    try {
      const { data: blk, error: bErr } = await admin
        .from("blockers")
        .select(
          "id, ref_code, title, description, needed_by, state, status, kind, current_owner, current_owner_org, owner_email, programme_task_id, programme_tasks(code, name)",
        )
        .eq("org_id", orgId)
        .eq("kind", "needed_by")
        .not("needed_by", "is", null)
        .lt("needed_by", today)
        .limit(2000);
      if (bErr) throw new Error(bErr.message);
      const open = ((blk ?? []) as any[]).filter((b) => b.state !== "closed" && b.status !== "closed" && b.status !== "resolved");
      if (!open.length) {
        results.push(res);
        continue;
      }
      const [evR, ownR] = await Promise.all([
        admin.from("blocker_events").select("blocker_id, event_type, payload, ts").in("blocker_id", open.map((b) => b.id)).in("event_type", CHASE_EVENTS),
        admin
          .from("programme_task_owners")
          .select("task_id, accountable_name, accountable_email, company, created_at")
          .in("task_id", open.map((b) => b.programme_task_id).filter(Boolean))
          .order("created_at", { ascending: false }),
      ]);
      if (evR.error) throw new Error(evR.error.message);
      if (ownR.error) throw new Error(ownR.error.message);
      const accountableOf = new Map<string, Person>();
      for (const o of (ownR.data ?? []) as any[]) {
        if (!accountableOf.has(o.task_id)) accountableOf.set(o.task_id, { name: o.accountable_name, company: o.company, email: cleanEmail(o.accountable_email) });
      }
      let admins: Person[] | null = null;

      for (const b of open) {
        const neededBy = String(b.needed_by).slice(0, 10);
        // Steps already taken for THIS needed-by date (a new date starts again).
        const done = ((evR.data ?? []) as any[])
          .filter((e) => e.blocker_id === b.id && e.payload?.needed_by === neededBy)
          .map((e) => ({ level: Number(e.payload?.level), on: String(e.payload?.on ?? e.ts).slice(0, 10) }));
        const accountable = b.programme_task_id ? accountableOf.get(b.programme_task_id) ?? null : null;
        const step = nextChaseStep({ neededBy, today, hasAccountable: !!accountable, done, cfg });
        if (!step) continue;

        let to: Person[] = [];
        if (step.to === "owner") to = b.current_owner ? [{ name: b.current_owner, company: b.current_owner_org ?? null, email: cleanEmail(b.owner_email) }] : [];
        else if (step.to === "accountable") to = accountable ? [accountable] : [];
        else to = admins ?? (admins = await orgAdmins(admin, orgId));

        const mail = cfg.emails && b.ref_code ? await sendStep(orgId, b, step, to) : { emailed: [], note: cfg.emails ? "No reference to email from." : "Emails are off for this workspace." };
        res.emailed += mail.emailed.length;

        await appendBlockerEvent(admin, {
          blockerId: b.id,
          orgId,
          eventType: step.level === 1 ? "holdup_chased" : "holdup_escalated",
          actor: "Keldra",
          payload: {
            level: step.level,
            to_role: step.to,
            to: to.map((p) => ({ name: p.name, company: p.company })),
            needed_by: neededBy,
            on: today,
            days_past: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${neededBy}T00:00:00Z`)) / 86400000),
            emailed: mail.emailed.length > 0,
            email_note: mail.note,
            ...(to.length === 0 ? { note: step.to === "owner" ? "No owner to chase yet." : "Nobody to escalate to." } : {}),
          },
        });
        if (step.level >= 2 && b.state !== "escalated") {
          await admin.from("blockers").update({ state: "escalated", since_timestamp: now.toISOString() }).eq("id", b.id).eq("org_id", orgId);
        }
        res.steps++;
      }
    } catch (e) {
      res.errors.push((e as Error).message);
    }
    results.push(res);
  }
  return results;
}
