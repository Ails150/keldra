"use client";

import { useEffect, useState } from "react";

/* "Which activity?" — search the workspace's programme by activity ID or name. */

export type PickedActivity = { id: string; code: string; name: string };

const input =
  "w-full min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent";

export function ActivityPicker({
  org,
  value,
  onChange,
  label = "Which activity? (optional)",
}: {
  org?: string | null;
  value: PickedActivity | null;
  onChange: (a: PickedActivity | null) => void;
  label?: string;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PickedActivity[]>([]);

  useEffect(() => {
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/programme/search?${new URLSearchParams({ ...(org ? { org } : {}), q })}`);
      const data = (await res.json().catch(() => ({}))) as { tasks?: PickedActivity[] };
      setHits(data.tasks ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, org]);

  return (
    <div className="text-xs text-ink-mid">
      {label}
      {value ? (
        <div className="mt-1 flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-card px-3 py-2 text-sm text-ink">
          <span>
            {value.code} · {value.name}
          </span>
          <button type="button" onClick={() => onChange(null)} className="text-xs font-semibold text-accent-deep">
            Change
          </button>
        </div>
      ) : (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the programme by ID or name" className={`${input} mt-1`} />
          {hits.length > 0 && (
            <ul className="mt-1 max-h-48 overflow-auto rounded-xl border border-paper-line bg-paper-card">
              {hits.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(t);
                      setQ("");
                      setHits([]);
                    }}
                    className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-paper"
                  >
                    {t.code} · {t.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
