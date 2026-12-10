// Shapes of the live Holding back, People and Audit data (no server code).

export type CompanyRow = {
  company: string;
  open: number;
  pastDate: number;
  escalated: number;
  cleared: number;
  heldUpRecords: number;
  hoursHeldUp: number;
  daysHeldUp: number;
  manHoursHeldUp: number;
};

export type OpenHoldUp = {
  id: string;
  ref: string | null;
  what: string;
  owner: string | null;
  company: string;
  activity: string | null;
  neededBy: string | null;
  daysOpen: number;
  pastDate: boolean;
  escalation: 0 | 1 | 2 | 3;
};

export type PersonRow = { name: string; company: string; activities: number; openHoldUps: number; pastDate: number; escalatedToThem: number };

export type AuditReport = {
  chains: number;
  events: number;
  verified: number;
  broken: { kind: "blocker" | "tag"; ref: string; atSeq: number | null }[];
  recent: { kind: "blocker" | "tag"; ref: string; type: string; by: string | null; at: string }[];
};
