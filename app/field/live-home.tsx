"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CreateProject, orgQuery, useWorkspace } from "../_live/live-ui";
import MyFieldTasks from "./my-tasks";

// ?org= is only used by a superadmin looking at another workspace. Read it
// after mount (no useSearchParams, so the page needs no Suspense boundary).
export function useOrgParam(): string | null | undefined {
  const [org, setOrg] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    setOrg(new URLSearchParams(window.location.search).get("org"));
  }, []);
  return org;
}

export default function FieldLiveHome({ name }: { name: string | null }) {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <Home name={name} org={org} />;
}

function Home({ name, org }: { name: string | null; org: string | null }) {
  const { ws, error, reload } = useWorkspace(org);
  const q = orgQuery(org);
  const unowned = ws?.blockers.filter((b) => !b.owner).length ?? 0;
  const late = ws?.blockers.filter((b) => b.owner && b.overdue).length ?? 0;

  return (
    <div className="space-y-5">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-deep">
          {ws ? `${ws.orgName}${ws.project ? ` · ${ws.project.name}` : ""}` : "Keldra"}
        </p>
        <h1 className="mt-1 font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 28, lineHeight: 1.1 }}>
          {name ? `Hi, ${name.split(" ")[0]}` : "Hi"}
        </h1>
      </header>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {!org && <FinishSetupLink />}

      {ws && !ws.project && ws.canAdmin && <CreateProject org={org} onCreated={reload} />}

      <Link
        href={`/field/blocked${q}`}
        className="flex min-h-[64px] w-full items-center justify-center rounded-2xl bg-red-600 text-lg font-semibold text-paper shadow-[0_8px_24px_-8px_rgba(220,38,38,0.6)] active:bg-red-700"
      >
        I&apos;m blocked
      </Link>

      <Link
        href={`/field/progress${q}`}
        className="flex min-h-[56px] w-full items-center justify-center rounded-2xl border-2 border-accent-deep text-base font-semibold text-accent-deep"
      >
        Daily progress
      </Link>

      <div className="grid grid-cols-2 gap-3">
        <Link
          href={`/field/note${q}`}
          className="flex min-h-[56px] items-center justify-center rounded-2xl bg-accent-deep text-base font-semibold text-paper active:bg-accent"
        >
          Add note
        </Link>
        <Link
          href={`/field/timeline${q}`}
          className="flex min-h-[56px] items-center justify-center rounded-2xl border-2 border-paper-line text-base font-semibold text-ink"
        >
          Timeline
        </Link>
      </div>

      {ws && (
        <Link href={`/field/blockers${q}`} className="block">
          <div className="flex items-center justify-between rounded-2xl border border-paper-line bg-paper-card p-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Open blockers</p>
              <p className="mt-1 font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 32, lineHeight: 1 }}>
                {ws.blockers.length}
              </p>
              <p className="mt-1 text-xs text-ink-mid">
                {unowned} with no owner · {late} past their date
              </p>
            </div>
            <span className="text-2xl text-ink-mid">›</span>
          </div>
        </Link>
      )}

      <MyFieldTasks name={null} />
    </div>
  );
}

// Shown to an org admin of a self-serve workspace until first-run setup is done.
function FinishSetupLink() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    fetch("/api/setup", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setShow(!!d && d.selfServe === true && d.completed !== true))
      .catch(() => {});
  }, []);
  if (!show) return null;
  return (
    <Link
      href="/start"
      className="flex items-center justify-between rounded-2xl border border-accent/30 bg-accent/5 p-4 text-sm font-semibold text-accent-deep"
    >
      Finish setting up your workspace <span aria-hidden>›</span>
    </Link>
  );
}
