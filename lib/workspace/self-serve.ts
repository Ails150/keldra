import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { getOrgConfig, type OrgConfig } from "@/lib/blockers/live";

type Admin = ReturnType<typeof createAdminClient>;

// Public mail providers: their domain must never become an allowed sender,
// or anyone with a free account there could file into the workspace.
export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com",
  "live.co.uk", "live.ie", "msn.com", "yahoo.com", "yahoo.co.uk", "yahoo.ie", "icloud.com",
  "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.co.uk",
  "zoho.com", "mail.com", "eircom.net", "btinternet.com", "sky.com", "virginmedia.com",
  "talktalk.net", "ntlworld.com", "yandex.com",
]);

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DOMAIN_RE = /^@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

// An allowed-sender entry: a full email, or "@domain" (not a public provider).
export function cleanSenderEntry(v: unknown): { ok: string } | { error: string } {
  const e = String(v ?? "").trim().toLowerCase();
  if (!e) return { error: "Empty entry." };
  if (e.startsWith("@")) {
    if (!DOMAIN_RE.test(e)) return { error: `"${e}" isn't a valid domain.` };
    if (FREE_MAIL_DOMAINS.has(e.slice(1))) {
      return { error: `${e} is a public mail provider, so anyone could use it. Add the full address instead.` };
    }
    return { ok: e };
  }
  if (!EMAIL_RE.test(e)) return { error: `"${e}" isn't a valid email address.` };
  return { ok: e };
}

// The person who signed up, plus their own company domain (if it isn't a
// public mail provider).
export function defaultAllowedSenders(email: string): string[] {
  const e = email.trim().toLowerCase();
  const out = [e];
  const domain = e.split("@")[1];
  if (domain && !FREE_MAIL_DOMAINS.has(domain)) out.push(`@${domain}`);
  return out;
}

export const SETUP_DEFAULTS = {
  owner_emails: { enabled: false },
  daily_summary: { enabled: false, hour: 7, timezone: "Europe/London", recipients: [] as string[] },
};

export type SelfServeConfig = OrgConfig & {
  self_serve?: boolean;
  setup?: { completed?: boolean; address_copied?: boolean };
};

async function writeConfig(admin: Admin, orgId: string, config: SelfServeConfig): Promise<string | null> {
  const { data: row } = await admin.from("org_config").select("org_id").eq("org_id", orgId).maybeSingle();
  const { error } = row
    ? await admin.from("org_config").update({ config }).eq("org_id", orgId)
    : await admin.from("org_config").insert({ org_id: orgId, config });
  return error?.message ?? null;
}

// Give a NEW workspace its forwarding address and its starting settings:
// owner emails and the 7am summary OFF, the signer-up and their own domain
// allowed to forward, and first-run setup not yet done. Never used on an
// existing org.
export async function initSelfServeWorkspace(
  admin: Admin,
  orgId: string,
  companyName: string,
  signupEmail: string,
): Promise<{ alias: string | null; error: string | null }> {
  const { data: alias, error: aliasError } = await admin.rpc("make_inbound_alias", {
    p_org_id: orgId,
    p_name: companyName,
  });
  const cfg = (await getOrgConfig(admin, orgId)) as SelfServeConfig;
  const next: SelfServeConfig = {
    ...cfg,
    ...SETUP_DEFAULTS,
    site_inbox: { ...(cfg.site_inbox ?? {}), allowed_senders: defaultAllowedSenders(signupEmail) },
    self_serve: true,
    setup: { completed: false },
  };
  const cfgError = await writeConfig(admin, orgId, next);
  return {
    alias: typeof alias === "string" ? alias : null,
    error: aliasError?.message ?? cfgError,
  };
}

// Change only the self-serve keys of an org's config, keeping everything else.
export async function patchOrgConfig(
  admin: Admin,
  orgId: string,
  patch: (cfg: SelfServeConfig) => SelfServeConfig,
): Promise<string | null> {
  // Read strictly: if the current settings can't be read, write nothing (a
  // failed read must never be mistaken for empty settings and wipe them).
  const { data, error } = await admin.from("org_config").select("config").eq("org_id", orgId).maybeSingle<{ config: SelfServeConfig | null }>();
  if (error) return `Couldn't read the current settings, so nothing was changed: ${error.message}`;
  return writeConfig(admin, orgId, patch((data?.config ?? {}) as SelfServeConfig));
}

export async function setupNeeded(admin: Admin, orgId: string): Promise<boolean> {
  const cfg = (await getOrgConfig(admin, orgId)) as SelfServeConfig;
  return cfg.self_serve === true && cfg.setup?.completed !== true;
}

// A real customer workspace (as opposed to a demo / sample org): it has its own
// forwarding address, or was created through self-serve sign-up. Real
// workspaces never offer "Start with sample data" or the CSV onboarding wizard.
export async function isRealWorkspace(admin: Admin, orgId: string): Promise<boolean> {
  const { data } = await admin.from("organisations").select("inbound_alias").eq("id", orgId).maybeSingle<{ inbound_alias: string | null }>();
  if (data?.inbound_alias) return true;
  const cfg = (await getOrgConfig(admin, orgId)) as SelfServeConfig;
  return cfg.self_serve === true;
}
