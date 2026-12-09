import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveWorkspace } from "@/lib/auth/workspace";
import { getOrgConfig, cleanText } from "@/lib/blockers/live";
import { REPLY_DOMAIN } from "@/lib/email/task-email";
import { seedSampleData } from "@/lib/org/sample-seed";
import { cleanSenderEntry, patchOrgConfig, type SelfServeConfig } from "@/lib/workspace/self-serve";

// First-run setup for a self-serve workspace (phone-first):
//   1. name the project  (POST /api/projects)
//   2. add areas / assets
//   3. copy the forwarding address
//   4. add a first note or blocker
// Plus "show me an example" (sample data only on that tap) and "done".

type Admin = ReturnType<typeof createAdminClient>;

async function state(admin: Admin, orgId: string) {
  const [orgR, projR, notesR, blockersR, cfg] = await Promise.all([
    admin.from("organisations").select("name, inbound_alias").eq("id", orgId).maybeSingle<{ name: string; inbound_alias: string | null }>(),
    admin.from("projects").select("id, name, areas").eq("org_id", orgId).order("created_at", { ascending: true }).limit(1).maybeSingle<{ id: string; name: string; areas: string[] | null }>(),
    admin.from("site_notes").select("id", { count: "exact", head: true }).eq("org_id", orgId),
    admin.from("blockers").select("id", { count: "exact", head: true }).eq("org_id", orgId),
    getOrgConfig(admin, orgId) as Promise<SelfServeConfig>,
  ]);
  const alias = orgR.data?.inbound_alias ?? null;
  return {
    orgName: orgR.data?.name ?? "Your workspace",
    address: alias ? `${alias}@${REPLY_DOMAIN}` : null,
    project: projR.data ? { id: projR.data.id, name: projR.data.name, areas: projR.data.areas ?? [] } : null,
    hasFirstEntry: (notesR.count ?? 0) + (blockersR.count ?? 0) > 0,
    addressCopied: cfg.setup?.address_copied === true,
    completed: cfg.setup?.completed === true,
    selfServe: cfg.self_serve === true,
    allowedSenders: (cfg.site_inbox?.allowed_senders ?? []).map(String),
  };
}

async function gate(request: NextRequest, org: string | null | undefined) {
  const ws = await resolveWorkspace(request, org);
  if ("error" in ws) return { res: NextResponse.json({ error: ws.error }, { status: ws.status }) };
  if (ws.actor.role !== "org_admin") {
    return { res: NextResponse.json({ error: "Only the workspace's org admin can run setup." }, { status: 403 }) };
  }
  return { orgId: ws.orgId };
}

export async function GET(request: NextRequest) {
  const g = await gate(request, request.nextUrl.searchParams.get("org"));
  if ("res" in g) return g.res;
  return NextResponse.json(await state(createAdminClient(), g.orgId));
}

export async function POST(request: NextRequest) {
  let body: { action?: string; areas?: unknown; email?: unknown; org?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const g = await gate(request, body.org);
  if ("res" in g) return g.res;
  const orgId = g.orgId;
  const admin = createAdminClient();

  switch (body.action) {
    case "areas": {
      const list = Array.isArray(body.areas) ? body.areas : [];
      const areas = [...new Set(list.map((a) => cleanText(a, 80)).filter((a): a is string => !!a))].slice(0, 200);
      const { data: proj } = await admin
        .from("projects")
        .select("id")
        .eq("org_id", orgId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (!proj) return NextResponse.json({ error: "Name your project first." }, { status: 400 });
      const { error } = await admin.from("projects").update({ areas }).eq("id", proj.id).eq("org_id", orgId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      break;
    }
    case "forward_from": {
      // "Which email will you forward from?" — a full address only (a work
      // address on another domain still gets in), added to allowed senders.
      const raw = String(body.email ?? "").trim();
      if (raw.startsWith("@")) return NextResponse.json({ error: "Enter the full email address you'll forward from." }, { status: 400 });
      const r = cleanSenderEntry(raw);
      if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
      const err = await patchOrgConfig(admin, orgId, (c) => {
        const list = (c.site_inbox?.allowed_senders ?? []).map(String);
        return { ...c, site_inbox: { ...(c.site_inbox ?? {}), allowed_senders: list.includes(r.ok) ? list : [...list, r.ok] } };
      });
      if (err) return NextResponse.json({ error: err }, { status: 500 });
      break;
    }
    case "address_copied": {
      const err = await patchOrgConfig(admin, orgId, (c) => ({ ...c, setup: { ...(c.setup ?? {}), address_copied: true } }));
      if (err) return NextResponse.json({ error: err }, { status: 500 });
      break;
    }
    case "complete": {
      const err = await patchOrgConfig(admin, orgId, (c) => ({ ...c, setup: { ...(c.setup ?? {}), completed: true } }));
      if (err) return NextResponse.json({ error: err }, { status: 500 });
      break;
    }
    case "ensure_address": {
      // Only for self-serve workspaces with no address yet (e.g. the alias
      // step failed at sign-up). Never changes an existing address.
      const cfg = (await getOrgConfig(admin, orgId)) as SelfServeConfig;
      if (cfg.self_serve !== true) return NextResponse.json({ error: "Not a self-serve workspace." }, { status: 400 });
      const { data: org } = await admin.from("organisations").select("name").eq("id", orgId).maybeSingle<{ name: string }>();
      const { error } = await admin.rpc("make_inbound_alias", { p_org_id: orgId, p_name: org?.name ?? "" });
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      break;
    }
    case "example": {
      // Sample data only when the person explicitly taps "Show me an example".
      try {
        await seedSampleData(orgId);
      } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 500 });
      }
      break;
    }
    default:
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }
  return NextResponse.json(await state(admin, orgId));
}
