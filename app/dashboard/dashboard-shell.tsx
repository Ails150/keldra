"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { WizardData, ViewingRole, ViewingAs } from "../onboarding/types";
import SignOutButton from "../sign-out-button";
import { deriveOrgColour, getInitials, roleLabel } from "./utils";
import { seedDemoStore, DEMO_VIEWING_AS } from "./lib/demo-seed";
import { saveBaseline } from "./lib/baseline-seed";
import type { LoadedDashboard } from "@/lib/org/dashboard-data";
import { DemoProvider } from "./demo-store";
import { DemoControls, FieldLink } from "./demo-controls";
import { GuidedTour } from "./guided-tour";
import { CreateProject, useWorkspace } from "../_live/live-ui";
import { getWorkspaceId, DEFAULT_WORKSPACE } from "@/lib/supabase/mer-field";
import {
  type ActionPayload,
  type BlockerMap,
  applyAction,
  hydrateFromProject,
  readBlockerState,
  setSitOnToday,
  writeBlockerState,
} from "./lib/blocker-state";
import TodayView from "./views/today";
import PeopleView from "./views/people";
import AssetsView from "./views/assets";
import ConstraintsView from "./views/constraints";
import ActivityView from "./views/activity-view";
import FunnelView from "./views/funnel-view";
import ScheduleView from "./views/schedule";
import IntelligenceView from "./views/intelligence";
import AuditView from "./views/audit";
import MapView from "./views/map-view";
import InviteOrgModal from "./views/invite-org-modal";
import BlockerDetailPanel from "./views/blocker-detail-panel";
import PlannedVsActualView from "./views/planned-vs-actual";
import HoldingBackView from "./views/holding-back";
import OverviewView from "./views/overview";
import GatesView from "./views/gates";

type Tab =
  | "gates"
  | "overview"
  | "today"
  | "variance"
  | "funnel"
  | "people"
  | "holding-back"
  | "assets"
  | "constraints"
  | "promises"
  | "schedule"
  | "map"
  | "intelligence"
  | "audit";

// Visible nav tabs. variance/funnel/map are intentionally omitted here — their
// views still render (see the tab blocks below) and can be reached via Smart
// Alert routing; they're just off the nav for the director-facing demo.
const TABS: { id: Tab; label: string }[] = [
  { id: "gates", label: "Gates" },
  { id: "today", label: "Today" },
  { id: "overview", label: "Overview" },
  { id: "people", label: "People" },
  { id: "holding-back", label: "Holding back" },
  { id: "assets", label: "Assets" },
  { id: "constraints", label: "Constraints" },
  { id: "intelligence", label: "Intelligence" },
  { id: "audit", label: "Audit" },
];

type RoleOption = {
  orgName: string;
  orgType: string;
  role: ViewingRole;
  caption: string;
};

const DEMO_ROLE_OPTIONS: RoleOption[] = [
  {
    orgName: "Main Contractor",
    orgType: "main-contractor",
    role: "main-contractor",
    caption: "Sees everything across the project",
  },
  {
    orgName: "MEP Sub",
    orgType: "subcontractor",
    role: "subcontractor",
    caption: "Only MEP Sub-owned items + interfaces with Main Contractor",
  },
  {
    orgName: "Hyperscaler X",
    orgType: "client",
    role: "client",
    caption: "Org-level rollups and sign-off queue only",
  },
  {
    orgName: "Design Studio",
    orgType: "design",
    role: "design",
    caption: "Design-driven constraints and RFIs only",
  },
];

