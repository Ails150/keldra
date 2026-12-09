// Split a forwarded daily site summary (Scopey or similar) into events, and
// classify each one: a delay, an issue, a missing item or something reopened is
// a BLOCKER; everything else is PROGRESS. Pure and dependency-free.

export type SiteEventKind = "blocker" | "progress";
export type BlockerReason = "delay" | "issue" | "missing" | "reopened";

export type SiteEvent = {
  kind: SiteEventKind;
  text: string;
  location: string | null;
  section: string | null;
  reason: BlockerReason | null;
};

export type SplitResult = {
  events: SiteEvent[];
  looksLikeSummary: boolean;
};

const MAX_EVENTS = 150;
const MAX_EVENT_CHARS = 600;

// ---- body preparation ---------------------------------------------------------

// HTML → lines, keeping table cells apart (Scopey-style reports are tables).
export function htmlToLines(html: string): string {
  if (!html) return "";
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|ul|ol|section)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .split("\n")
    .map((l) => l.replace(/(\s*\|\s*)+$/, "").replace(/^\s*\|\s*/, ""))
    .join("\n");
}

// Choose the best body: the plain-text part unless it is a stub, then HTML.
export function pickForwardBody(text: string | null | undefined, html: string | null | undefined): string {
  const t = (text ?? "").trim();
  const h = htmlToLines(html ?? "").trim();
  if (t.length >= 40 || !h) return t;
  return h;
}

const FORWARD_MARKER =
  /^\s*(-{2,}\s*forwarded message\s*-{2,}|begin forwarded message:?|-{2,}\s*original message\s*-{2,}|_{8,})\s*$/i;
const HEADER_LINE = /^\s*(from|sent|date|to|cc|bcc|subject|reply-to)\s*:/i;

// Drop the forwarder's own note above the forward marker and the header block
// under it, so only the original summary remains.
export function stripForwardWrapper(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").replace(/ /g, " ").split("\n");
  let start = 0;
  const marker = lines.findIndex((l) => FORWARD_MARKER.test(l));
  if (marker >= 0) start = marker + 1;
  // Skip the header block (From:/Sent:/To:/Subject:) and blank lines after it.
  let i = start;
  while (i < lines.length && (lines[i].trim() === "" || HEADER_LINE.test(lines[i]))) i++;
  // Only treat it as a header block if we actually skipped a header line.
  const skippedHeader = lines.slice(start, i).some((l) => HEADER_LINE.test(l));
  return lines
    .slice(skippedHeader ? i : start)
    .map((l) => l.replace(/^\s*(>\s?)+/, ""))
    .join("\n");
}

// ---- classification -----------------------------------------------------------

const REOPENED =
  /\b(re-?opened|re-?opening|re-?open|back open|re-?raised|re-?occurr(ed|ing)|recurr(ed|ing)|failed again|leaking again|not fixed)\b/i;
const DELAY =
  /\b(delay(ed|s|ing)?|running late|arrived late|late (delivery|start|arrival)|delivery late|behind (schedule|programme|program|plan)|slipp(ed|ing)|slippage|held up|holding up|on hold|postponed|pushed (back|out)|waiting (on|for)|awaiting|still waiting|not started|stood down|standing time)\b/i;
