// Excel column mapping, sub-owner rules and the import payload.

import { DEFAULT_CALENDAR, type ImportPayload, type ParsedProgramme, type ProgLink, type ProgTask, type SubRule } from "./types";
import { toIsoDate, workingDaysBetween } from "./dates";

// ---------- Excel / CSV ----------

export const EXCEL_FIELDS = [
  { key: "code", label: "Activity ID", required: true, guess: /^(activity\s*id|task\s*(id|code)|act(ivity)?\s*code|id|ref|code)$/i },
  { key: "name", label: "Activity name", required: true, guess: /(activity|task)\s*name|^name$|description|^activity$|^task$/i },
  { key: "start", label: "Start", required: false, guess: /^(planned\s*|baseline\s*|early\s*)?start(\s*date)?$/i },
  { key: "finish", label: "Finish", required: false, guess: /^(planned\s*|baseline\s*|early\s*)?(finish|end)(\s*date)?$/i },
  { key: "baselineStart", label: "Baseline start", required: false, guess: /^(bl|baseline)\b.*start/i },
  { key: "baselineFinish", label: "Baseline finish", required: false, guess: /^(bl|baseline)\b.*(finish|end)/i },
  { key: "actualStart", label: "Actual start", required: false, guess: /actual\s*start/i },
  { key: "actualFinish", label: "Actual finish", required: false, guess: /actual\s*(finish|end)/i },
  { key: "duration", label: "Duration (days)", required: false, guess: /^(original\s*|planned\s*)?dur(ation)?/i },
  { key: "pct", label: "% complete", required: false, guess: /%|percent|complete/i },
  { key: "sub", label: "Sub / company", required: false, guess: /sub(contractor)?|company|contractor|trade|responsib/i },
  { key: "wbs", label: "WBS / area", required: false, guess: /^wbs|area|zone|location/i },
  { key: "predecessors", label: "Predecessors", required: false, guess: /pred/i },
  { key: "rowId", label: "Row number used by predecessors", required: false, guess: /^(#|no\.?|row|line|unique\s*id)$/i },
  { key: "people", label: "Planned people", required: false, guess: /people|crew|manpower|operatives|labour/i },
  { key: "quantity", label: "Quantity", required: false, guess: /^(qty|quantity|budget(ed)?\s*qty)/i },
  { key: "unit", label: "Unit", required: false, guess: /^(unit|uom|units?)$/i },
] as const;

export type ExcelFieldKey = (typeof EXCEL_FIELDS)[number]["key"];
export type ExcelMapping = Partial<Record<ExcelFieldKey, string>>; // field → header

export function guessMapping(headers: string[], saved?: ExcelMapping | null): ExcelMapping {
  const out: ExcelMapping = {};
  const used = new Set<string>();
  for (const f of EXCEL_FIELDS) {
    const prior = saved?.[f.key];
    if (prior && headers.includes(prior)) {
      out[f.key] = prior;
      used.add(prior);
      continue;
    }
    const hit = headers.find((h) => !used.has(h) && f.guess.test(h.trim()));
    if (hit) {
      out[f.key] = hit;
      used.add(hit);
    }
  }
  return out;
}

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = parseFloat(String(v).replace(/[%,\s]|days?|d$/gi, ""));
  return Number.isFinite(n) ? n : null;
};

// "A1010FS+2d, A1020; 14SS" → links. Tokens are matched to activity IDs, or to
// the row-number column when one is mapped (MS Project style).
function parsePreds(raw: string, succ: string, codes: Set<string>, byRow: Map<string, string>): ProgLink[] {
  const out: ProgLink[] = [];
  for (const tok of raw.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = tok.match(/^(.*?)(?:\s*(FS|SS|FF|SF))?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(w|wk|wks|d|days?)?)?$/i);
    if (!m) continue;
    const ref = m[1].trim();
    const pred = codes.has(ref) ? ref : byRow.get(ref) ?? null;
    if (!pred || pred === succ) continue;
    let lag = m[4] ? parseFloat(m[4]) : 0;
    if (m[5] && /^w/i.test(m[5])) lag *= 5;
    if (m[3] === "-") lag = -lag;
    out.push({ pred, succ, type: ((m[2] ?? "FS").toUpperCase() as ProgLink["type"]), lagDays: lag });
  }
  return out;
}

// P6 marks an actual date with an " A" suffix (and a constrained one with "*").
const isActualText = (v: unknown) => typeof v === "string" && /\sA$/.test(v.trim());

