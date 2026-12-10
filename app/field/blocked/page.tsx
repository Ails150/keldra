"use client";

import { ActivityPicker, type PickedActivity } from "../../_live/activity-picker";
import { useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { orgQuery, useWorkspace } from "../../_live/live-ui";
import { useOrgParam } from "../live-home";

// Phone "I'm blocked": one screen, built for under 30 seconds. Only "what" is
// required; every other field is one tap or optional.
const TYPES = ["Access", "Materials", "Information / RFI", "Labour", "Defect / damage", "Permit / sign-off", "Other"];

function isoIn(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function downscale(file: File, max = 1400): Promise<Blob> {
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error("decode"));
      im.src = url;
    });
    URL.revokeObjectURL(url);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.75));
    return blob ?? file;
  } catch {
    return file;
  }
}

export default function ImBlockedPage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <Form org={org} />;
}

function Form({ org }: { org: string | null }) {
  const { ws, error: wsError } = useWorkspace(org);
  const [what, setWhat] = useState("");
  const [where, setWhere] = useState("");
  const [type, setType] = useState<string | null>(null);
  const [neededBy, setNeededBy] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerCompany, setOwnerCompany] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const photoRef = useRef<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ ref: string; note: string } | null>(null);
  const [activity, setActivity] = useState<PickedActivity | null>(null);

  const input =
    "w-full min-h-[48px] rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink outline-none focus:border-accent";
  const chip = (on: boolean) =>
    `min-h-[40px] rounded-full border px-3 text-sm font-medium ${on ? "border-accent-deep bg-accent-deep text-paper" : "border-paper-line bg-paper-card text-ink"}`;

  function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    photoRef.current = f;
    setPhotoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(f);
    });
  }

  function pickOwner(v: string) {
    setOwnerName(v);
    const p = ws?.people.find((x) => x.name === v);
    if (p) {
      if (p.company) setOwnerCompany(p.company);
      if (p.email) setOwnerEmail(p.email);
    }
  }

  async function submit() {
    if (!what.trim() || busy) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    if (org) fd.set("org", org);
    fd.set("what", what);
    fd.set("where", where);
    if (type) fd.set("type", type);
    fd.set("neededBy", neededBy);
    if (activity) fd.set("taskId", activity.id);
    fd.set("ownerName", ownerName);
    fd.set("ownerCompany", ownerCompany);
    fd.set("ownerEmail", ownerEmail);
    if (photoRef.current) fd.set("photo", await downscale(photoRef.current), "photo.jpg");
    const res = await fetch("/api/blockers/raise", { method: "POST", body: fd });
    const data = (await res.json().catch(() => ({}))) as { error?: string; ref?: string; emailNote?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Couldn't save. Try again.");
      return;
    }
    setDone({ ref: data.ref ?? "", note: data.emailNote ?? "" });
  }

  function reset() {
    setDone(null);
    setWhat("");
    setActivity(null);
    setWhere("");
    setType(null);
    setNeededBy("");
    setOwnerName("");
    setOwnerCompany("");
    setOwnerEmail("");
    setPhotoUrl(null);
    photoRef.current = null;
  }

  if (done) {
    return (
      <div className="space-y-5 pt-6 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl text-green-700">✓</div>
        <h1 className="font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Blocker saved</h1>
        <p className="font-mono text-xs text-ink-mid">{done.ref}</p>
        <p className="text-sm text-ink-mid">{done.note}</p>
        <div className="space-y-3 pt-2">
          <Link
            href={`/field/blockers${orgQuery(org)}`}
            className="flex min-h-[48px] items-center justify-center rounded-xl bg-accent-deep text-sm font-semibold text-paper"
          >
            See open blockers
          </Link>
          <button type="button" onClick={reset} className="min-h-[48px] w-full rounded-xl border-2 border-paper-line text-sm font-semibold text-ink">
            Log another
          </button>
        </div>
      </div>
    );
  }

  const dateChips: [string, string][] = [
    ["Today", isoIn(0)],
    ["Tomorrow", isoIn(1)],
    ["3 days", isoIn(3)],
    ["1 week", isoIn(7)],
  ];

  return (
    <div className="space-y-5">
      <h1 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 26, lineHeight: 1.1 }}>
        I&apos;m blocked
      </h1>
      {wsError && <p className="text-sm text-red-600">{wsError}</p>}

      <textarea
        autoFocus
        value={what}
        onChange={(e) => setWhat(e.target.value)}
        placeholder="What's blocking you?"
        rows={2}
        className="w-full rounded-2xl border border-paper-line bg-paper-card p-4 text-base text-ink outline-none focus:border-accent"
      />

      <div>
        <input list="kel-places" value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Where? (level, room, zone)" className={input} />
        <datalist id="kel-places">
          {(ws?.places ?? []).map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>

      {ws?.project && <ActivityPicker org={org} value={activity} onChange={setActivity} label="Which activity does it hold up? (optional)" />}

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Type</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {TYPES.map((t) => (
            <button key={t} type="button" onClick={() => setType(type === t ? null : t)} className={chip(type === t)}>
              {t}
            </button>
          ))}
        </div>
      </div>

      <label className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-accent-deep text-base font-semibold text-accent-deep active:bg-accent/10">
        <span aria-hidden>◎</span> {photoUrl ? "Retake photo" : "Take photo"}
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} />
      </label>
      {photoUrl && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={photoUrl} alt="Blocker photo preview" className="max-h-48 w-full rounded-xl object-cover" />
      )}

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Needed by</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {dateChips.map(([label, iso]) => (
            <button key={label} type="button" onClick={() => setNeededBy(neededBy === iso ? "" : iso)} className={chip(neededBy === iso)}>
              {label}
            </button>
          ))}
          <input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} className="min-h-[40px] rounded-full border border-paper-line bg-paper-card px-3 text-sm text-ink" />
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Who owns it? (optional, no account needed)</p>
        <input list="kel-people" value={ownerName} onChange={(e) => pickOwner(e.target.value)} placeholder="Name" className={input} />
        <datalist id="kel-people">
          {(ws?.people ?? []).map((p) => (
            <option key={`${p.name}-${p.email}`} value={p.name}>
              {[p.company, p.email].filter(Boolean).join(" · ")}
            </option>
          ))}
        </datalist>
        <input value={ownerCompany} onChange={(e) => setOwnerCompany(e.target.value)} placeholder="Company" className={input} />
        <input type="email" inputMode="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="Email" className={input} />
        {ws && (
          <p className="text-[11px] text-ink-mid">
            {ws.ownerEmailsOn
              ? "With an email, saving emails the owner from this blocker's own address."
              : "Owner emails are off for this workspace. Saving sends nothing."}
          </p>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="sticky bottom-20 pt-1">
        <button
          type="button"
          onClick={submit}
          disabled={busy || !what.trim()}
          className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-red-600 text-base font-semibold text-paper shadow-[0_8px_24px_-8px_rgba(220,38,38,0.6)] active:bg-red-700 disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save blocker"}
        </button>
      </div>
    </div>
  );
}
