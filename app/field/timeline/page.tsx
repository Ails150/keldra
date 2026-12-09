"use client";

import Link from "next/link";
import { orgQuery, Timeline, useWorkspace } from "../../_live/live-ui";
import { useOrgParam } from "../live-home";

// The project timeline on the phone: Scopey / site-summary events and notes,
// each marked with where it came from.
export default function FieldTimelinePage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <FieldTimeline org={org} />;
}

function FieldTimeline({ org }: { org: string | null }) {
  const { ws, error } = useWorkspace(org);
  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 26, lineHeight: 1.1 }}>
          Timeline
        </h1>
        {ws && <p className="mt-1 text-sm text-ink-mid">{ws.project ? ws.project.name : ws.orgName}</p>}
      </header>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {ws && <Timeline ws={ws} />}
      <Link
        href={`/field/note${orgQuery(org)}`}
        className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-accent-deep text-base font-semibold text-paper"
      >
        Add note
      </Link>
    </div>
  );
}
