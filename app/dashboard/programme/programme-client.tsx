"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { CreateProject, orgQuery } from "../../_live/live-ui";
import { parseXerText } from "@/lib/programme/xer";
import { readSheet } from "@/lib/ingest/sheet";
import {
  EXCEL_FIELDS,
  excelToProgramme,
  guessMapping,
  pdfToProgramme,
  subBreakdown,
  subOptions,
  toPayload,
  type ExcelMapping,
} from "@/lib/programme/mapping";
import type { ParsedProgramme, SubRule } from "@/lib/programme/types";
import { useProgramme, type ProgrammeData } from "../../_live/programme-data";
import { NO_COMPANY, companyCounts, companyOf, matchesCompany } from "../../_live/programme-groups";
import { BulkOwners } from "../../_live/bulk-owners";
import { SiteCalendar } from "../../_live/site-calendar";

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX_BODY = 4 * 1024 * 1024; // the server's request limit is ~4.5 MB
const card = "rounded-2xl border border-paper-line bg-paper-card p-5";
const btn = "inline-flex min-h-[40px] items-center justify-center rounded-xl bg-accent-deep px-4 text-sm font-semibold text-paper disabled:opacity-50";
const sel = "min-h-[36px] rounded-lg border border-paper-line bg-paper px-2 text-sm text-ink";

function ruleLabel(r: SubRule): string {
  switch (r.kind) {
    case "code": return `Activity code "${r.codeType}"`;
    case "wbs": return `WBS level ${r.level}`;
    case "name": return `Task name, text before "${r.separator}"`;
    case "names": return "Company names found in the task name";
    case "column": return "The Sub / company column";
    default: return "Not set";
  }
}

function defaultRule(p: ParsedProgramme, saved?: SubRule): SubRule {
  const o = subOptions(p);
  if (saved) {
    if (saved.kind === "code" && o.codeTypes.some((c) => c.type === saved.codeType)) return saved;
    if (saved.kind === "wbs" && saved.level <= o.wbsDepth) return saved;
    if (saved.kind === "column" && o.hasColumn) return saved;
    if (saved.kind === "name" || saved.kind === "names") return saved;
  }
  const code = o.codeTypes.find((c) => /sub|contractor|company|resp|trade|package/i.test(c.type));
  if (code) return { kind: "code", codeType: code.type };
  if (o.hasColumn) return { kind: "column" };
  if (o.codeTypes[0]) return { kind: "code", codeType: o.codeTypes[0].type };
  if (o.wbsDepth > 0) return { kind: "wbs", level: 1 };
  return { kind: "name", separator: " - " };
}

export default function ProgrammeClient({ org }: { org: string | null }) {
  const { data, error, reload } = useProgramme(org);
  const q = orgQuery(org);
  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <Link href={org ? "/dashboard/programme" : "/dashboard/settings"} className="text-xs font-medium text-accent hover:text-accent-deep">
        ← Back
      </Link>
      <h1 className="mt-4 font-[family-name:var(--font-fraunces)] text-3xl font-semibold text-ink">Programme</h1>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="mt-4 text-sm text-ink-mid">Loading…</p>}
      {data && !data.project && (
        <div className="mt-6">
          {data.canImport ? <CreateProject org={org} onCreated={reload} /> : <p className="text-sm text-ink-mid">No project yet.</p>}
        </div>
      )}
      {data?.project && (
        <>
          <p className="mt-1 text-sm text-ink-mid">
            {data.project.name} · {data.tasks.length} activities · {data.linkCount ?? 0} links ·{" "}
            <Link href={`/field/progress${q}`} className="font-medium text-accent hover:text-accent-deep">
              Daily progress on the phone →
            </Link>
          </p>
          {data.canImport && <Importer org={org} data={data} onDone={reload} />}
          <Loaded data={data} org={org} reload={reload} />
          {data.project && (
            <section className={`mt-6 ${card}`}>
              <h2 className="text-sm font-semibold text-ink">Site calendar</h2>
              <p className="mt-1 mb-3 text-xs text-ink-mid">
                Forecasts, working days left and men needed skip weekends, the public holidays picked here and any site shutdowns.
              </p>
              <SiteCalendar settings={data.settings as Record<string, any>} org={org} today={data.today} canEdit={!!data.canSetOwner} onSaved={reload} />
            </section>
          )}
        </>
      )}
    </main>
  );
}

