// Primavera P6 .xer → ParsedProgramme. Works on the file's text, so it runs in
// the browser (no upload-size limit for the raw file) and in Node for checks.
//
// Reads PROJECT, CALENDAR, PROJWBS, TASK, TASKPRED, TASKRSRC, RSRC, ACTVTYPE,
// ACTVCODE and TASKACTV. Columns are resolved by name, never position, because
// column order varies between P6 versions.

import { DEFAULT_CALENDAR, type ParsedProgramme, type ProgCalendar, type ProgLink, type ProgTask } from "./types";
import { fromExcelSerial, toIsoDate, workingDaysBetween } from "./dates";

type Row = Record<string, string>;
const WANTED = new Set([
  "PROJECT", "CALENDAR", "PROJWBS", "TASK", "TASKPRED", "TASKRSRC", "RSRC", "ACTVTYPE", "ACTVCODE", "TASKACTV",
]);

function readTables(text: string): Record<string, Row[]> {
  const rows: Record<string, Row[]> = {};
  let table: string | null = null;
  let header: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw) continue;
    const parts = raw.split("\t");
    const marker = parts[0];
    if (marker === "%T") {
      table = (parts[1] ?? "").trim();
      header = [];
      continue;
    }
    if (!table || !WANTED.has(table)) continue;
    if (marker === "%F") {
      header = parts.slice(1).map((s) => s.trim());
    } else if (marker === "%R") {
      const values = parts.slice(1);
      const row: Row = {};
      for (let i = 0; i < header.length; i++) row[header[i]] = (values[i] ?? "").trim();
      (rows[table] ??= []).push(row);
    }
  }
  return rows;
}

