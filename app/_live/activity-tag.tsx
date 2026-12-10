"use client";

import { useState } from "react";

/* Red / Yellow / Green tag on a programme activity. Uses the existing tag
   ladder: tick off the checklist, then advance Red → Yellow → Green. Every
   step is in the tag's hash-chained history. */

type Item = { label: string; status: "approved" | "outstanding"; owner: string };
export type ActivityTagData = {
  assetId: string;
  tag: "red" | "yellow" | "green";
  status: string;
  owner: string | null;
  ownerOrg: string | null;
  targetDate: string | null;
  achievedDate: string | null;
  checklist: Item[];
  history: { seq: number; type: string; by: string | null; at: string; what: string | null }[];
};

const COLOURS: Record<string, string> = {
  red: "bg-red-600 text-white",
  yellow: "bg-amber-400 text-ink",
  green: "bg-emerald-600 text-white",
};
const STATUS: Record<string, string> = { achieved: "Achieved", in_progress: "In progress", late: "Late", blocked: "Blocked" };
const fmtDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtAt = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

export function TagChip({ tag }: { tag: "red" | "yellow" | "green" }) {
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${COLOURS[tag]}`}>{tag}</span>;
}

export function ActivityTagCard({
  org,
  taskId,
  tag,
  freeTags,
  canEdit,
  onChanged,
}: {
  org?: string | null;
  taskId: string;
  tag: ActivityTagData | null;
  freeTags: { assetId: string; tag: "red" | "yellow" | "green" }[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickExisting, setPickExisting] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  async function post(url: string, body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) return setError(d.error ?? "Couldn't save.");
    onChanged();
  }

  if (!tag) {
    if (!canEdit) return <p className="text-sm text-ink-mid">No tag on this activity.</p>;
    return (
      <div className="space-y-2">
        <p className="text-sm text-ink-mid">No tag on this activity yet.</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => post("/api/programme/tag", { org: org ?? undefined, taskId })}
          className="min-h-[44px] w-full rounded-xl bg-red-600 text-sm font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Starting…" : "Start a Red tag"}
        </button>
        {freeTags.length > 0 && (
          <div className="flex gap-2">
            <select value={pickExisting} onChange={(e) => setPickExisting(e.target.value)} className="min-h-[44px] flex-1 rounded-xl border border-paper-line bg-paper-card px-3 text-sm text-ink">
              <option value="">Or link an existing tag…</option>
              {freeTags.map((t) => (
                <option key={t.assetId} value={t.assetId}>
                  {t.assetId} ({t.tag})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!pickExisting || busy}
              onClick={() => post("/api/programme/tag", { org: org ?? undefined, taskId, existingAssetId: pickExisting })}
              className="min-h-[44px] rounded-xl border border-paper-line bg-paper-card px-3 text-sm font-semibold text-ink disabled:opacity-50"
            >
              Link
            </button>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    );
  }

  const outstanding = tag.checklist.filter((i) => i.status !== "approved").length;
  const next = tag.tag === "red" ? "Yellow" : tag.tag === "yellow" ? "Green" : null;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <TagChip tag={tag.tag} />
        <span className="text-sm font-semibold text-ink">{STATUS[tag.status] ?? tag.status}</span>
        {tag.targetDate && tag.tag !== "green" && <span className="text-xs text-ink-mid">· target {fmtDay(tag.targetDate)}</span>}
      </div>
      {(tag.owner || tag.ownerOrg) && (
        <p className="text-xs text-ink-mid">
          Owner: {[tag.owner, tag.ownerOrg].filter(Boolean).join(" · ")}
        </p>
      )}
      {next && (
        <>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">To reach {next}</p>
          <ul className="space-y-1">
            {tag.checklist.map((i) => (
              <li key={i.label} className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={i.status === "approved"}
                  disabled={!canEdit || busy}
                  onChange={(e) =>
                    post("/api/assets/tag", { assetId: tag.assetId, action: e.target.checked ? "approve" : "unapprove", itemLabel: i.label })
                  }
                  className="h-5 w-5"
                />
                <span className={i.status === "approved" ? "text-ink-mid line-through" : ""}>{i.label}</span>
                <span className="ml-auto text-[11px] text-ink-mid">{i.owner}</span>
              </li>
            ))}
          </ul>
          {canEdit && (
            <button
              type="button"
              disabled={outstanding > 0 || busy}
              onClick={() => post("/api/assets/tag", { assetId: tag.assetId, action: "advance" })}
              className="min-h-[44px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
            >
              {outstanding > 0 ? `${outstanding} to tick before ${next}` : `Advance to ${next}`}
            </button>
          )}
        </>
      )}
      <button type="button" onClick={() => setShowHistory(!showHistory)} className="text-xs font-semibold text-accent-deep">
        {showHistory ? "Hide history" : "Tag history"}
      </button>
      {showHistory && (
        <ul className="space-y-1">
          {tag.history.map((h) => (
            <li key={h.seq} className="text-xs text-ink">
              {h.what ?? h.type.replace(/_/g, " ")} · {h.by ?? "Keldra"}, {fmtAt(h.at)}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