// `indents` (optional, from readSheet) gives each cell's leading spaces. P6
// layouts exported to Excel show the WBS as indented heading rows: an ID cell
// with no activity name. Those rows become the WBS path of the activities
// under them instead of being loaded as activities.
export function excelToProgramme(
  rows: Record<string, unknown>[],
  mapping: ExcelMapping,
  fileName: string,
  indents?: Record<string, number>[],
): ParsedProgramme {
  const get = (r: Record<string, unknown>, k: ExcelFieldKey) => (mapping[k] ? r[mapping[k]!] : undefined);
  const indentOf = (i: number) => (mapping.code ? indents?.[i]?.[mapping.code] ?? 0 : 0);
  const warnings: string[] = [];
  const tasks: ProgTask[] = [];
  const seen = new Set<string>();
  const byRow = new Map<string, string>();
  const stack: { indent: number; name: string }[] = [];
  let headings = 0;
  let repeated = 0;
  let hasBaseline = false;
  // A % column held as fractions (0.45) rather than whole numbers (45).
  const pctValues = rows.map((r) => numOrNull(get(r, "pct"))).filter((n): n is number => n !== null);
  const pctIsFraction = pctValues.length > 0 && pctValues.every((n) => n >= 0 && n <= 1) && pctValues.some((n) => n > 0 && n < 1);
  rows.forEach((r, i) => {
    const code = String(get(r, "code") ?? "").trim();
    if (!code) return;
    const indent = indentOf(i);
    const name = String(get(r, "name") ?? "").trim();
    if (mapping.name && !name) {
      // WBS heading row.
      headings++;
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      stack.push({ indent, name: code });
      return;
    }
    if (seen.has(code)) {
      repeated++;
      return;
    }
    seen.add(code);
    const rowId = String(get(r, "rowId") ?? "").trim();
    if (rowId) byRow.set(rowId, code);
    const rawStart = get(r, "start");
    const rawFinish = get(r, "finish");
    let start = toIsoDate(rawStart);
    let finish = toIsoDate(rawFinish);
    const aStart = toIsoDate(get(r, "actualStart")) ?? (isActualText(rawStart) ? start : null);
    const aFinish = toIsoDate(get(r, "actualFinish")) ?? (isActualText(rawFinish) ? finish : null);
    let blStart = toIsoDate(get(r, "baselineStart"));
    let blFinish = toIsoDate(get(r, "baselineFinish"));
    let dur = numOrNull(get(r, "duration"));
    // A milestone carries one date: use it for both ends.
    if (dur === 0) {
      start ??= finish;
      finish ??= start;
      blStart ??= blFinish;
      blFinish ??= blStart;
    }
    if (blStart || blFinish) hasBaseline = true;
    if (dur === null && start && finish) dur = workingDaysBetween(start, finish);
    const pctRaw = numOrNull(get(r, "pct"));
    const pct = pctRaw === null ? (aFinish ? 100 : null) : pctIsFraction ? pctRaw * 100 : pctRaw;
    const wbs = String(get(r, "wbs") ?? "").trim();
    const levels = wbs
      ? wbs.split(/\s*[/>|]\s*/).filter(Boolean)
      : stack.filter((h) => h.indent < indent || !indents).map((h) => h.name);
    tasks.push({
      code,
      name: name || code,
      wbsPath: null,
      wbsLevels: levels,
      subCompany: String(get(r, "sub") ?? "").trim() || null,
      calendarExt: DEFAULT_CALENDAR.extId,
      plannedStart: start,
      plannedFinish: finish,
      baselineStart: blStart,
      baselineFinish: blFinish,
      actualStart: aStart,
      actualFinish: aFinish,
      originalDurationDays: dur,
      remainingDurationDays: dur !== null && pct !== null ? Math.round(dur * (1 - Math.min(100, pct) / 100) * 10) / 10 : null,
      programmePct: pct === null ? null : Math.max(0, Math.min(100, Math.round(pct))),
      totalFloatDays: null,
      isCritical: false,
      isMilestone: dur === 0,
      plannedPeople: numOrNull(get(r, "people")),
      plannedHours: null,
      quantity: numOrNull(get(r, "quantity")),
      unit: String(get(r, "unit") ?? "").trim() || null,
      activityCodes: {},
    });
  });
  // Drop leading WBS levels every activity shares (the layout / project name).
  while (tasks.length && tasks.every((t) => t.wbsLevels.length > 1 && t.wbsLevels[0] === tasks[0].wbsLevels[0])) {
    for (const t of tasks) t.wbsLevels = t.wbsLevels.slice(1);
  }
  for (const t of tasks) t.wbsPath = t.wbsLevels.length ? t.wbsLevels.join(" / ") : null;
  const codes = new Set(tasks.map((t) => t.code));
  const links: ProgLink[] = [];
  if (mapping.predecessors) {
    for (const r of rows) {
      const succ = String(get(r, "code") ?? "").trim();
      const raw = String(get(r, "predecessors") ?? "").trim();
      if (succ && raw) links.push(...parsePreds(raw, succ, codes, byRow));
    }
  }
  const undated = tasks.filter((t) => !t.plannedStart || !t.plannedFinish).length;
  if (undated) warnings.push(`${undated} activities have no start or finish date.`);
  if (!links.length) warnings.push("No logic links were found, so the knock-on to later tasks can't be worked out until links are added.");
  if (repeated) warnings.push(`${repeated} rows repeated an activity ID already read and were left out.`);
  if (headings) warnings.push(`${headings} WBS heading rows were read as grouping, not activities.`);
  return { source: "excel", fileName, projectName: null, dataDate: null, calendars: [DEFAULT_CALENDAR], tasks, links, warnings, hasBaseline };
}

