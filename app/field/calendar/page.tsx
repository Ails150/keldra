"use client";

import Link from "next/link";
import { orgQuery } from "../../_live/live-ui";
import { useProgramme } from "../../_live/programme-data";
import { SiteCalendar } from "../../_live/site-calendar";
import { useOrgParam } from "../live-home";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Phone: the project's site calendar — public holidays and shutdown periods
// (e.g. the Christmas close). Forecasts skip these days.

export default function CalendarPage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <Calendar org={org} />;
}

function Calendar({ org }: { org: string | null }) {
  const { data, error, reload } = useProgramme(org);
  const q = orgQuery(org);
  return (
    <div className="space-y-4">
      <header>
        <Link href={`/field/progress${q}`} className="text-xs font-medium text-accent">← Daily progress</Link>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Site calendar</h1>
        <p className="text-xs text-ink-mid">Forecasts, working days left and men needed skip weekends, these public holidays and any shutdowns.</p>
      </header>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-mid">Loading…</p>}
      {data && !data.project && <p className="text-sm text-ink-mid">Create the project first.</p>}
      {data && data.project && (
        <div className="rounded-2xl border border-paper-line bg-paper-card p-4">
          <SiteCalendar settings={data.settings as Record<string, any>} org={org} today={data.today} canEdit={!!data.canSetOwner} onSaved={reload} phone />
        </div>
      )}
    </div>
  );
}