const ISSUE =
  /\b(issues?|problems?|defects?|snags?|faults?|faulty|leaks?|leaking|damaged?|broken|fail(ed|ure|ing|s)?|not working|clash(es)?|ncrs?|non[- ]?conformance|rejected|incorrect|wrong|unsafe|hazard|incident|blocked|no access|cannot|can't|cant|unable|stopped|stoppage|concerns?|query|queries|rfi)\b/i;
const MISSING =
  /\b(missing|outstanding|not (yet )?(delivered|arrived|received|on site|onsite|supplied|available|installed|issued|provided)|shortage|short of|short on|shortfall|no (materials?|drawings?|power|labour|access|info|information|details?)|lack of|still to (arrive|be delivered|be issued)|awaiting delivery)\b/i;
const NEGATED =
  /\b(no|zero|nil|none|without)\s+(issues?|delays?|problems?|concerns?|snags?|defects?|blockers?|incidents?|faults?)\b|\bnothing (missing|outstanding|to report)\b|\ball (materials )?(delivered|on site)\b/i;
const RESOLVED = /\b(resolved|fixed|rectified|closed( out)?|sorted|cleared|repaired|replaced)\b/i;

const BLOCKER_SECTION =
  /\b(issues?|delays?|problems?|snags?|defects?|concerns?|blockers?|outstanding|missing|constraints?|hold ?ups?|open items?|re-?opened)\b/i;

const EMPTY_ITEM = /^(n\/?a|none|nil|nothing)\b(\s+(to report|today|noted|at this time|outstanding))?\.?$/i;

function sectionReason(section: string | null): BlockerReason | null {
  if (!section || NEGATED.test(section) || RESOLVED.test(section)) return null;
  if (REOPENED.test(section) || /\bre-?opened\b/i.test(section)) return "reopened";
  if (MISSING.test(section) || /\b(missing|outstanding|to follow)\b/i.test(section)) return "missing";
  if (DELAY.test(section) || /\b(delays?|delayed|hold ?ups?)\b/i.test(section)) return "delay";
  if (ISSUE.test(section) || BLOCKER_SECTION.test(section)) return "issue";
  return null;
}

export function classify(text: string, section: string | null): { kind: SiteEventKind; reason: BlockerReason | null } {
  if (REOPENED.test(text)) return { kind: "blocker", reason: "reopened" };
  // "No delays today" / "nothing outstanding" must not read as a delay: test
  // the text with those phrases removed.
  const negated = NEGATED.test(text);
  const scrubbed = text.replace(new RegExp(NEGATED.source, "gi"), " ");
  const resolved = RESOLVED.test(text);
  const hit: BlockerReason | null = MISSING.test(scrubbed)
    ? "missing"
    : DELAY.test(scrubbed)
      ? "delay"
      : ISSUE.test(scrubbed)
        ? "issue"
        : null;
  // "Leak fixed" is progress. A delay or a missing item stays a blocker even if
  // the line also says something was sorted: a false blocker costs one tap, a
  // missed one costs days.
  if (hit && !(hit === "issue" && resolved)) return { kind: "blocker", reason: hit };
  // Items under an "Issues" / "Delays" / "Awaiting delivery" heading are
  // blockers unless the item itself says nothing is wrong or it is resolved.
  const fromSection = sectionReason(section);
  if (fromSection && !negated && !resolved && !EMPTY_ITEM.test(text.trim())) {
    return { kind: "blocker", reason: fromSection };
  }
  return { kind: "progress", reason: null };
}

const LOCATION =
  /\b(?:level|lvl|floor|room|rm|zone|area|block|bay|grid(?:line)?|riser|core|data hall|hall|plant ?room|roof|basement|building|bldg|corridor|unit|phase)\s*[-:#]?\s*[A-Za-z0-9][\w\-/.]{0,12}|\bL\d{1,2}\b|\b(?:MMR|COLO|UPS|CRAH|AHU)\s*-?\s*\d{1,3}[A-Za-z]?\b/i;

export function extractLocation(text: string): string | null {
  const re = new RegExp(LOCATION.source, "gi");
  for (const m of text.matchAll(re)) {
    const hit = m[0].trim().replace(/[.,;:]+$/, "");
    const last = hit.split(/[\s\-:#]+/).pop() ?? "";
    // "Level 2", "Room B04", "L3", "AHU-3" yes; "area of", "core drilling" no.
    if (/\d/.test(last) || /^[A-Z]/.test(last) || /^L\d/i.test(hit)) return hit;
  }
  return null;
}

// ---- splitting ----------------------------------------------------------------

const BULLET = /^\s*(?:[-*•·▪◦‣–—>]|\d{1,3}[.)]|\(?[a-z][.)]|\[\s?\]|\[x\])\s+/i;
const FOOTER_STOP =
  /^\s*(--\s*$|kind regards|best regards|regards,?$|many thanks|thanks,?$|thank you,?$|cheers,?$|sent from my|this (e-?mail|message) (and any|is confidential|may contain)|disclaimer|unsubscribe|powered by|manage (your )?notifications|view (this )?(email )?in (your )?browser|you are receiving this|©|copyright)/i;
const NOISE =
  /^\s*(hi|hello|dear|good (morning|afternoon|evening))\b.{0,40}[,!]?\s*$|^\s*(please (see|find) (below|attached)|see below|fyi)\b|^\s*\[?image[^\]]*\]?$|^\s*https?:\/\/\S+$|^\s*page \d+( of \d+)?\s*$/i;
const META_KEY =
  /^\s*(date|report date|day|weather|temperature|temp|site|project|project name|job|job no|job number|prepared by|submitted by|report by|author|ref|reference|client|contractor|shift)\s*[:\-–]\s*\S/i;

function isHeading(line: string, next: string | undefined): boolean {
  const t = line.trim();
  if (!t || t.length > 60) return false;
  if (/^#{1,6}\s+\S/.test(t)) return true;
  if (/^[=\-_]{3,}$/.test((next ?? "").trim())) return true;
  if (/:\s*$/.test(t) && !/[.!?]\s*:?$/.test(t.replace(/:\s*$/, "")) && t.split(/\s+/).length <= 6) return true;
  const letters = t.replace(/[^A-Za-z]/g, "");
  // ALL-CAPS headings are short ("WORKS COMPLETED"); a longer shouted line
  // ("NO POWER ON L2 TODAY") is an item, not a heading.
  if (letters.length >= 3 && letters === letters.toUpperCase() && t.split(/\s+/).length <= 3 && !/\d/.test(t)) return true;
  return false;
}

function cleanHeading(line: string): string {
  return line.trim().replace(/^#+\s*/, "").replace(/:\s*$/, "").trim();
}

export function splitSiteSummary(subject: string, rawBody: string): SplitResult {
  const body = stripForwardWrapper(rawBody);
  const lines = body.split("\n");

  const items: { text: string; section: string | null }[] = [];
  let section: string | null = null;
  let current: { text: string; section: string | null } | null = null;
  let prevBlank = true;

  const flush = () => {
    if (current) {
      const t = current.text.replace(/\s+/g, " ").trim();
      if (t.length >= 4 && /[A-Za-z]{2,}/.test(t)) items.push({ text: t.slice(0, MAX_EVENT_CHARS), section: current.section });
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (FOOTER_STOP.test(t)) {
      // A sign-off ends the summary, but only once there is content: a
      // "Thanks" above the report must not throw the whole report away.
      if (items.length > 0 || current) {
        flush();
        break;
      }
      prevBlank = false;
      continue;
    }
    if (!t || /^[=\-_|*~]{3,}$/.test(t)) {
      flush();
      prevBlank = true;
      continue;
    }
    if (NOISE.test(t) || META_KEY.test(t)) {
      flush();
      prevBlank = false;
      continue;
    }
    if (isHeading(t, lines[i + 1])) {
      flush();
      section = cleanHeading(t);
      prevBlank = false;
      continue;
    }
    // "Issues: leak at CRAH 3" — an inline label carries the section for one item.
    const inline = t.match(/^([A-Za-z][A-Za-z /&-]{2,30}):\s+(\S.*)$/);
    // One line is one item, unless it is a hard-wrapped continuation: it
    // starts lower-case and the line before did not end a sentence.
    const prevLine = (lines[i - 1] ?? "").trim();
    const continuation = !!current && !prevBlank && /^[a-z(]/.test(t) && !/[.!?:;]$/.test(prevLine);
    if (BULLET.test(t) || prevBlank || inline || !continuation) {
      flush();
      if (inline && !BULLET.test(t)) {
        current = { text: inline[2], section: cleanHeading(inline[1]) };
      } else {
        current = { text: t.replace(BULLET, ""), section };
      }
    } else if (current) {
      current.text += ` ${t}`;
    }
    prevBlank = false;
  }
  flush();

  const seen = new Set<string>();
  const events: SiteEvent[] = [];
  for (const it of items) {
    const key = it.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const { kind, reason } = classify(it.text, it.section);
    events.push({ kind, reason, text: it.text, section: it.section, location: extractLocation(it.text) });
    if (events.length >= MAX_EVENTS) break;
  }

  const looksLikeSummary =
    events.length >= 2 ||
    /\b(daily|site|end of day|eod|shift|progress|weekly)\s*(summary|report|diary|update|log)\b|\bscopey\b|\bsite diary\b/i.test(
      `${subject}\n${rawBody.slice(0, 4000)}`,
    );

  return { events, looksLikeSummary: looksLikeSummary && events.length > 0 };
}
