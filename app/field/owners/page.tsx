"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { orgQuery } from "../../_live/live-ui";
import { useProgramme } from "../../_live/programme-data";
import { BulkOwners } from "../../_live/bulk-owners";
import { NO_COMPANY, companyCounts, matchesCompany } from "../../_live/programme-groups";
import { useOrgParam } from "../live-home";

// Phone: set the accountable person and company on many activities at once —
// a WBS group (any level) or a filtered list. One unchangeable record per
// activity, with the name and time.

export default function OwnersPage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <Owners org={org} />;
}

function Owners({ org }: { org: string | null }) {
  const { data, error, reload } = useProgramme(org);
  const [search, setSearch] = useState("");
  const [company, setCompany] = useState("");
  const q = orgQuery(org);
  const companies = useMemo(() => (data ? companyCounts(data.tasks) : []), [data]);
  const s = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (data?.tasks ?? []).filter(
        (t) => matchesCompany(t, company) && (!s || t.code.toLowerCase().includes(s) || t.name.toLowerCase().includes(s)),
      ),
    [data, company, s],
  );
  const label =
    [s ? `search "${search.trim()}"` : "", company ? `company: ${company}` : ""].filter(Boolean).join(", ") || "all activities";
  const noOwner = data ? data.tasks.filter((t) => !t.owner).length : 0;

  return (
    <div className="space-y-4">
      <header>
        <Link href={`/field/progress${q}`} className="text-xs font-medium text-accent">← Daily progress</Link>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Set owners in bulk</h1>
        {data?.project && (
          <p className="text-xs text-ink-mid">
            {data.project.name} · {data.tasks.length - noOwner} of {data.tasks.length} activities have an owner
          </p>
        )}
      </header>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-ink-mid">Loading…</p>}
      {data && !data.canSetOwner && <p className="text-sm text-ink-mid">Only an admin or manager can set activity owners.</p>}
      {data && data.canSetOwner && !data.tasks.length && (
        <p className="text-sm text-ink-mid">No programme loaded yet.</p>
      )}
      {data && data.canSetOwner && data.tasks.length > 0 && (
        <>
          <details className="rounded-2xl border border-paper-line bg-paper-card p-3">
            <summary className="text-sm font-medium text-ink">Filter the list ({shown.length} shown)</summary>
            <div className="mt-3 space-y-2">
              <input
                className="w-full min-h-[44px] rounded-xl border border-paper-line bg-paper px-3 text-base text-ink"
                placeholder="Activity ID or name"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="w-full min-h-[44px] rounded-xl border border-paper-line bg-paper px-3 text-base text-ink"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              >
                <option value="">All companies</option>
                {companies.map((c) => (
                  <option key={c.company ?? NO_COMPANY} value={c.company ?? NO_COMPANY}>
                    {c.company ?? NO_COMPANY} ({c.count})
                  </option>
                ))}
              </select>
            </div>
          </details>
          <div className="rounded-2xl border border-paper-line bg-paper-card p-4">
            <BulkOwners data={data} org={org} shown={shown} shownLabel={`Filtered list: ${label}`} onDone={reload} phone />
          </div>
        </>
      )}
    </div>
  );
}
