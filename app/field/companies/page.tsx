"use client";

import Link from "next/link";
import { CompanyNames } from "../../_live/company-names";
import { orgQuery } from "../../_live/live-ui";
import { useOrgParam } from "../live-home";

// Phone: the workspace's company list, with "Correct a company name".

export default function CompaniesPage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return (
    <div className="space-y-4">
      <header>
        <Link href={`/field/blockers${orgQuery(org)}`} className="text-xs font-medium text-accent">← Blockers</Link>
        <h1 className="mt-2 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Companies</h1>
        <p className="text-xs text-ink-mid">One name per company. A corrected name counts as the same company in totals and duplicate checks.</p>
      </header>
      <div className="rounded-2xl border border-paper-line bg-paper-card p-4">
        <CompanyNames org={org} />
      </div>
    </div>
  );
}