function Importer({ org, data, onDone }: { org: string | null; data: ProgrammeData; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ name: string; header: string[]; rows: Record<string, string>[]; indents?: Record<string, number>[] } | null>(null);
  const [mapping, setMapping] = useState<ExcelMapping>({});
  const [parsed, setParsed] = useState<ParsedProgramme | null>(null);
  const [rule, setRule] = useState<SubRule>({ kind: "none" });
  const [namesText, setNamesText] = useState("");
  const [resetBaseline, setResetBaseline] = useState(false);
  const [result, setResult] = useState<any>(null);
  const reimport = data.tasks.length > 0;

  const reset = () => {
    setSheet(null);
    setParsed(null);
    setErr(null);
  };

  const ready = (p: ParsedProgramme) => {
    if (!p.tasks.length) {
      setErr("No activities were found in that file.");
      return;
    }
    setParsed(p);
    const r = defaultRule(p, data.settings.subRule);
    setRule(r);
    if (r.kind === "names") setNamesText(r.names.join("\n"));
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    reset();
    setResult(null);
    try {
      if (/\.xer$/i.test(file.name)) {
        setBusy("Reading the XER…");
        ready(parseXerText(await file.text(), file.name));
      } else if (/\.(xlsx|xls|csv)$/i.test(file.name)) {
        setBusy("Reading the spreadsheet…");
        const s = await readSheet(file);
        if (!s.header.length || !s.rows.length) throw new Error("That spreadsheet looks empty.");
        setSheet({ name: file.name, ...s });
        setMapping(guessMapping(s.header, data.settings.excelMapping));
      } else if (/\.pdf$/i.test(file.name)) {
        if (file.size > 3 * 1024 * 1024) throw new Error("That PDF is over 3 MB. Export the programme as XER or Excel instead.");
        setBusy("Reading the PDF (this can take up to a minute)…");
        const b64 = await new Promise<string>((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result).split(",")[1] ?? "");
          fr.onerror = () => rej(new Error("Couldn't read the file."));
          fr.readAsDataURL(file);
        });
        const r = await fetch("/api/extract-pdf", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ pdf_base64: b64 }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(d.activities) || !d.activities.length) {
          throw new Error(d.error ?? d.warning ?? "No activities could be read from that PDF.");
        }
        ready(pdfToProgramme(d.activities, file.name));
      } else {
        throw new Error("Use a P6 .xer, an Excel .xlsx/.xls/.csv, or a .pdf.");
      }
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const applyMapping = () => {
    if (!sheet) return;
    if (!mapping.code || !mapping.name) return setErr("Pick the Activity ID and Activity name columns.");
    setErr(null);
    ready(excelToProgramme(sheet.rows, mapping, sheet.name, sheet.indents));
  };

  const effectiveRule: SubRule = rule.kind === "names" ? { kind: "names", names: namesText.split(/\n|,/).map((s) => s.trim()).filter(Boolean) } : rule;
  const breakdown = useMemo(() => (parsed ? subBreakdown(parsed, effectiveRule) : []), [parsed, effectiveRule]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useMemo(() => (parsed ? subOptions(parsed) : null), [parsed]);

  const doImport = async () => {
    if (!parsed) return;
    const payload = toPayload(parsed, effectiveRule, reimport && resetBaseline);
    const body = JSON.stringify({ org, payload, subRule: effectiveRule, excelMapping: parsed.source === "excel" ? mapping : undefined });
    if (body.length > MAX_BODY) return setErr("This programme is too large to load in one go. Export a smaller part (e.g. by area) and load each.");
    setBusy("Saving the programme…");
    setErr(null);
    try {
      const r = await fetch("/api/programme/import", { method: "POST", headers: { "content-type": "application/json" }, body });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "Import failed.");
      setResult(d.result);
      reset();
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const ruleKey = (r: SubRule) => (r.kind === "code" ? `code:${r.codeType}` : r.kind === "wbs" ? `wbs:${r.level}` : r.kind);
  const pickRule = (key: string) => {
    if (key.startsWith("code:")) setRule({ kind: "code", codeType: key.slice(5) });
    else if (key.startsWith("wbs:")) setRule({ kind: "wbs", level: +key.slice(4) });
    else if (key === "name") setRule({ kind: "name", separator: rule.kind === "name" ? rule.separator : " - " });
    else if (key === "names") setRule({ kind: "names", names: [] });
    else if (key === "column") setRule({ kind: "column" });
    else setRule({ kind: "none" });
  };

  return (
    <section className={`mt-6 ${card}`}>
      <h2 className="text-sm font-semibold text-ink">{reimport ? "Load an updated programme" : "Load your programme"}</h2>
      <p className="mt-1 text-xs text-ink-mid">
        P6 XER is best: it carries durations, logic links, calendars and resource loading. Excel works with a one-time
        column mapping. PDF gives activity IDs, names and dates only.
        {reimport && " Activities are matched by activity ID, so daily progress already entered is kept."}
      </p>
      <label className={`${btn} mt-3 cursor-pointer`}>
        Choose file
        <input type="file" accept=".xer,.xlsx,.xls,.csv,.pdf" className="hidden" onChange={onFile} disabled={!!busy} />
      </label>
      {busy && <p className="mt-3 text-sm text-ink-mid">{busy}</p>}
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
      {result && (
        <p className="mt-3 rounded-xl bg-accent/5 p-3 text-sm text-ink">
          Loaded {result.tasks} activities: {result.new} new, {result.updated} updated, {result.removed} no longer in the
          programme (hidden, progress kept), {result.links} links.
        </p>
      )}

      {sheet && !parsed && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold text-ink">Match your columns ({sheet.rows.length} rows in {sheet.name})</h3>
          <p className="mt-1 text-xs text-ink-mid">Saved for next time, so an updated sheet with the same headings loads straight away.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {EXCEL_FIELDS.map((f) => (
              <label key={f.key} className="flex items-center justify-between gap-3 text-sm text-ink">
                <span>
                  {f.label}
                  {f.required && <span className="text-red-600"> *</span>}
                </span>
                <select
                  className={sel}
                  value={mapping[f.key] ?? ""}
                  onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || undefined })}
                >
                  <option value="">—</option>
                  {sheet.header.filter(Boolean).map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <button className={`${btn} mt-4`} onClick={applyMapping}>Use these columns</button>
        </div>
      )}

      {parsed && options && (
        <div className="mt-5 space-y-5">
          <div className="rounded-xl bg-paper p-3 text-sm text-ink">
            <strong>{parsed.fileName}</strong>
            {parsed.projectName && ` · ${parsed.projectName}`} · {parsed.tasks.length} activities · {parsed.links.length} links ·{" "}
            {parsed.calendars.length} calendar{parsed.calendars.length === 1 ? "" : "s"} ·{" "}
            {parsed.tasks.filter((t) => t.plannedPeople).length} with planned people
            {parsed.dataDate && ` · data date ${parsed.dataDate}`}
            {parsed.warnings.map((w) => (
              <p key={w} className="mt-1 text-xs text-amber-700">{w}</p>
            ))}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-ink">Which sub owns each task?</h3>
            <select className={`${sel} mt-2 w-full`} value={ruleKey(rule)} onChange={(e) => pickRule(e.target.value)}>
              {options.codeTypes.map((c) => (
                <option key={c.type} value={`code:${c.type}`}>
                  Activity code: {c.type} ({Math.round((c.covered / parsed.tasks.length) * 100)}% of tasks, e.g. {c.values.slice(0, 3).join(", ")})
                </option>
              ))}
              {Array.from({ length: options.wbsDepth }, (_, i) => (
                <option key={i} value={`wbs:${i + 1}`}>
                  WBS level {i + 1} (e.g. {[...new Set(parsed.tasks.map((t) => t.wbsLevels[i]).filter(Boolean))].slice(0, 3).join(", ")})
                </option>
              ))}
              {options.hasColumn && <option value="column">The Sub / company column</option>}
              <option value="name">Task name: text before a separator</option>
              <option value="names">Task name: contains one of these company names</option>
              <option value="none">Don&apos;t set subs now</option>
            </select>
            {rule.kind === "name" && (
              <label className="mt-2 flex items-center gap-2 text-sm text-ink">
                Separator
                <input className={`${sel} w-20`} value={rule.separator} onChange={(e) => setRule({ kind: "name", separator: e.target.value })} />
              </label>
            )}
            {rule.kind === "names" && (
              <textarea
                className="mt-2 w-full rounded-lg border border-paper-line bg-paper p-2 text-sm text-ink"
                rows={4}
                placeholder="One company per line, e.g. Cental"
                value={namesText}
                onChange={(e) => setNamesText(e.target.value)}
              />
            )}
            <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
              {breakdown.slice(0, 16).map((b) => (
                <li key={b.sub} className="flex justify-between rounded-lg bg-paper px-3 py-1.5">
                  <span className={b.sub === "No sub found" ? "text-ink-mid" : "text-ink"}>{b.sub}</span>
                  <span className="text-ink-mid">{b.count}</span>
                </li>
              ))}
            </ul>
            {breakdown.length > 16 && <p className="mt-1 text-xs text-ink-mid">…and {breakdown.length - 16} more</p>}
          </div>

          {reimport && (
            <label className="flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" className="mt-1" checked={resetBaseline} onChange={(e) => setResetBaseline(e.target.checked)} />
              <span>
                Make this the new baseline. Leave unticked to keep measuring slip against the baseline you first loaded.
              </span>
            </label>
          )}
          <div className="flex gap-3">
            <button className={btn} onClick={doImport} disabled={!!busy}>
              {reimport ? "Update the programme" : "Load the programme"}
            </button>
            <button className="text-sm text-ink-mid" onClick={reset}>Cancel</button>
          </div>
        </div>
      )}
      {!parsed && !sheet && data.settings.subRule && (
        <p className="mt-3 text-xs text-ink-mid">Sub owner is set from: {ruleLabel(data.settings.subRule)}.</p>
      )}
    </section>
  );
}

function Loaded({ data, org, reload }: { data: ProgrammeData; org: string | null; reload: () => void }) {
  const [search, setSearch] = useState("");
  const [company, setCompany] = useState<string>("");
  const [bulk, setBulk] = useState(false);
  const companies = useMemo(() => companyCounts(data.tasks), [data.tasks]);
  if (!data.tasks.length) return null;
  const s = search.trim().toLowerCase();
  const rows = data.tasks.filter(
    (t) => matchesCompany(t, company) && (!s || t.code.toLowerCase().includes(s) || t.name.toLowerCase().includes(s)),
  );
  const shownLabel =
    [s ? `search "${search.trim()}"` : "", company ? `company: ${company}` : ""].filter(Boolean).join(", ") || "all activities";
  const last = data.imports[0];
  const noOwner = data.tasks.filter((t) => !t.owner).length;
  return (
    <section className={`mt-6 ${card}`}>
      <h2 className="text-sm font-semibold text-ink">Loaded programme</h2>
      {last && (
        <p className="mt-1 text-xs text-ink-mid">
          Last loaded {new Date(last.created_at).toLocaleString("en-GB")} by {last.imported_by_name ?? "unknown"} from{" "}
          {last.file_name ?? last.source.toUpperCase()} · {data.imports.length} import{data.imports.length === 1 ? "" : "s"} so far
        </p>
      )}
      <p className="mt-1 text-xs text-ink-mid">
        {data.tasks.length - noOwner} of {data.tasks.length} activities have an accountable person and company
        {noOwner ? ` · ${noOwner} with no owner yet` : ""}.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input className={`${sel} flex-1`} placeholder="Search activity ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={sel} value={company} onChange={(e) => setCompany(e.target.value)}>
          <option value="">All companies</option>
          {companies.map((x) => (
            <option key={x.company ?? NO_COMPANY} value={x.company ?? NO_COMPANY}>
              {x.company ?? NO_COMPANY} ({x.count})
            </option>
          ))}
        </select>
        {data.canSetOwner && (
          <button type="button" className={btn} onClick={() => setBulk((b) => !b)}>
            {bulk ? "Close" : "Set owners in bulk"}
          </button>
        )}
      </div>
      {bulk && data.canSetOwner && (
        <div className="mt-3 rounded-xl border border-paper-line bg-paper p-4">
          <h3 className="mb-2 text-sm font-semibold text-ink">Set the accountable person and company on many activities</h3>
          <BulkOwners data={data} org={org} shown={rows} shownLabel={`Filtered list: ${shownLabel}`} onDone={reload} />
        </div>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-ink-mid">
            <tr>
              <th className="py-1 pr-2">ID</th>
              <th className="py-1 pr-2">Activity</th>
              <th className="py-1 pr-2">Accountable</th>
              <th className="py-1 pr-2">Baseline finish</th>
              <th className="py-1 pr-2">Current finish</th>
              <th className="py-1 pr-2">Days</th>
              <th className="py-1 pr-2">Planned people</th>
              <th className="py-1 pr-2">% (latest)</th>
            </tr>
          </thead>
          <tbody className="text-ink">
            {rows.slice(0, 300).map((t) => (
              <tr key={t.id} className="border-t border-paper-line">
                <td className="py-1 pr-2 font-mono">{t.code}</td>
                <td className="py-1 pr-2">
                  {t.name}
                  {t.isCritical && <span className="ml-1 text-red-600" title="Critical">●</span>}
                </td>
                <td className="py-1 pr-2">
                  {t.owner ? `${t.owner.name} · ${companyOf(t)}` : <span className="text-red-600">No owner</span>}
                </td>
                <td className="py-1 pr-2">{t.baselineFinish ?? "—"}</td>
                <td className="py-1 pr-2">{t.actualFinish ?? t.plannedFinish ?? "—"}</td>
                <td className="py-1 pr-2">{t.durationDays ?? "—"}</td>
                <td className="py-1 pr-2">{t.plannedPeople ?? "—"}</td>
                <td className="py-1 pr-2">
                  {t.plan
                    ? `${Math.round(t.forecast.doneSoFar * 10) / 10}/${t.plan.qty} ${t.plan.unit}`
                    : t.last?.pct != null
                      ? `${t.last.pct}% (${t.last.date})`
                      : t.programmePct !== null
                        ? `${t.programmePct}% (programme)`
                        : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 300 && <p className="mt-2 text-xs text-ink-mid">Showing 300 of {rows.length}. Search to narrow down.</p>}
      </div>
    </section>
  );
}