export default function DashboardShell({
  userEmail,
  orgBadge,
  showDemo = true,
  canInvite = false,
  canWrite = true,
  dbDashboard,
  userName = null,
  realWorkspace = false,
  programmeCount = 0,
}: {
  userEmail: string;
  orgBadge?: string | null;
  // The signed-in person's name, shown in the header (email as the tooltip).
  userName?: string | null;
  // A real customer workspace: no sample data or CSV wizard on the empty state.
  realWorkspace?: boolean;
  programmeCount?: number;
  // When present, the dashboard renders from the org's DB rows (built server-
  // side) instead of the synthetic demo seed.
  dbDashboard?: LoadedDashboard;
  // The synthetic demo is the ANONYMOUS (logged-out) path only. Every logged-in
  // org renders from its own DB (dbDashboard) or, with no data yet, a clean
  // empty state — never this seed.
  showDemo?: boolean;
  // org_admin / superadmin → can open the "Invite people" panel.
  canInvite?: boolean;
  // false for viewers (read-only) — hides write affordances.
  canWrite?: boolean;
}) {
  const [project, setProject] = useState<WizardData | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("gates");
  const [viewingAs, setViewingAs] = useState<ViewingAs | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [blockerMap, setBlockerMap] = useState<BlockerMap | null>(null);
  const [activeBlockerId, setActiveBlockerId] = useState<string | null>(null);
  const [assetFilter, setAssetFilter] = useState<string[] | null>(null);
  const [mapZone, setMapZone] = useState<string | null>(null);
  const [selectedGate, setSelectedGate] = useState<string>("C");

  // generic-demo lock: always seed synthetic data and ignore any cached real
  // ingest or stored viewing-as. The demo can only ever show the synthetic org.
  useEffect(() => {
    // Authenticated org with DB data → render from the DB (hydrate the local
    // stores the views read, from server-built rows).
    if (dbDashboard) {
      saveBaseline(dbDashboard.baseline);
      writeBlockerState(dbDashboard.blockerMap);
      setBlockerMap(dbDashboard.blockerMap);
      setViewingAs(dbDashboard.project.viewingAs);
      setProject(dbDashboard.project);
      return;
    }
    // Real org with no DB data → empty state. Anon/demo → the synthetic seed.
    if (!showDemo) {
      setProject(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const proj = await seedDemoStore();
        if (cancelled) return;
        setProject(proj);
        setViewingAs(DEMO_VIEWING_AS);
      } catch {
        if (!cancelled) setProject(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showDemo, dbDashboard]);

  const fromDb = !!dbDashboard;

  // Reflect the workspace id in the dashboard URL (?w=…) so it's shareable and
  // the Field-mode link/QR always carries the current workspace.
  useEffect(() => {
    try {
      const id = getWorkspaceId();
      // Only surface ?w= for a private (non-default) workspace — keep the plain
      // shared-default URL clean.
      const params = new URLSearchParams(window.location.search);
      if (id !== DEFAULT_WORKSPACE && params.get("w") !== id) {
        params.set("w", id);
        window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
      }
    } catch {
      /* ignore */
    }
  }, []);

  // Hydrate blocker state once the project is known.
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    const existing = readBlockerState();
    if (existing) {
      setBlockerMap(existing);
      return;
    }
    (async () => {
      const fresh = await hydrateFromProject(project);
      if (cancelled) return;
      writeBlockerState(fresh);
      setBlockerMap(fresh);
    })();
    return () => {
      cancelled = true;
    };
  }, [project]);

  // Pick up blocker changes written by another tab (e.g. /field captures on the
  // same device) so they appear live without a manual refresh.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === "keldra_blocker_state") {
        const next = readBlockerState();
        if (next) setBlockerMap(next);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const actorName = useMemo(() => {
    if (!project) return userEmail || "Demo user";
    const first = (project.uploads.team ?? []).find(
      (p) => (p?.email ?? "").toString().trim().toLowerCase() === userEmail.toLowerCase(),
    );
    if (first && first.name) return first.name as string;
    // Fall back to the first person from the org the user is currently viewing as.
    const own = (project.uploads.team ?? []).find(
      (p) => (p?.organisation ?? "").toString().toLowerCase().includes((viewingAs?.orgName ?? "").toLowerCase()),
    );
    if (own && own.name) return own.name as string;
    return userEmail || "Demo user";
  }, [project, userEmail, viewingAs]);

  const openBlocker = useCallback((id: string) => {
    setActiveBlockerId(id);
  }, []);
  const closeBlocker = useCallback(() => setActiveBlockerId(null), []);

  // Selection mechanism for the gate ladder: jump to the Gates tab with a
  // specific gate pre-selected. Today's gate banner calls this with "C".
  const openGate = useCallback((gateId: string) => {
    setSelectedGate(gateId);
    setTab("gates");
  }, []);

  const runBlockerAction = useCallback(
    async (id: string, actionId: string, payload?: ActionPayload) => {
      setBlockerMap((current) => {
        if (!current) return current;
        // Run async and write afterwards.
        void (async () => {
          const next = await applyAction(current, id, actionId, actorName, payload);
          writeBlockerState(next);
          setBlockerMap(next);
        })();
        return current;
      });
    },
    [actorName],
  );

  const toggleSit = useCallback((id: string, on: boolean) => {
    setBlockerMap((current) => {
      if (!current) return current;
      const next = setSitOnToday(current, id, on);
      writeBlockerState(next);
      return next;
    });
  }, []);

  // Owner-only privacy toggle. Persists to the DB (server asserts the blocker
  // belongs to the caller's org), then reflects it locally for the badge/toggle.
  const setBlockerVisibility = useCallback(async (id: string, visibility: "shared" | "org_private") => {
    const res = await fetch("/api/blockers/visibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blockerId: id, visibility }),
    });
    if (!res.ok) return;
    setBlockerMap((current) => (current && current[id] ? { ...current, [id]: { ...current[id], visibility } } : current));
  }, []);

  const resetBlockers = useCallback(async () => {
    if (!project) return;
    const fresh = await hydrateFromProject(project);
    writeBlockerState(fresh);
    setBlockerMap(fresh);
    setActiveBlockerId(null);
  }, [project]);

  const jumpToAssets = useCallback((ids: string[]) => {
    setAssetFilter(ids.length > 0 ? ids : null);
    setActiveBlockerId(null);
    setTab("assets");
  }, []);

  // Routes a Smart Alert action_target ("blocker:<id>", "asset:<id>",
  // "person:<name>", "filter:unowned", "tab:<name>") to the right view.
  const handleAlertAction = useCallback(
    (target: string) => {
      const idx = target.indexOf(":");
      const kind = idx === -1 ? target : target.slice(0, idx);
      const value = idx === -1 ? "" : target.slice(idx + 1);
      switch (kind) {
        case "blocker":
          if (value) openBlocker(value);
          break;
        case "asset":
          if (value) jumpToAssets([value]);
          break;
        case "person":
          setTab("people");
          break;
        case "filter": // e.g. filter:unowned — surfaced on the constraints view
          setTab("constraints");
          break;
        case "zone": // zone:<zone_id> — open the map, highlight the zone
          setMapZone(value || null);
          setTab("map");
          break;
        case "tab":
          if (TABS.some((t) => t.id === value)) setTab(value as Tab);
          break;
        default:
          break;
      }
    },
    [openBlocker, jumpToAssets],
  );

  // Role options for the switcher — always offer the four demo personas, but
  // if the originating org isn't Main Contractor, surface it as a fifth option so
  // Commissioning Lead can also flip back into his real org's view.
  const roleOptions = useMemo<RoleOption[]>(() => {
    const base = DEMO_ROLE_OPTIONS;
    if (!project) return base;
    const own = project.org.name?.trim();
    if (!own) return base;
    const alreadyListed = base.some(
      (o) => o.orgName.toLowerCase() === own.toLowerCase(),
    );
    if (alreadyListed) return base;
    return [
      {
        orgName: own,
        orgType: project.org.type ?? "main-contractor",
        role: project.viewingAs?.role ?? "main-contractor",
        caption: "Your organisation — default view",
      },
      ...base,
    ];
  }, [project]);

  if (project === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center text-ink-mid">
        Loading…
      </div>
    );
  }

  if (project === null) {
    return (
      <EmptyState
        userEmail={userEmail}
        orgBadge={orgBadge}
        canInvite={canInvite}
        userName={userName}
        realWorkspace={realWorkspace}
        programmeCount={programmeCount}
      />
    );
  }

  const userInitial = (userName || userEmail || "U").trim()[0].toUpperCase();
  const active = viewingAs ?? project.viewingAs;
  const activeColour = deriveOrgColour(active.orgName);

  return (
    <DemoProvider>
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-paper-line bg-paper/85 backdrop-blur">
        <div
          className="mx-auto flex items-center justify-between gap-4 px-8 py-4"
          style={{ maxWidth: 1600 }}
        >
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex flex-col gap-1">
              <span
                className="font-[family-name:var(--font-fraunces)] font-semibold text-ink"
                style={{ fontSize: 22, lineHeight: 1 }}
              >
                Keldra<span style={{ color: "var(--accent)" }}>.</span>
              </span>
              <span
                className="font-mono font-semibold uppercase text-accent-deep"
                style={{
                  fontFamily: "var(--font-geist-mono, ui-monospace, monospace)",
                  fontSize: 9,
                  letterSpacing: "0.14em",
                  lineHeight: 1,
                }}
              >
                Key Evidence. Live Data. Real Accountability.
              </span>
            </div>
            <span className="hidden sm:inline text-ink-mid/60">·</span>
            <span className="hidden sm:inline text-sm font-medium text-ink truncate">
              {project.project.name || "Untitled project"}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <DemoControls />
            <FieldLink />
            {canInvite && (
              <Link
                href="/dashboard/people"
                className="hidden md:inline-flex items-center gap-2 rounded-xl border border-paper-line bg-paper-card px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent"
              >
                Team
              </Link>
            )}
            {canInvite && (
              <Link
                href="/dashboard/settings"
                className="hidden md:inline-flex items-center gap-2 rounded-xl border border-paper-line bg-paper-card px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent"
              >
                Settings
              </Link>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="hidden md:inline-flex items-center gap-2 rounded-xl border border-paper-line bg-paper-card px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent"
              >
                <span aria-hidden>＋</span> Tag in another organisation
              </button>
            )}
            {orgBadge && (
              <span
                className="hidden md:inline-flex items-center rounded-full bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent-deep"
                title={`Signed in to ${orgBadge}`}
              >
                {orgBadge}
              </span>
            )}
            <span className="hidden md:inline text-xs text-ink-mid" title={userEmail}>{userName || userEmail}</span>
            <div
              className="flex h-9 w-9 items-center justify-center rounded-full bg-accent text-paper font-semibold text-sm"
              title={userName ? `${userName} · ${userEmail}` : userEmail}
            >
              {userInitial}
            </div>
            <SignOutButton />
          </div>
        </div>

        <div
          className="mx-auto flex items-center justify-between gap-4 px-8 pb-3"
          style={{ maxWidth: 1600 }}
        >
          <div className="relative">
            <button
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              className="flex items-center gap-2 rounded-full border border-paper-line bg-paper-card px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent"
            >
              <span className="text-ink-mid">Viewing as:</span>
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-paper"
                style={{ backgroundColor: activeColour }}
              >
                {getInitials(active.orgName)}
              </span>
              <span className="text-ink">{active.orgName}</span>
              <span className="text-ink-mid">·</span>
              <span className="text-ink-mid">{roleLabel(active.role)}</span>
              <span className="text-ink-mid">▾</span>
            </button>

            {switcherOpen && (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setSwitcherOpen(false)}
                />
                <div className="absolute left-0 top-full z-20 mt-2 w-80 rounded-2xl border border-paper-line bg-paper-card shadow-[0_12px_40px_-12px_rgba(26,15,43,0.25)]">
                  <p className="px-4 pt-3 text-[10px] font-semibold uppercase tracking-wider text-ink-mid">
                    Switch perspective
                  </p>
                  <ul className="py-1">
                    {roleOptions.map((o) => {
                      const isActive =
                        o.orgName === active.orgName && o.role === active.role;
                      return (
                        <li key={`${o.orgName}-${o.role}`}>
                          <button
                            type="button"
                            onClick={() => {
                              setViewingAs({
                                orgName: o.orgName,
                                orgType: o.orgType,
                                role: o.role,
                              });
                              setSwitcherOpen(false);
                            }}
                            className={`flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-paper-warm ${
                              isActive ? "bg-paper-warm" : ""
                            }`}
                          >
                            <span
                              className="mt-0.5 inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-paper"
                              style={{ backgroundColor: deriveOrgColour(o.orgName) }}
                            >
                              {getInitials(o.orgName)}
                            </span>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-ink truncate">
                                {o.orgName}
                                <span className="ml-2 text-xs font-normal text-ink-mid">
                                  · {roleLabel(o.role)}
                                </span>
                              </p>
                              <p className="text-xs text-ink-mid leading-snug">
                                {o.caption}
                              </p>
                            </div>
                            {isActive && (
                              <span className="text-accent text-sm">✓</span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </>
            )}
          </div>

          <nav className="flex items-center gap-1 overflow-x-auto">
            {TABS.map((t) => {
              const isActive = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-ink text-paper"
                      : "text-ink-mid hover:bg-paper-warm hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="flex-1 py-8">
        {tab === "gates" && (
          <GatesView
            selectedGate={selectedGate}
            onSelectGate={setSelectedGate}
            fromDb={fromDb}
            dbGates={dbDashboard?.gates}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
          />
        )}
        {tab === "overview" && (
          <OverviewView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
            fromDb={fromDb}
          />
        )}
        {tab === "today" && <TodayView onOpenGate={openGate} />}
        {tab === "variance" && <PlannedVsActualView />}
        {tab === "funnel" && (
          <FunnelView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onAlertAction={handleAlertAction}
          />
        )}
        {tab === "people" && (
          <PeopleView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
          />
        )}
        {tab === "holding-back" && (
          <HoldingBackView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
          />
        )}
        {tab === "assets" && (
          <AssetsView
            project={project}
            viewingAs={active}
            highlightIds={assetFilter}
            onClearHighlight={() => setAssetFilter(null)}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
            dbGates={dbDashboard?.gates}
          />
        )}
        {tab === "constraints" && (
          <ConstraintsView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
          />
        )}
        {tab === "promises" && (
          <ActivityView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
            onAlertAction={handleAlertAction}
          />
        )}
        {tab === "schedule" && (
          <ScheduleView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
          />
        )}
        {tab === "map" && (
          <MapView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
            onOpenBlocker={openBlocker}
            onAlertAction={handleAlertAction}
            highlightZone={mapZone}
          />
        )}
        {tab === "intelligence" && (
          <IntelligenceView
            project={project}
            viewingAs={active}
            blockerMap={blockerMap}
          />
        )}
        {tab === "audit" && (
          <AuditView
            project={project}
            viewingAs={active}
            onResetBlockers={resetBlockers}
          />
        )}
      </main>

      {inviteOpen && (
        <InviteOrgModal
          activeRole={active.role}
          onClose={() => setInviteOpen(false)}
        />
      )}


      {activeBlockerId && blockerMap && blockerMap[activeBlockerId] && (
        <BlockerDetailPanel
          blocker={blockerMap[activeBlockerId]}
          team={project.uploads.team}
          viewingAs={active}
          onClose={closeBlocker}
          onAction={(actionId, payload) =>
            runBlockerAction(activeBlockerId, actionId, payload)
          }
          onToggleSit={(on) => toggleSit(activeBlockerId, on)}
          onJumpToAssets={jumpToAssets}
          canWrite={canWrite}
          onSetVisibility={(v) => setBlockerVisibility(activeBlockerId, v)}
        />
      )}

      <GuidedTour onGoToday={() => setTab("today")} onOpenGateC={() => openGate("C")} />
    </div>
    </DemoProvider>
  );
}

function EmptyState({
  userEmail,
  orgBadge,
  canInvite,
  userName,
  realWorkspace,
  programmeCount = 0,
}: {
  userEmail: string;
  orgBadge?: string | null;
  canInvite?: boolean;
  userName?: string | null;
  realWorkspace?: boolean;
  programmeCount?: number;
}) {
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  // The live workspace (project, forwarded-summary blockers). Errors (e.g. a
  // superadmin with no org picked) just hide the panel.
  const { ws, reload } = useWorkspace(null);

  async function startWithSampleData() {
    setSeeding(true);
    setSeedError(null);
    const res = await fetch("/api/admin/seed-sample", { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setSeeding(false);
      setSeedError(data.error ?? "Couldn't load sample data.");
      return;
    }
    // Re-render the dashboard against the freshly-seeded org data.
    window.location.reload();
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-paper-line px-8 py-5">
        <span
          className="font-[family-name:var(--font-fraunces)] font-semibold text-ink"
          style={{ fontSize: 24, lineHeight: 1 }}
        >
          Keldra
        </span>
        <div className="flex items-center gap-4">
          {orgBadge && (
            <span
              className="inline-flex items-center rounded-full bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent-deep"
              title={`Signed in to ${orgBadge}`}
            >
              {orgBadge}
            </span>
          )}
          {canInvite && (
            <Link
              href="/dashboard/people"
              className="rounded-xl border border-paper-line bg-paper-card px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent"
            >
              Team
            </Link>
          )}
          <span className="text-sm text-ink-mid" title={userEmail}>{userName || userEmail}</span>
          <SignOutButton />
        </div>
      </header>

      {realWorkspace ? (
        <RealWorkspaceStart orgName={orgBadge ?? "your workspace"} userName={userName ?? null} programmeCount={programmeCount} />
      ) : (
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
        <h1
          className="font-[family-name:var(--font-fraunces)] font-semibold text-ink"
          style={{ fontSize: 40, lineHeight: 1.1 }}
        >
          No project yet
        </h1>
        <p
          className="mt-3 max-w-md font-[family-name:var(--font-fraunces)] italic text-ink-mid"
          style={{ fontSize: 17, lineHeight: 1.5 }}
        >
          Run the onboarding wizard to import your team, asset register and
          constraint log. Keldra will wire up your dashboard from the CSVs.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          {canInvite && (
            <button
              type="button"
              onClick={startWithSampleData}
              disabled={seeding}
              className="inline-flex items-center gap-2 rounded-xl bg-accent px-6 py-3 text-sm font-medium text-paper transition-colors hover:bg-accent-deep disabled:opacity-60"
            >
              {seeding ? "Loading sample data…" : "Start with sample data"}
            </button>
          )}
          <Link
            href="/start"
            className="inline-flex items-center gap-2 rounded-xl border border-paper-line bg-paper-card px-6 py-3 text-sm font-medium text-ink transition-colors hover:border-accent hover:text-accent"
          >
            Set up your first project →
          </Link>
        </div>
        {seedError && <p className="mt-3 text-sm text-red-600">{seedError}</p>}

        {ws && (
          <div className="mt-10 w-full max-w-md space-y-3 text-left">
            {ws.project ? (
              <p className="rounded-2xl border border-paper-line bg-paper-card p-4 text-sm text-ink">
                Project: <span className="font-semibold">{ws.project.name}</span>
              </p>
            ) : (
              ws.canAdmin && <CreateProject onCreated={reload} />
            )}
            <Link
              href="/dashboard/site-inbox"
              className="flex items-center justify-between rounded-2xl border border-paper-line bg-paper-card p-4 text-sm text-ink hover:border-accent"
            >
              <span>
                <span className="font-semibold">Site inbox</span>
                <span className="block text-xs text-ink-mid">
                  {ws.blockers.filter((b) => !b.owner).length} without an owner · {ws.unfiled.length} unfiled
                  {ws.address ? ` · forward to ${ws.address}` : ""}
                </span>
              </span>
              <span aria-hidden>›</span>
            </Link>
            <Link
              href="/field"
              className="flex min-h-[48px] items-center justify-center rounded-2xl bg-red-600 text-sm font-semibold text-paper md:hidden"
            >
              Phone view · I&apos;m blocked
            </Link>
          </div>
        )}
      </main>
      )}
    </div>
  );
}

// Real workspaces: one path, in order. Each step shows as done once it is.
function RealWorkspaceStart({ orgName, userName, programmeCount }: { orgName: string; userName: string | null; programmeCount: number }) {
  const { ws, error, reload } = useWorkspace(null);
  const hasProject = !!ws?.project;
  const hasProgramme = programmeCount > 0;
  const unowned = ws?.blockers.filter((b) => !b.owner).length ?? 0;
  const step = (n: number, done: boolean, active: boolean) =>
    `flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
      done ? "bg-accent-deep text-paper" : active ? "border-2 border-accent-deep text-accent-deep" : "border border-paper-line text-ink-mid"
    }`;
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-6 py-14">
      <h1 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 36, lineHeight: 1.1 }}>
        {userName ? `Welcome, ${userName.split(" ")[0]}` : "Welcome"}
      </h1>
      <p className="mt-2 text-base text-ink-mid">Three steps to get {orgName} running on Keldra.</p>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      {!ws && !error && <p className="mt-6 text-sm text-ink-mid">Loading…</p>}
      {ws && (
        <ol className="mt-8 space-y-4">
          <li className="rounded-2xl border border-paper-line bg-paper-card p-5">
            <div className="flex items-start gap-4">
              <span className={step(1, hasProject, !hasProject)}>{hasProject ? "✓" : "1"}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">Create your project</p>
                {hasProject ? (
                  <p className="mt-1 text-sm text-ink-mid">{ws.project!.name}</p>
                ) : ws.canAdmin ? (
                  <div className="mt-3">
                    <CreateProject onCreated={reload} />
                  </div>
                ) : (
                  <p className="mt-1 text-sm text-ink-mid">An org admin creates the project.</p>
                )}
              </div>
            </div>
          </li>
          <li className="rounded-2xl border border-paper-line bg-paper-card p-5">
            <div className="flex items-start gap-4">
              <span className={step(2, hasProgramme, hasProject && !hasProgramme)}>{hasProgramme ? "✓" : "2"}</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">Load your programme</p>
                <p className="mt-1 text-sm text-ink-mid">
                  {hasProgramme
                    ? `${programmeCount.toLocaleString("en-GB")} activities loaded.`
                    : "P6 XER, Excel or PDF. Activities, dates and baseline come straight in."}
                </p>
                {hasProject && (
                  <Link href="/dashboard/programme" className="mt-3 inline-block text-sm font-semibold text-accent hover:text-accent-deep">
                    {hasProgramme ? "Open programme →" : "Load your programme →"}
                  </Link>
                )}
              </div>
            </div>
          </li>
          <li className="rounded-2xl border border-paper-line bg-paper-card p-5">
            <div className="flex items-start gap-4">
              <span className={step(3, false, hasProject && hasProgramme)}>3</span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">Open site inbox</p>
                <p className="mt-1 text-sm text-ink-mid">
                  {ws.blockers.length} open blocker{ws.blockers.length === 1 ? "" : "s"} · {unowned} without an owner · {ws.unfiled.length} unfiled
                  {ws.address ? ` · forward site summaries to ${ws.address}` : ""}
                </p>
                <Link href="/dashboard/site-inbox" className="mt-3 inline-block text-sm font-semibold text-accent hover:text-accent-deep">
                  Open site inbox →
                </Link>
              </div>
            </div>
          </li>
        </ol>
      )}
      {(
        <nav className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold">
          <Link href="/dashboard/holding-back" className="text-accent hover:text-accent-deep">
            Holding back →
          </Link>
          <Link href="/dashboard/people" className="text-accent hover:text-accent-deep">
            People →
          </Link>
          <Link href="/dashboard/audit" className="text-accent hover:text-accent-deep">
            Audit →
          </Link>
        </nav>
      )}
      <Link
        href="/field"
        className="mt-8 flex min-h-[48px] items-center justify-center rounded-2xl border-2 border-paper-line text-sm font-semibold text-ink md:hidden"
      >
        Phone view
      </Link>
    </main>
  );
}