// ---------- PDF (via /api/extract-pdf) ----------

export function pdfToProgramme(
  activities: { activity_id?: string; name?: string; planned_start?: string; planned_finish?: string; wbs_path?: string }[],
  fileName: string,
): ParsedProgramme {
  const rows = activities.map((a) => ({ code: a.activity_id, name: a.name, start: a.planned_start, finish: a.planned_finish, wbs: a.wbs_path }));
  const p = excelToProgramme(rows, { code: "code", name: "name", start: "start", finish: "finish", wbs: "wbs" }, fileName);
  p.source = "pdf";
  p.warnings = [
    "Read from a PDF: activity IDs, names and dates only. Links, durations and resources don't survive in a PDF, so the knock-on can't be worked out. Use the XER if you can.",
    ...p.warnings.filter((w) => !w.startsWith("No logic links")),
  ];
  return p;
}

// ---------- Sub owner ----------

export function subOptions(p: ParsedProgramme) {
  const codeTypes = new Map<string, Map<string, number>>();
  for (const t of p.tasks) {
    for (const [type, value] of Object.entries(t.activityCodes)) {
      const m = codeTypes.get(type) ?? codeTypes.set(type, new Map()).get(type)!;
      m.set(value, (m.get(value) ?? 0) + 1);
    }
  }
  const maxDepth = Math.max(0, ...p.tasks.map((t) => t.wbsLevels.length));
  return {
    codeTypes: [...codeTypes.entries()].map(([type, values]) => ({
      type,
      covered: [...values.values()].reduce((a, b) => a + b, 0),
      values: [...values.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v),
    })),
    wbsDepth: maxDepth,
    hasColumn: p.tasks.some((t) => t.subCompany),
  };
}

export function subFor(t: ProgTask, rule: SubRule): string | null {
  switch (rule.kind) {
    case "code":
      return t.activityCodes[rule.codeType] ?? null;
    case "wbs":
      return t.wbsLevels[rule.level - 1] ?? null;
    case "name": {
      const i = rule.separator ? t.name.indexOf(rule.separator) : -1;
      return i > 0 ? t.name.slice(0, i).trim() || null : null;
    }
    case "names": {
      const lower = t.name.toLowerCase();
      return rule.names.find((n) => n.trim() && lower.includes(n.trim().toLowerCase()))?.trim() ?? null;
    }
    case "column":
      return t.subCompany;
    default:
      return null;
  }
}

export function subBreakdown(p: ParsedProgramme, rule: SubRule): { sub: string; count: number }[] {
  const m = new Map<string, number>();
  for (const t of p.tasks) {
    const s = subFor(t, rule) ?? "No sub found";
    m.set(s, (m.get(s) ?? 0) + 1);
  }
  return [...m.entries()].map(([sub, count]) => ({ sub, count })).sort((a, b) => b.count - a.count);
}

export function toPayload(p: ParsedProgramme, rule: SubRule, resetBaseline: boolean): ImportPayload {
  return {
    source: p.source,
    fileName: p.fileName,
    dataDate: p.dataDate,
    resetBaseline,
    hasBaseline: p.hasBaseline === true,
    calendars: p.calendars,
    links: p.links,
    tasks: p.tasks.map(({ wbsLevels: _levels, ...t }) => ({ ...t, subCompany: subFor({ ...t, wbsLevels: _levels }, rule) })),
  };
}
