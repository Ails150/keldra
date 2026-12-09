// Shared shapes for the programme import (browser parsers → /api/programme/import).

export type ProgCalendar = {
  extId: string;
  name: string;
  workDays: number[]; // 0 = Sunday … 6 = Saturday
  hoursPerDay: number;
  holidays: string[]; // yyyy-mm-dd
};

export type ProgTask = {
  code: string;
  name: string;
  wbsPath: string | null;
  wbsLevels: string[]; // below the project root, top first
  subCompany: string | null; // set by applySubRule (or the Excel column)
  calendarExt: string | null;
  plannedStart: string | null;
  plannedFinish: string | null;
  baselineStart?: string | null; // from the file's own baseline columns, if it has them
  baselineFinish?: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  originalDurationDays: number | null;
  remainingDurationDays: number | null;
  programmePct: number | null;
  totalFloatDays: number | null;
  isCritical: boolean;
  isMilestone: boolean;
  plannedPeople: number | null;
  plannedHours: number | null;
  quantity: number | null;
  unit: string | null;
  activityCodes: Record<string, string>;
};

export type ProgLink = { pred: string; succ: string; type: "FS" | "SS" | "FF" | "SF"; lagDays: number };

export type ParsedProgramme = {
  source: "xer" | "excel" | "pdf";
  fileName: string;
  projectName: string | null;
  dataDate: string | null;
  calendars: ProgCalendar[];
  tasks: ProgTask[];
  links: ProgLink[];
  warnings: string[];
  hasBaseline?: boolean;
};

// How the sub that owns each task is found. Chosen on the first import and
// saved on the project, so a re-import uses the same rule.
export type SubRule =
  | { kind: "code"; codeType: string }
  | { kind: "wbs"; level: number } // 1 = top level below the project
  | { kind: "name"; separator: string } // text before the separator
  | { kind: "names"; names: string[] } // first of these found in the task name
  | { kind: "column" } // Excel: the mapped "Sub / company" column
  | { kind: "none" };

export type ImportPayload = {
  source: ParsedProgramme["source"];
  fileName: string;
  dataDate: string | null;
  resetBaseline: boolean;
  hasBaseline: boolean;
  calendars: ProgCalendar[];
  tasks: Omit<ProgTask, "wbsLevels">[];
  links: ProgLink[];
};

export const DEFAULT_CALENDAR: ProgCalendar = {
  extId: "default",
  name: "Mon–Fri, 8 hours",
  workDays: [1, 2, 3, 4, 5],
  hoursPerDay: 8,
  holidays: [],
};
