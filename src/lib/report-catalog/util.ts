import type { BranchKey, DayFacts, Totals } from "../reports-data";

/** Entries of one kind from every day in the totals, tagged with their day and branch. */
export const each = <T extends object>(t: Totals | null, f: (d: DayFacts) => T[]): (T & { day: string; branch: BranchKey })[] =>
  t ? t.list.flatMap((d) => f(d).map((x) => ({ ...x, day: d.key, branch: d.branch }))) : [];

/** Add up a record of numbers per key across days. */
export function addUp<V extends Record<string, number>>(t: Totals | null, f: (d: DayFacts) => Record<string, V>): Map<string, V> {
  const out = new Map<string, V>();
  if (!t) return out;
  for (const d of t.list)
    for (const [k, v] of Object.entries(f(d))) {
      const cur = out.get(k);
      if (!cur) out.set(k, { ...v });
      else for (const f2 in v) (cur as Record<string, number>)[f2] += v[f2];
    }
  return out;
}

/** Days since a day key, as of today. */
export const daysSince = (day: string, today: string) => Math.round((new Date(today).getTime() - new Date(day).getTime()) / 86_400_000);