const num = (v: string | undefined): number | null => {
  if (v === undefined || v === "") return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

// clndr_data holds the weekly pattern and exceptions in P6's bracket format:
//   (0||DaysOfWeek()((0||1()())(0||2()((0||0(s|08:00|f|17:00)()))) …
//   (0||Exceptions()((0||0(d|45292)()) …
// Day 1 is Sunday. A day / exception with no "s|" (start time) is non-working.
export function parseCalendarData(data: string): { workDays: number[] | null; holidays: string[] } {
  const s = data.replace(/\x7f/g, " ");
  const dowAt = s.indexOf("DaysOfWeek()");
  const excAt = s.indexOf("Exceptions()");
  let workDays: number[] | null = null;
  if (dowAt >= 0) {
    const end = [s.indexOf("VIEW", dowAt), excAt].filter((i) => i > dowAt).sort((a, b) => a - b)[0] ?? s.length;
    const section = s.slice(dowAt, end);
    const re = /\(0\|\|([1-7])\(\)/g;
    const hits: { day: number; at: number }[] = [];
    for (let m = re.exec(section); m; m = re.exec(section)) hits.push({ day: +m[1], at: m.index });
    if (hits.length) {
      workDays = [];
      hits.forEach((h, i) => {
        const seg = section.slice(h.at, hits[i + 1]?.at ?? section.length);
        if (seg.includes("s|")) workDays!.push(h.day - 1);
      });
    }
  }
  const holidays: string[] = [];
  if (excAt >= 0) {
    const section = s.slice(excAt);
    const re = /d\|(\d{5})\)/g;
    const hits: { serial: number; at: number }[] = [];
    for (let m = re.exec(section); m; m = re.exec(section)) hits.push({ serial: +m[1], at: m.index });
    hits.forEach((h, i) => {
      const seg = section.slice(h.at, hits[i + 1]?.at ?? section.length);
      const d = fromExcelSerial(h.serial);
      if (d && !seg.includes("s|")) holidays.push(d);
    });
  }
  return { workDays, holidays };
}

const LINK_TYPES: Record<string, ProgLink["type"]> = { PR_FS: "FS", PR_SS: "SS", PR_FF: "FF", PR_SF: "SF" };

export function parseXerText(text: string, fileName: string): ParsedProgramme {
  const t = readTables(text);
  const warnings: string[] = [];

  // A file can carry several projects: take the one with the most activities.
  const byProj = new Map<string, number>();
  for (const r of t.TASK ?? []) byProj.set(r.proj_id, (byProj.get(r.proj_id) ?? 0) + 1);
  const projId = [...byProj.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  if (byProj.size > 1) warnings.push(`The file holds ${byProj.size} projects; only the largest one was read.`);
  const projRow = (t.PROJECT ?? []).find((p) => p.proj_id === projId) ?? (t.PROJECT ?? [])[0];

  // Calendars
  const calendars: ProgCalendar[] = [];
  const hpdById = new Map<string, number>();
  for (const c of t.CALENDAR ?? []) {
    const hpd = num(c.day_hr_cnt) ?? 8;
    const parsed = parseCalendarData(c.clndr_data ?? "");
    calendars.push({
      extId: c.clndr_id,
      name: c.clndr_name || `Calendar ${c.clndr_id}`,
      workDays: parsed.workDays && parsed.workDays.length ? parsed.workDays : DEFAULT_CALENDAR.workDays,
      hoursPerDay: hpd > 0 && hpd <= 24 ? hpd : 8,
      holidays: parsed.holidays,
    });
    hpdById.set(c.clndr_id, hpd > 0 && hpd <= 24 ? hpd : 8);
  }
  const defaultCal = (t.CALENDAR ?? []).find((c) => c.default_flag === "Y")?.clndr_id ?? projRow?.clndr_id ?? null;

  // WBS path below the project root (the root is flagged, or named after the project).
  const projNames = new Set(
    [projRow?.proj_short_name, projRow?.proj_name].filter(Boolean).map((n) => String(n).trim().toLowerCase()),
  );
  const wbs = new Map<string, Row>();
  for (const w of t.PROJWBS ?? []) wbs.set(w.wbs_id, w);
  const wbsLevelsCache = new Map<string, string[]>();
  const wbsLevels = (id: string | undefined): string[] => {
    if (!id) return [];
    const cached = wbsLevelsCache.get(id);
    if (cached) return cached;
    const chain: string[] = [];
    let cur = wbs.get(id);
    for (let guard = 0; cur && guard < 50; guard++) {
      if (cur.proj_node_flag === "Y" || projNames.has((cur.wbs_name || "").trim().toLowerCase())) break;
      chain.unshift(cur.wbs_name || cur.wbs_short_name || "");
      cur = wbs.get(cur.parent_wbs_id);
    }
    wbsLevelsCache.set(id, chain);
    return chain;
  };

  // Labour resource loading.
  const labour = new Set((t.RSRC ?? []).filter((r) => r.rsrc_type === "RT_Labor").map((r) => r.rsrc_id));
  const hasRsrcTypes = (t.RSRC ?? []).length > 0;
  const loading = new Map<string, { hours: number; perHr: number }>();
  for (const a of t.TASKRSRC ?? []) {
    const isLabour = a.rsrc_type ? a.rsrc_type === "RT_Labor" : hasRsrcTypes ? labour.has(a.rsrc_id) : true;
    if (!isLabour) continue;
    const cur = loading.get(a.task_id) ?? { hours: 0, perHr: 0 };
    cur.hours += num(a.target_qty) ?? 0;
    cur.perHr += num(a.target_qty_per_hr) ?? 0;
    loading.set(a.task_id, cur);
  }

  // Activity codes.
  const codeTypeName = new Map<string, string>();
  for (const ty of t.ACTVTYPE ?? []) codeTypeName.set(ty.actv_code_type_id, ty.actv_code_type || `Code ${ty.actv_code_type_id}`);
  const codeValue = new Map<string, string>();
  for (const c of t.ACTVCODE ?? []) codeValue.set(c.actv_code_id, c.actv_code_name || c.short_name || "");
  const taskCodes = new Map<string, Record<string, string>>();
  for (const ta of t.TASKACTV ?? []) {
    const type = codeTypeName.get(ta.actv_code_type_id);
    const value = codeValue.get(ta.actv_code_id);
    if (!type || !value) continue;
    (taskCodes.get(ta.task_id) ?? taskCodes.set(ta.task_id, {}).get(ta.task_id)!)[type] = value;
  }

  // Activities.
  const codeById = new Map<string, string>();
  const calById = new Map<string, string | null>();
  const tasks: ProgTask[] = [];
  let skippedSummary = 0;
  for (const r of t.TASK ?? []) {
    if (projId && r.proj_id !== projId) continue;
    if (r.task_type === "TT_WBS" || r.task_type === "TT_LOE") {
      skippedSummary++;
      continue;
    }
    const code = (r.task_code || r.task_id || "").trim();
    if (!code) continue;
    const cal = r.clndr_id || defaultCal;
    const hpd = (cal && hpdById.get(cal)) || 8;
    const toDays = (h: number | null) => (h === null ? null : Math.round((h / hpd) * 10) / 10);
    const calRow = calendars.find((c) => c.extId === cal) ?? DEFAULT_CALENDAR;
    const tStart = toIsoDate(r.target_start_date);
    const tEnd = toIsoDate(r.target_end_date);
    // Older or trimmed exports carry no duration: count working days instead.
    const origDays =
      toDays(num(r.target_drtn_hr_cnt)) ??
      (tStart && tEnd ? workingDaysBetween(tStart, tEnd, calRow.workDays, calRow.holidays) : null);
    const remDays = toDays(num(r.remain_drtn_hr_cnt));
    const actualStart = toIsoDate(r.act_start_date);
    const actualFinish = toIsoDate(r.act_end_date);
    const isMilestone = r.task_type === "TT_Mile" || r.task_type === "TT_FinMile";

    let pct: number | null = null;
    if (actualFinish || r.status_code === "TK_Complete") pct = 100;
    else if (r.complete_pct_type === "CP_Phys" || !r.complete_pct_type) pct = num(r.phys_complete_pct) ?? num(r.complete_pct);
    if (pct === null && origDays && remDays !== null && origDays > 0) {
      pct = Math.max(0, Math.min(100, Math.round(((origDays - remDays) / origDays) * 100)));
    }
    if (pct === null) pct = actualStart ? null : 0;

    const ld = loading.get(r.task_id);
    let plannedPeople: number | null = null;
    if (ld && ld.perHr > 0) plannedPeople = Math.round(ld.perHr * 10) / 10;
    else if (ld && ld.hours > 0 && origDays && origDays > 0) plannedPeople = Math.round((ld.hours / (origDays * hpd)) * 10) / 10;

    const floatH = num(r.total_float_hr_cnt);
    const levels = wbsLevels(r.wbs_id);
    codeById.set(r.task_id, code);
    calById.set(r.task_id, cal);
    tasks.push({
      code,
      name: r.task_name || code,
      wbsPath: levels.length ? levels.join(" / ") : null,
      wbsLevels: levels,
      subCompany: null,
      calendarExt: cal,
      plannedStart: actualStart ?? toIsoDate(r.restart_date) ?? toIsoDate(r.early_start_date) ?? toIsoDate(r.target_start_date),
      plannedFinish: actualFinish ?? toIsoDate(r.reend_date) ?? toIsoDate(r.early_end_date) ?? toIsoDate(r.target_end_date),
      actualStart,
      actualFinish,
      originalDurationDays: origDays,
      remainingDurationDays: remDays,
      programmePct: pct,
      totalFloatDays: toDays(floatH),
      isCritical: (floatH !== null && floatH <= 0 && !actualFinish) || r.driving_path_flag === "Y" || r.status_code === "TK_Critical",
      isMilestone,
      plannedPeople,
      plannedHours: ld && ld.hours > 0 ? Math.round(ld.hours) : null,
      quantity: null,
      unit: null,
      activityCodes: taskCodes.get(r.task_id) ?? {},
    });
  }
  if (skippedSummary) warnings.push(`${skippedSummary} summary or level-of-effort activities were left out.`);

  const links: ProgLink[] = [];
  let external = 0;
  for (const p of t.TASKPRED ?? []) {
    const pred = codeById.get(p.pred_task_id);
    const succ = codeById.get(p.task_id);
    if (!pred || !succ) {
      external++;
      continue;
    }
    const hpd = hpdById.get(calById.get(p.task_id) ?? "") ?? 8;
    links.push({
      pred,
      succ,
      type: LINK_TYPES[p.pred_type] ?? "FS",
      lagDays: Math.round(((num(p.lag_hr_cnt) ?? 0) / hpd) * 10) / 10,
    });
  }
  if (external) warnings.push(`${external} links to activities outside this project were left out.`);
  if (!tasks.some((x) => x.plannedPeople)) {
    warnings.push("No labour resource loading was found, so planned people per task will need entering for productivity.");
  }
  if (!calendars.length) calendars.push(DEFAULT_CALENDAR);

  return {
    source: "xer",
    fileName,
    projectName: projRow ? projRow.proj_short_name || projRow.proj_name || null : null,
    dataDate: toIsoDate(projRow?.last_recalc_date) ?? toIsoDate(projRow?.next_data_date) ?? null,
    calendars,
    tasks,
    links,
    warnings,
  };
}
