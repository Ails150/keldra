"use client";

import { useCallback, useEffect, useState } from "react";
import { orgQuery } from "./live-ui";
import type { SubRule } from "@/lib/programme/types";
import type { ExcelMapping } from "@/lib/programme/mapping";
import type { Forecast } from "@/lib/programme/forecast";

/* eslint-disable @typescript-eslint/no-explicit-any */

// The workspace programme as /api/programme returns it. Shared by the web
// programme page and the phone progress screen (kept free of the file parsers
// so the phone bundle stays small).

export type ProgrammeTask = {
  id: string;
  code: string;
  name: string;
  wbs: string | null;
  /** Import label from the programme's sub rule. Not used for per-company views: those use owner.company. */
  sub: string | null;
  baselineStart: string | null;
  baselineFinish: string | null;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  durationDays: number | null;
  remainingDays: number | null;
  programmePct: number | null;
  floatDays: number | null;
  isCritical: boolean;
  isMilestone: boolean;
  plannedPeople: number | null;
  hoursPerDay: number;
  entries: number;
  last: { date: string; pct: number | null; qty: number | null; people: number; hoursEach: number; by: string | null; at: string } | null;
  owner: ActivityOwner | null;
  noteCount: number;
  /** Planned quantity in use: Johnny's (phone) or else the programme's own. Null → entries use % complete. */
  plan: ActivityPlan | null;
  forecast: Forecast;
  /** Open blockers linked to this activity (slice 3). */
  holdUps?: { open: number; overdue: number };
  /** Its Red / Yellow / Green tag, if any. */
  tag?: { tag: "red" | "yellow" | "green"; status: string } | null;
};

export type ActivityPlan = { qty: number; unit: string; source: "phone" | "programme"; setBy: string | null; at: string | null };

/** % complete as far as the phone can tell: quantity done ÷ planned, else the latest % entered, else the programme's %. */
export function progressPct(t: ProgrammeTask): number {
  if (t.plan) return Math.min(100, Math.round((t.forecast.doneSoFar / t.plan.qty) * 1000) / 10);
  return t.last?.pct ?? t.programmePct ?? 0;
}

export type ActivityOwner = { name: string; email: string | null; company: string; savedCompany?: string; setBy: string; at: string; batch?: string | null };

export type ProgrammeData = {
  today: string;
  canImport: boolean;
  canEnter: boolean;
  canSetOwner?: boolean;
  project: { id: string; name: string } | null;
  settings: { subRule?: SubRule; excelMapping?: ExcelMapping; calendar?: unknown; calendarHistory?: unknown[] };
  imports: any[];
  linkCount?: number;
  tasks: ProgrammeTask[];
};

export function useProgramme(org: string | null) {
  const [data, setData] = useState<ProgrammeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const res = await fetch(`/api/programme${orgQuery(org)}`, { cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setError(d.error ?? "Couldn't load the programme.");
    setError(null);
    setData(d);
  }, [org]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, reload };
}

