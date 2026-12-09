import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { cleanEmail, esc, fmtDate, type OrgConfig } from "@/lib/blockers/live";
import { loadNoteProgress, loadOpenBlockers, todayIn, type LiveBlocker } from "@/lib/site-inbox/load";
import { withSignoffHtml, withSignoffText } from "@/lib/email/signoff";

type Admin = ReturnType<typeof createAdminClient>;

const DAY = 86_400_000;
const DEFAULT_TZ = "Europe/Dublin";
const DEFAULT_HOUR = 7;

function localHour(tz: string, now: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(now));
}

function money(n: number): string {
  return `£${Math.round(n).toLocaleString("en-GB")}`;
}

export type DailySummary = { subject: string; html: string; text: string; unowned: number; overdue: number; progress: number };

// Order: blockers with no owner, then owned blockers past their date. Each
// with owner, company, days open, what it holds up and cost of delay. Progress
// is one count line at the end.
export type ProgressCounts = { summaryEvents: number; notes: number; noteAuthors: string[] };

export function composeDailySummary(orgName: string, blockers: LiveBlocker[], prog: ProgressCounts, today: string): DailySummary {
  const progress = prog.summaryEvents + prog.notes;
  const byCost = (a: LiveBlocker, b: LiveBlocker) => b.costPerDay - a.costPerDay || b.daysOpen - a.daysOpen;
  const unowned = blockers.filter((b) => !b.owner).sort(byCost);
  const overdue = blockers.filter((b) => b.owner && b.overdue).sort(byCost);

  const cost = (b: LiveBlocker) =>
    b.costPerDay > 0 ? `${money(b.costPerDay)}/day · ${money(b.costPerDay * Math.max(1, b.daysOpen))} so far` : "No rate set";
  const days = (b: LiveBlocker) => `${b.daysOpen} ${b.daysOpen === 1 ? "day" : "days"} open`;
  const late = (b: LiveBlocker) => {
    if (!b.neededBy) return null;
    const d = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${b.neededBy}T12:00:00Z`)) / DAY);
    return `needed by ${fmtDate(b.neededBy)} (${d} ${d === 1 ? "day" : "days"} late)`;
  };

  const from = (b: LiveBlocker) =>
    b.source === "note"
      ? `Note from ${b.raisedBy ?? "the phone"}`
      : b.source === "email"
        ? "Site summary"
        : b.source === "phone"
          ? `Phone · ${b.raisedBy ?? ""}`.trim()
          : b.raisedBy ?? "—";
  const lines = (b: LiveBlocker): [string, string][] => [
    ["Raised from", from(b)],
    ["Owner", b.owner ? b.owner : "No owner yet. Who owns this?"],
    ["Company", b.ownerCompany ?? "—"],
    ["Open", [days(b), late(b)].filter(Boolean).join(" · ")],
    ["Holds up", b.holdsUp ?? "Not set"],
    ["Cost of delay", cost(b)],
  ];

  const htmlBlock = (b: LiveBlocker) => `
    <div style="margin:0 0 14px;padding:10px 12px;border:1px solid #e7e1ef;border-radius:8px;">
      <div style="font-weight:600;">${esc(b.what)}${b.where ? ` <span style="color:#6b5f80;font-weight:400;">· ${esc(b.where)}</span>` : ""}</div>
      <table style="border-collapse:collapse;font-size:13px;margin-top:6px;">${lines(b)
        .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#6b5f80;">${k}</td><td style="padding:2px 0;">${esc(v)}</td></tr>`)
        .join("")}</table>
    </div>`;
  const textBlock = (b: LiveBlocker) =>
    [`• ${b.what}${b.where ? ` (${b.where})` : ""}`, ...lines(b).map(([k, v]) => `    ${k}: ${v}`)].join("\n");

  const section = (title: string, list: LiveBlocker[], empty: string) => ({
    html: `<h3 style="margin:20px 0 8px;font-size:15px;">${title} (${list.length})</h3>${
      list.length ? list.map(htmlBlock).join("") : `<p style="color:#6b5f80;">${empty}</p>`
    }`,
    text: `${title.toUpperCase()} (${list.length})\n${list.length ? list.map(textBlock).join("\n\n") : empty}`,
  });

  const a = section("Blockers with no owner", unowned, "None. Every blocker has an owner.");
  const b = section("Past their date", overdue, "None past their date.");
  const noteBit = prog.notes
    ? `, ${prog.notes} ${prog.notes === 1 ? "note" : "notes"} from ${prog.noteAuthors.join(", ") || "the phone"}`
    : "";
  const progressLine = `Progress: ${progress} ${progress === 1 ? "update" : "updates"} logged in the last 24 hours (${prog.summaryEvents} from site summaries${noteBit}).`;
  const dateLabel = fmtDate(today);

  const html = withSignoffHtml(`<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1a0f2b;line-height:1.45;max-width:640px;">
    <h2 style="margin:0 0 4px;font-size:18px;">${esc(orgName)} · ${esc(dateLabel)}</h2>
    ${a.html}${b.html}
    <p style="margin-top:20px;color:#3d3150;">${progressLine}</p>
  </div>`);
  const text = withSignoffText(`${orgName} · ${dateLabel}\n\n${a.text}\n\n${b.text}\n\n${progressLine}`);

  return {
    subject: `Keldra daily summary · ${orgName} · ${dateLabel}: ${unowned.length} unowned, ${overdue.length} past date`,
    html,
    text,
    unowned: unowned.length,
    overdue: overdue.length,
    progress,
  };
}

async function recipientsFor(admin: Admin, orgId: string, cfg: OrgConfig): Promise<string[]> {
  const listed = (cfg.daily_summary?.recipients ?? []).map(cleanEmail).filter((e): e is string => !!e);
  if (listed.length) return [...new Set(listed)];
  // Default: the org's own admins and managers.
  const { data: users } = await admin.from("users").select("id, role").eq("org_id", orgId).in("role", ["org_admin", "manager"]);
  const out: string[] = [];
  for (const u of users ?? []) {
    const { data } = await admin.auth.admin.getUserById(u.id as string);
    const e = cleanEmail(data.user?.email);
    if (e) out.push(e);
  }
  return [...new Set(out)];
}

// Called by the cron. Only orgs with daily_summary.enabled === true are even
// looked at; each sends once per local day, at its local hour (default 07:00
// Europe/Dublin), guarded by daily_summary_runs (org_id, local_date).
export async function runDailySummaries(admin: Admin, now = new Date()) {
  const apiKey = process.env.RESEND_API_KEY;
  const { data: rows, error } = await admin
    .from("org_config")
    .select("org_id, config")
    .eq("config->daily_summary->>enabled", "true");
  if (error) throw new Error(error.message);

  const results: { orgId: string; status: string }[] = [];
  for (const row of (rows ?? []) as { org_id: string; config: OrgConfig }[]) {
    const cfg = row.config ?? {};
    if (cfg.daily_summary?.enabled !== true) continue; // belt and braces
    const tz = cfg.daily_summary?.timezone || cfg.sequence?.timezone || DEFAULT_TZ;
    const hour = Number.isInteger(cfg.daily_summary?.hour) ? (cfg.daily_summary!.hour as number) : DEFAULT_HOUR;
    if (localHour(tz, now) !== hour) {
      results.push({ orgId: row.org_id, status: "not its hour" });
      continue;
    }
    const today = todayIn(tz, now);
    const { error: claimErr } = await admin.from("daily_summary_runs").insert({ org_id: row.org_id, local_date: today });
    if (claimErr) {
      results.push({ orgId: row.org_id, status: /duplicate|unique/i.test(claimErr.message) ? "already sent today" : `claim failed: ${claimErr.message}` });
      continue;
    }
    const finish = (status: string, recipients = 0, detail: string | null = null) =>
      admin.from("daily_summary_runs").update({ status, recipients, detail }).eq("org_id", row.org_id).eq("local_date", today);

    try {
      if (!apiKey) {
        await finish("skipped", 0, "RESEND_API_KEY not set");
        results.push({ orgId: row.org_id, status: "no RESEND_API_KEY" });
        continue;
      }
      const { data: org } = await admin.from("organisations").select("name").eq("id", row.org_id).maybeSingle<{ name: string }>();
      const blockers = await loadOpenBlockers(admin, row.org_id, cfg, now);
      const { count: progress } = await admin
        .from("site_events")
        .select("id", { count: "exact", head: true })
        .eq("org_id", row.org_id)
        .eq("kind", "progress")
        .gte("created_at", new Date(now.getTime() - DAY).toISOString());
      const to = await recipientsFor(admin, row.org_id, cfg);
      if (!to.length) {
        await finish("skipped", 0, "no recipients");
        results.push({ orgId: row.org_id, status: "no recipients" });
        continue;
      }
      const notes = await loadNoteProgress(admin, row.org_id, now);
      const mail = composeDailySummary(
        org?.name ?? "Your workspace",
        blockers,
        { summaryEvents: progress ?? 0, notes: notes.count, noteAuthors: notes.authors },
        today,
      );
      let sent = 0;
      for (const addr of to) {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: "Keldra <summary@reply.keldra.io>", to: [addr], subject: mail.subject, html: mail.html, text: mail.text }),
        });
        if (res.ok) sent++;
      }
      await finish(sent === to.length ? "sent" : "partial", sent, `${mail.unowned} unowned, ${mail.overdue} past date, ${mail.progress} progress`);
      results.push({ orgId: row.org_id, status: `sent ${sent}/${to.length}` });
    } catch (err) {
      await finish("failed", 0, (err as Error).message);
      results.push({ orgId: row.org_id, status: `failed: ${(err as Error).message}` });
    }
  }
  return results;
}
