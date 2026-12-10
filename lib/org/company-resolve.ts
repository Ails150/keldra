import { companyKey } from "./company-key";

// Which company a name belongs to, after corrections. Pure: no database.
//
// A correction links an old name to a new one. The latest correction for an
// old name that hasn't been reversed is the one that counts; corrections chain (A → B, then B → C means
// A, B and C are one company, shown as C). The list's own spelling wins for
// the company a name ends up at.

/** `reversed`: a correction made by mistake and reversed; it no longer counts. */
export type CompanyCorrection = { fromName: string; toName: string; at: string; reversed?: boolean };

export type CompanyResolver = {
  /** The key of the company this name belongs to after corrections. */
  key: (name: string) => string;
  /** The name to show for the company this name belongs to. */
  name: (name: string) => string;
  /** True when this exact company (by key) has been corrected to another one. */
  correctedAway: (name: string) => boolean;
};

const tidy = (n: string) => n.trim().replace(/\s+/g, " ");

export function companyResolver(corrections: CompanyCorrection[], listSpellings: string[] = []): CompanyResolver {
  const latest = new Map<string, { toKey: string; toName: string }>();
  for (const c of [...corrections].filter((x) => !x.reversed).sort((a, b) => a.at.localeCompare(b.at))) {
    const from = companyKey(c.fromName);
    const to = companyKey(c.toName);
    if (from && to && from !== to) latest.set(from, { toKey: to, toName: tidy(c.toName) });
  }
  const spelling = new Map<string, string>();
  for (const n of listSpellings) {
    const k = companyKey(n);
    if (k && !spelling.has(k)) spelling.set(k, tidy(n));
  }
  const key = (name: string) => {
    let k = companyKey(name);
    const seen = new Set([k]);
    for (let hop = latest.get(k); hop && !seen.has(hop.toKey); hop = latest.get(k)) {
      k = hop.toKey;
      seen.add(k);
      if (!spelling.has(k)) spelling.set(k, hop.toName);
    }
    return k;
  };
  return {
    key,
    name: (n: string) => {
      const k = key(n);
      return spelling.get(k) ?? tidy(n);
    },
    correctedAway: (n: string) => latest.has(companyKey(n)),
  };
}
