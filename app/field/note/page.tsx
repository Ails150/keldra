"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { orgQuery, useWorkspace, WhoOwnsThis } from "../../_live/live-ui";
import { progressPct, useProgramme } from "../../_live/programme-data";
import { useOrgParam } from "../live-home";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Phone "Add note": text, voice (turned into text on the phone) or photo, with
// the area / asset picked from a list. Saved with the time and the author's
// name and never editable afterwards. A note that reads like a delay, issue,
// missing item or something reopened offers "Make this a blocker?".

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

const NEW_AREA = "__new__";

export default function AddNotePage() {
  const org = useOrgParam();
  if (org === undefined) return null;
  return <NoteForm org={org} />;
}

function NoteForm({ org }: { org: string | null }) {
  const { ws, error: wsError, reload } = useWorkspace(org);
  const [text, setText] = useState("");
  const [usedVoice, setUsedVoice] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceOk, setVoiceOk] = useState(false);
  const recRef = useRef<any>(null);
  const [areaPick, setAreaPick] = useState("");
  const [newArea, setNewArea] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const photoRef = useRef<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ noteId: string; at: string; author: string; flagged: string | null } | null>(null);
  const [blockerId, setBlockerId] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [ownerNote, setOwnerNote] = useState<string | null>(null);
  const { data: programme } = useProgramme(org);
  const [taskId, setTaskId] = useState("");
  const [taskSearch, setTaskSearch] = useState("");
  const [savedActivity, setSavedActivity] = useState<{ id: string; code: string; name: string } | null>(null);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("task");
    if (t) setTaskId(t);
  }, []);
  const tasks = (programme?.tasks ?? []).filter((t) => !t.isMilestone);
  const picked = tasks.find((t) => t.id === taskId) ?? null;
  const today = programme?.today ?? "";
  const s = taskSearch.trim().toLowerCase();
  const taskOptions = s
    ? tasks.filter((t) => t.code.toLowerCase().includes(s) || t.name.toLowerCase().includes(s)).slice(0, 12)
    : tasks
        .filter((t) => !t.actualFinish && progressPct(t) < 100 && (progressPct(t) > 0 || !!t.actualStart || (!!t.plannedStart && t.plannedStart <= today)))
        .slice(0, 12);

  useEffect(() => {
    const w = window as any;
    setVoiceOk(!!(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => recRef.current?.stop?.();
  }, []);

  function toggleVoice() {
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const rec = new SR();
    rec.lang = "en-IE";
    rec.interimResults = false;
    rec.continuous = true;
    rec.onresult = (e: any) => {
      let said = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) said += e.results[i][0].transcript;
      if (said.trim()) {
        setText((t) => (t.trim() ? `${t.trim()} ${said.trim()}` : said.trim()));
        setUsedVoice(true);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    rec.start();
    setListening(true);
  }

  function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    photoRef.current = f;
    setPhotoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(f);
    });
  }

  const area = areaPick === NEW_AREA ? newArea.trim() : areaPick;

  async function save() {
    if (busy || (!text.trim() && !photoRef.current)) return;
    recRef.current?.stop?.();
    setBusy(true);
    setError(null);
    const fd = new FormData();
    if (org) fd.set("org", org);
    fd.set("body", text);
    fd.set("input", usedVoice ? "voice" : !text.trim() && photoRef.current ? "photo" : "text");
    fd.set("area", area);
    if (taskId) fd.set("taskId", taskId);
    if (photoRef.current) fd.set("photo", await downscale(photoRef.current), "photo.jpg");
    const res = await fetch("/api/notes", { method: "POST", body: fd });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string; noteId?: string; savedAt?: string; author?: string; flagged?: string | null;
      activity?: { id: string; code: string; name: string } | null;
    };
    setBusy(false);
    if (!res.ok || !data.noteId) {
      setError(data.error ?? "Couldn't save the note.");
      return;
    }
    setSaved({ noteId: data.noteId, at: data.savedAt ?? new Date().toISOString(), author: data.author ?? "", flagged: data.flagged ?? null });
    setSavedActivity(data.activity ?? null);
  }

  async function makeBlocker() {
    if (!saved || promoting) return;
    setPromoting(true);
    setError(null);
    const res = await fetch("/api/notes/promote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org: org ?? undefined, noteId: saved.noteId }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; blockerId?: string };
    setPromoting(false);
    if (!res.ok || !data.blockerId) {
      setError(data.error ?? "Couldn't make the blocker.");
      return;
    }
    setBlockerId(data.blockerId);
    await reload();
  }

  function reset() {
    setSaved(null);
    setSavedActivity(null);
    setBlockerId(null);
    setOwnerNote(null);
    setText("");
    setUsedVoice(false);
    setPhotoUrl(null);
    photoRef.current = null;
    setError(null);
    reload();
  }

  if (saved) {
    const blocker = blockerId ? ws?.blockers.find((b) => b.id === blockerId) ?? null : null;
    const reasonWord: Record<string, string> = { delay: "a delay", issue: "an issue", missing: "something missing", reopened: "something reopened" };
    return (
      <div className="space-y-5 pt-4">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-2xl text-green-700">✓</div>
          <h1 className="mt-3 font-[family-name:var(--font-fraunces)] text-2xl font-semibold text-ink">Note saved</h1>
          <p className="mt-1 text-xs text-ink-mid">
            {saved.author} · {new Date(saved.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
          </p>
          <p className="mt-1 text-xs text-ink">{savedActivity ? `On ${savedActivity.code} ${savedActivity.name}` : "For the whole day"}</p>
        </div>

        {saved.flagged && !blockerId && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
            <p className="text-sm text-ink">This sounds like {reasonWord[saved.flagged] ?? "a problem"}.</p>
            <button
              type="button"
              onClick={makeBlocker}
              disabled={promoting}
              className="mt-3 min-h-[52px] w-full rounded-xl bg-red-600 text-base font-semibold text-paper disabled:opacity-60"
            >
              {promoting ? "Making blocker…" : "Make this a blocker?"}
            </button>
            <p className="mt-2 text-center text-xs text-ink-mid">Not a blocker? Leave it. It&apos;s logged as progress.</p>
          </div>
        )}
        {!saved.flagged && <p className="text-center text-sm text-ink-mid">Logged as progress.</p>}

        {blockerId && !ownerNote && (
          <div className="rounded-2xl border border-paper-line bg-paper-card p-4">
            <p className="text-sm font-semibold text-ink">Blocker made. Who owns this?</p>
            {blocker && ws ? (
              <WhoOwnsThis
                org={org}
                blocker={blocker}
                people={ws.people}
                ownerEmailsOn={ws.ownerEmailsOn}
                onSaved={(n) => setOwnerNote(n)}
                allowHeldUp
                defaultTask={savedActivity}
              />
            ) : (
              <p className="mt-2 text-xs text-ink-mid">Loading…</p>
            )}
          </div>
        )}
        {ownerNote && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{ownerNote}</p>}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="space-y-3">
          <button type="button" onClick={reset} className="min-h-[48px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper">
            Add another note
          </button>
          <Link
            href={`/field/timeline${orgQuery(org)}`}
            className="flex min-h-[48px] items-center justify-center rounded-xl border-2 border-paper-line text-sm font-semibold text-ink"
          >
            See the timeline
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <h1 className="font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 26, lineHeight: 1.1 }}>
        Add note
      </h1>
      {wsError && <p className="text-sm text-red-600">{wsError}</p>}

      {tasks.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Which activity?</p>
          {picked ? (
            <div className="mt-2 flex items-start justify-between gap-2 rounded-xl border border-accent bg-paper-card p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{picked.name}</p>
                <p className="text-xs text-ink-mid">{picked.code}{picked.owner && ` · ${picked.owner.company}`}</p>
              </div>
              <button type="button" onClick={() => setTaskId("")} className="shrink-0 text-xs font-semibold text-accent">Change</button>
            </div>
          ) : (
            <>
              <button type="button" className="mt-2 min-h-[44px] w-full rounded-xl border-2 border-accent-deep bg-accent-deep/5 text-sm font-semibold text-accent-deep">
                ✓ For the whole day
              </button>
              <input
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder="…or find an activity by ID or name"
                className="mt-2 min-h-[44px] w-full rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink"
              />
              {taskOptions.length > 0 && (
                <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                  {!s && <li className="text-[11px] text-ink-mid">In progress or due today:</li>}
                  {taskOptions.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setTaskId(t.id);
                          setTaskSearch("");
                        }}
                        className="w-full rounded-lg border border-paper-line bg-paper-card px-3 py-2 text-left"
                      >
                        <span className="block text-sm text-ink">{t.name}</span>
                        <span className="block text-[11px] text-ink-mid">{t.code}{t.owner && ` · ${t.owner.company}`}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-mid">Area or asset</p>
        <select
          value={areaPick}
          onChange={(e) => setAreaPick(e.target.value)}
          className="mt-2 min-h-[48px] w-full rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink"
        >
          <option value="">— Pick from the list —</option>
          {(ws?.areas ?? []).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
          <option value={NEW_AREA}>+ New area…</option>
        </select>
        {areaPick === NEW_AREA && (
          <input
            autoFocus
            value={newArea}
            onChange={(e) => setNewArea(e.target.value)}
            placeholder="e.g. Level 2 plant room"
            className="mt-2 min-h-[48px] w-full rounded-xl border border-paper-line bg-paper-card px-3 text-base text-ink"
          />
        )}
      </div>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What happened today?"
        rows={4}
        className="w-full rounded-2xl border border-paper-line bg-paper-card p-4 text-base text-ink outline-none focus:border-accent"
      />

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={toggleVoice}
          disabled={!voiceOk}
          className={`min-h-[52px] rounded-xl border-2 text-base font-semibold disabled:opacity-40 ${
            listening ? "border-red-600 bg-red-600 text-paper" : "border-accent-deep text-accent-deep"
          }`}
        >
          {listening ? "● Stop" : "🎙 Voice"}
        </button>
        <label className="flex min-h-[52px] cursor-pointer items-center justify-center rounded-xl border-2 border-accent-deep text-base font-semibold text-accent-deep">
          {photoUrl ? "Retake" : "◎ Photo"}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} />
        </label>
      </div>
      {!voiceOk && <p className="text-[11px] text-ink-mid">Voice isn&apos;t available in this browser. Use the keyboard&apos;s microphone key instead.</p>}
      {photoUrl && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={photoUrl} alt="Note photo preview" className="max-h-48 w-full rounded-xl object-cover" />
      )}

      <p className="text-[11px] text-ink-mid">Saved with the time and your name. Notes can&apos;t be edited afterwards.</p>
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="sticky bottom-20 pt-1">
        <button
          type="button"
          onClick={save}
          disabled={busy || (!text.trim() && !photoUrl)}
          className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-accent-deep text-base font-semibold text-paper disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save note"}
        </button>
      </div>
    </div>
  );
}
