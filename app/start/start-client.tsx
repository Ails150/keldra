"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CopyAddress, CreateProject } from "../_live/live-ui";
import { OutlookRuleSteps } from "../_live/outlook-steps";

type SetupState = {
  orgName: string;
  address: string | null;
  project: { id: string; name: string; areas: string[] } | null;
  hasFirstEntry: boolean;
  addressCopied: boolean;
  completed: boolean;
  selfServe: boolean;
  allowedSenders: string[];
};

const input =
  "w-full rounded-xl border border-paper-line bg-paper-card px-3 py-2 text-base text-ink outline-none focus:border-accent";

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; data: SetupState & { error?: string } }> {
  const res = await fetch("/api/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as SetupState & { error?: string } };
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-paper-line bg-paper-card p-4">
      <div className="flex items-center gap-3">
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
            done ? "bg-green-600 text-paper" : "bg-paper-warm text-ink"
          }`}
        >
          {done ? "✓" : n}
        </span>
        <h2 className="text-base font-semibold text-ink">{title}</h2>
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export default function StartClient({ firstName }: { firstName: string | null }) {
  const router = useRouter();
  const [s, setS] = useState<SetupState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [areasText, setAreasText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [areasSaved, setAreasSaved] = useState(false);
  const [fromEmail, setFromEmail] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/setup", { cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as SetupState & { error?: string };
    if (!res.ok) {
      setError(data.error ?? "Couldn't load your workspace.");
      return;
    }
    setError(null);
    setS(data);
    setAreasText((prev) => prev || (data.project?.areas ?? []).join("\n"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action);
    setError(null);
    const { ok, data } = await post({ action, ...extra });
    setBusy(null);
    if (!ok) {
      setError(data.error ?? "Something went wrong.");
      return false;
    }
    setS(data);
    return true;
  }

  async function saveAreas() {
    const areas = areasText.split(/\n|,/).map((a) => a.trim()).filter(Boolean);
    if (await act("areas", { areas })) setAreasSaved(true);
  }

  async function finish() {
    if (await act("complete")) router.push("/field");
  }

  async function example() {
    if (await act("example")) router.push("/field");
  }

  if (!s) {
    return error ? <p className="text-sm text-red-600">{error}</p> : <p className="text-sm text-ink-mid">Loading…</p>;
  }

  const areasDone = (s.project?.areas.length ?? 0) > 0;
  const allDone = !!s.project && areasDone && s.addressCopied && s.hasFirstEntry;

  return (
    <div className="space-y-4">
      <header>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-deep">{s.orgName}</p>
        <h1 className="mt-1 font-[family-name:var(--font-fraunces)] font-semibold text-ink" style={{ fontSize: 28, lineHeight: 1.1 }}>
          {firstName ? `Welcome, ${firstName}` : "Welcome"}
        </h1>
        <p className="mt-1 text-sm text-ink-mid">Four quick steps and your workspace is ready.</p>
      </header>

      <Step n={1} title="Name your project" done={!!s.project}>
        {s.project ? (
          <p className="text-sm text-ink">
            <span className="font-semibold">{s.project.name}</span>
          </p>
        ) : (
          <CreateProject onCreated={load} />
        )}
      </Step>

      <Step n={2} title="Add your areas or assets" done={areasDone}>
        {s.project ? (
          <>
            <p className="mb-2 text-sm text-ink-mid">One per line, e.g. Level 2, Plant room, AHU-03. You pick from these on the phone.</p>
            <textarea
              value={areasText}
              onChange={(e) => {
                setAreasText(e.target.value);
                setAreasSaved(false);
              }}
              rows={5}
              className={input}
              placeholder={"Level 1\nLevel 2\nPlant room"}
            />
            <button
              type="button"
              onClick={saveAreas}
              disabled={busy === "areas" || !areasText.trim()}
              className="mt-2 min-h-[44px] w-full rounded-xl bg-accent-deep text-sm font-semibold text-paper disabled:opacity-50"
            >
              {busy === "areas" ? "Saving…" : areasSaved ? "Saved ✓" : "Save areas"}
            </button>
          </>
        ) : (
          <p className="text-sm text-ink-mid">Name your project first.</p>
        )}
      </Step>

      <Step n={3} title="Copy your forwarding address" done={s.addressCopied}>
        {s.address ? (
          <>
            <p className="mb-2 text-sm text-ink-mid">
              Forward your daily site summaries here. Delays, issues, missing items and anything reopened become blockers
              waiting for an owner. Everything else is logged as progress.
            </p>
            <CopyAddress address={s.address} onCopied={() => !s.addressCopied && act("address_copied")} />
            <OutlookRuleSteps address={s.address} />
            <div className="mt-4">
              <label className="text-sm font-semibold text-ink" htmlFor="forward-from">
                Which email will you forward from?
              </label>
              <p className="mt-0.5 text-xs text-ink-mid">
                Mail to your address is only accepted from people you allow. Add the address your summaries come from or
                you forward them from, even if it&apos;s on another domain.
              </p>
              <div className="mt-2 flex gap-2">
                <input
                  id="forward-from"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder="you@company.com"
                  className={input}
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (await act("forward_from", { email: fromEmail })) setFromEmail("");
                  }}
                  disabled={busy === "forward_from" || !fromEmail.trim()}
                  className="min-h-[44px] shrink-0 rounded-xl bg-ink px-4 text-sm font-medium text-paper disabled:opacity-50"
                >
                  {busy === "forward_from" ? "Adding…" : "Add"}
                </button>
              </div>
              {s.allowedSenders.length > 0 && (
                <p className="mt-2 text-xs text-ink-mid">
                  Allowed now: <span className="font-mono text-ink">{s.allowedSenders.join(", ")}</span>. Change these any
                  time in Settings.
                </p>
              )}
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => act("ensure_address")}
            disabled={busy === "ensure_address"}
            className="min-h-[44px] rounded-xl bg-ink px-4 text-sm font-medium text-paper disabled:opacity-50"
          >
            {busy === "ensure_address" ? "Creating…" : "Create my forwarding address"}
          </button>
        )}
      </Step>

      <Step n={4} title="Add your first note or blocker" done={s.hasFirstEntry}>
        <div className="grid grid-cols-2 gap-3">
          <Link
            href="/field/note"
            className="flex min-h-[52px] items-center justify-center rounded-xl bg-accent-deep text-sm font-semibold text-paper"
          >
            Add note
          </Link>
          <Link
            href="/field/blocked"
            className="flex min-h-[52px] items-center justify-center rounded-xl bg-red-600 text-sm font-semibold text-paper"
          >
            I&apos;m blocked
          </Link>
        </div>
        {!s.project && <p className="mt-2 text-xs text-ink-mid">Name your project first.</p>}
      </Step>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        type="button"
        onClick={finish}
        disabled={busy === "complete"}
        className={`min-h-[52px] w-full rounded-2xl text-base font-semibold disabled:opacity-50 ${
          allDone ? "bg-green-600 text-paper" : "border-2 border-paper-line text-ink"
        }`}
      >
        {allDone ? "All set, go to my workspace" : "Finish later, go to my workspace"}
      </button>

      <div className="rounded-2xl border border-dashed border-paper-line p-4 text-center">
        <p className="text-sm text-ink-mid">Want to see how it looks with data first?</p>
        <button
          type="button"
          onClick={example}
          disabled={busy === "example"}
          className="mt-2 text-sm font-semibold text-accent-deep underline disabled:opacity-50"
        >
          {busy === "example" ? "Loading example…" : "Show me an example"}
        </button>
        <p className="mt-1 text-xs text-ink-mid">Adds a made-up sample project to this workspace.</p>
      </div>

      <p className="text-center text-xs text-ink-mid">
        Owner emails and the 7am summary are off. Turn them on in Settings when you&apos;re ready.
      </p>
    </div>
  );
}
