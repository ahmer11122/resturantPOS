/*
 * What every report is made of, and the tools the catalogue (lib/report-catalog/*) builds them with.
 * Each report turns the simulated history (lib/reports-data) into the same shape: headline figures, an
 * optional chart, and a table with an optional total row. The Reports screen renders any of them.
 */
import { dice } from "./seeded";
import {
  addDays,
  BRANCH_META,
  CHANNELS,
  collect,
  dateOf,
  dayCount,
  HOUR_COUNT,
  hourLabel,
  keyOf,
  METHODS,
  OPEN_HOUR,
  STAFF_OF,
  total,
  type Channel,
  type Method,
  type Range,
  type ReportFilter,
  type Totals,
} from "./reports-data";

/* ------------------------------------------------------------------ shapes */

export type Fmt = "money" | "count" | "pct" | "mins" | "text";
export type Tone = "good" | "warn" | "bad" | "info";

export interface Kpi {
  id: string;
  label: string;
  value: number;
  prev?: number | null;
  fmt: Fmt;
  /** which way is good news; "none" shows the change without colour */
  good?: "up" | "down" | "none";
  /** a line under the figure when there is nothing to compare with, or always for "name" style KPIs */
  sub?: string;
  /** the chart metric this KPI selects */
  metric?: string;
}

export interface Col {
  key: string;
  label: string;
  fmt: Fmt;
  strong?: boolean;
  muted?: boolean;
  /** money shown with a leading minus */
  minus?: boolean;
  /** show the change of this key against the comparison period */
  delta?: string;
  deltaGood?: "up" | "down";
  /** draw a share-of-total bar for this key */
  share?: string;
  /** collapse on narrow tables */
  optional?: boolean;
  left?: boolean;
}

export interface Row {
  id: string;
  label: string;
  sub?: string;
  dot?: string;
  cells: Record<string, number | string>;
  prev?: Record<string, number> | null;
  tones?: Record<string, Tone>;
  best?: boolean;
  /** a running total inside a statement (gross profit, total revenue): shown in the table, left out of rankings */
  subtotal?: boolean;
  /** clicking the row opens this range one level deeper (an hour opens its bills) */
  drill?: { range: Range; groupBy: GroupBy; hour?: number };
}

export interface ChartSpec {
  /** heading over the chart, when "<metric> by <first column>" is not what it shows */
  title?: string;
  labels: string[];
  subs?: string[];
  metrics: { key: string; label: string; fmt: Fmt }[];
  cur: Record<string, number[]>;
  prev: Record<string, number[]> | null;
  /** the bar to point out on first view */
  best?: number;
}

export interface ReportResult {
  kpis: Kpi[];
  chart?: ChartSpec;
  /** show the best-selling dishes beside the chart */
  topProducts?: boolean;
  /** the rows are payment methods: show them as a share ring instead of a ranked list */
  paymentMix?: boolean;
  /** add the staff and labour summary */
  staffPanel?: boolean;
  firstCol: string;
  columns: Col[];
  rows: Row[];
  total?: Row;
  note: string;
  /** true when built from live SQLite tables (skips demo side cards and collect() in StoryReport) */
  live?: boolean;
  /** server-aggregated channel breakdown for live reports */
  channels?: Array<{
    id: string;
    label: string;
    color: string;
    net: number;
    orders: number;
    prevNet?: number | null;
  }>;
}

export type GroupBy = "hour" | "day" | "week" | "month" | "bill";

export interface ReportCtx {
  range: Range;
  prevRange: Range | null;
  groupBy: GroupBy;
  filter: ReportFilter;
  now: Date;
  cur: Totals;
  before: Totals | null;
  /** totals for any range under the same filters (memoised per build) */
  sum: (r: Range) => Totals;
  /** the comparison range for a range inside the current one */
  shift: (r: Range) => Range | null;
}

export type CategoryId = "sales" | "menu" | "payments" | "audit" | "inventory" | "staff" | "operations" | "customers" | "finance";

export type ReportDaypart = "lunch" | "afternoon" | "dinner" | "late";
export type ReportFilterKey = "channels" | "dayparts" | "staff" | "categories";

export const REPORT_DAYPARTS: ReadonlyArray<{ id: ReportDaypart; label: string; hint: string }> = [
  { id: "lunch", label: "Lunch", hint: "12 – 3 PM" },
  { id: "afternoon", label: "Afternoon", hint: "3 – 6 PM" },
  { id: "dinner", label: "Dinner", hint: "6 – 10 PM" },
  { id: "late", label: "Late night", hint: "10 PM – 4 AM" },
];

export interface ReportDef {
  id: string;
  title: string;
  category: CategoryId;
  description: string;
  /** reports laid out over time offer these groupings */
  groups?: GroupBy[];
  /** filter controls supported by this live report */
  filters?: ReadonlyArray<ReportFilterKey>;
  isNew?: boolean;
  /** true for reports connected to live SQLite tables */
  live?: boolean;
  /** not available yet: the reason */
  locked?: string;
  build?: (ctx: ReportCtx) => ReportResult;
}

export const CATEGORIES: { id: CategoryId; label: string; icon: string }[] = [
  { id: "sales", label: "Sales", icon: "receipt" },
  { id: "menu", label: "Item & menu", icon: "menu" },
  { id: "payments", label: "Payment & cash", icon: "wallet" },
  { id: "audit", label: "Audit & control", icon: "audit" },
  { id: "inventory", label: "Inventory", icon: "inventory" },
  { id: "staff", label: "Staff", icon: "staff" },
  { id: "operations", label: "Operations", icon: "kitchen" },
  { id: "customers", label: "Customers", icon: "customers" },
  { id: "finance", label: "Finance & tax", icon: "tax" },
];

/* ------------------------------------------------------------------ who can open what */

export type ViewerRole = "owner" | "manager" | "accountant" | "cashier" | "kitchen";
export const VIEWER_ROLES: { id: ViewerRole; label: string; sees: CategoryId[] | "all"; note: string }[] = [
  { id: "owner", label: "Owner", sees: "all", note: "Every report" },
  { id: "manager", label: "Branch manager", sees: ["sales", "menu", "payments", "audit", "inventory", "staff", "operations", "customers"], note: "All but finance & tax" },
  { id: "accountant", label: "Accountant", sees: ["sales", "payments", "finance", "customers", "inventory"], note: "Money, stock value and tax" },
  { id: "cashier", label: "Cashier", sees: ["payments"], note: "Payment & cash reports only" },
  { id: "kitchen", label: "Kitchen lead", sees: ["menu", "inventory", "operations"], note: "Menu, stock and kitchen" },
];
export const canOpen = (role: ViewerRole, cat: CategoryId) => {
  const r = VIEWER_ROLES.find((x) => x.id === role);
  return !r || r.sees === "all" || r.sees.includes(cat);
};

/* ------------------------------------------------------------------ dates and ranges */

export type Preset = "today" | "yesterday" | "7d" | "thisWeek" | "lastWeek" | "30d" | "thisMonth" | "lastMonth" | "90d" | "thisYear" | "custom";
export type Compare = "previous" | "lastYear" | "none";

export const PRESETS: { id: Exclude<Preset, "custom">; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "7d", label: "Last 7 days" },
  { id: "thisWeek", label: "This week" },
  { id: "lastWeek", label: "Last week" },
  { id: "30d", label: "Last 30 days" },
  { id: "thisMonth", label: "This month" },
  { id: "lastMonth", label: "Last month" },
  { id: "90d", label: "Last 90 days" },
  { id: "thisYear", label: "This year" },
];

const monday = (key: string) => addDays(key, -((dateOf(key).getDay() + 6) % 7));

export function presetRange(p: Exclude<Preset, "custom">, now: Date): Range {
  const t = keyOf(now);
  const y = addDays(t, -1);
  const d = dateOf(t);
  switch (p) {
    case "today":
      return { from: t, to: t };
    case "yesterday":
      return { from: y, to: y };
    case "7d":
      return { from: addDays(y, -6), to: y };
    case "thisWeek":
      return { from: monday(t), to: t };
    case "lastWeek":
      return { from: addDays(monday(t), -7), to: addDays(monday(t), -1) };
    case "30d":
      return { from: addDays(y, -29), to: y };
    case "thisMonth":
      return { from: keyOf(new Date(d.getFullYear(), d.getMonth(), 1)), to: t };
    case "lastMonth":
      return { from: keyOf(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: keyOf(new Date(d.getFullYear(), d.getMonth(), 0)) };
    case "90d":
      return { from: addDays(y, -89), to: y };
    case "thisYear":
      return { from: keyOf(new Date(d.getFullYear(), 0, 1)), to: t };
  }
}

export function compareRange(r: Range, c: Compare): Range | null {
  if (c === "none") return null;
  if (c === "lastYear") return { from: addDays(r.from, -364), to: addDays(r.to, -364) };
  const n = dayCount(r.from, r.to);
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
}

export const D = (key: string, o: Intl.DateTimeFormatOptions) => dateOf(key).toLocaleDateString("en-GB", o);
export function rangeText({ from, to }: Range) {
  const fy = from.slice(0, 4), ty = to.slice(0, 4);
  if (from === to) return D(from, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (fy !== ty) return `${D(from, { day: "numeric", month: "short", year: "numeric" })} – ${D(to, { day: "numeric", month: "short", year: "numeric" })}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${D(from, { day: "numeric" })} – ${D(to, { day: "numeric", month: "short", year: "numeric" })}`;
  return `${D(from, { day: "numeric", month: "short" })} – ${D(to, { day: "numeric", month: "short", year: "numeric" })}`;
}
export function rangeShort({ from, to }: Range) {
  if (from === to) return D(from, { day: "numeric", month: "short" });
  return `${D(from, { day: "numeric", month: "short" })} – ${D(to, { day: "numeric", month: "short" })}`;
}

/** The grouping a range opens with. */
export function autoGroup(r: Range): Exclude<GroupBy, "bill"> {
  const n = dayCount(r.from, r.to);
  return n === 1 ? "hour" : n <= 31 ? "day" : n <= 120 ? "week" : "month";
}

interface Bucket {
  label: string;
  sub?: string;
  range: Range;
  drill?: GroupBy;
}

function buckets(r: Range, g: Exclude<GroupBy, "hour" | "bill">): Bucket[] {
  const out: Bucket[] = [];
  const long = dayCount(r.from, r.to) > 14;
  if (g === "day") {
    for (let k = r.from; k <= r.to; k = addDays(k, 1))
      out.push({
        label: long ? D(k, { day: "numeric", month: "short" }) : D(k, { weekday: "short" }),
        sub: long ? D(k, { weekday: "short" }) : D(k, { day: "numeric", month: "short" }),
        range: { from: k, to: k },
        drill: "hour",
      });
  } else if (g === "week") {
    for (let k = monday(r.from); k <= r.to; k = addDays(k, 7)) {
      const from = k < r.from ? r.from : k;
      const to = addDays(k, 6) > r.to ? r.to : addDays(k, 6);
      out.push({ label: `Wk ${D(from, { day: "numeric", month: "short" })}`, sub: rangeShort({ from, to }), range: { from, to }, drill: "day" });
    }
  } else {
    let d = dateOf(r.from);
    d = new Date(d.getFullYear(), d.getMonth(), 1);
    while (keyOf(d) <= r.to) {
      const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
      const from = keyOf(d) < r.from ? r.from : keyOf(d);
      const to = keyOf(end) > r.to ? r.to : keyOf(end);
      out.push({ label: d.toLocaleDateString("en-GB", { month: "short" }), sub: String(d.getFullYear()), range: { from, to }, drill: "day" });
      d = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    }
  }
  return out;
}

/** A day's totals cut down to one hour (whole-day figures are shared out by that hour's sales). */
function hourTotals(t: Totals, i: number): Totals {
  const s = t.net ? t.hourNet[i] / t.net : 0;
  const sc = <K extends string>(rec: Record<K, number>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, (v as number) * s])) as Record<K, number>;
  return {
    ...t,
    net: t.hourNet[i],
    orders: t.hourOrders[i],
    guests: t.guests * s,
    discounts: t.discounts * s,
    discountCount: t.discountCount * s,
    comps: t.comps * s,
    compCount: t.compCount * s,
    refunds: t.refunds * s,
    refundCount: t.refundCount * s,
    voids: t.voids * s,
    voidCount: t.voidCount * s,
    tax: t.tax * s,
    service: t.service * s,
    tips: t.tips * s,
    labourHours: t.labourHours / HOUR_COUNT,
    labourCost: t.labourCost / HOUR_COUNT,
    cashExpected: t.cashExpected * s,
    cashCounted: t.cashCounted * s,
    chNet: sc(t.chNet),
    chOrders: sc(t.chOrders),
    pay: sc(t.pay),
    payCount: sc(t.payCount),
    taxable: sc(t.taxable),
  };
}

/* ------------------------------------------------------------------ helpers for reports */

export const div = (a: number, b: number) => (b ? a / b : 0);
export const gross = (t: Totals) => t.net + t.discounts + t.comps + t.refunds;
export const wallets = (r: Record<string, number>) => r.JazzCash + r.Easypaisa;
export const sumBy = <T,>(list: readonly T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0);
export const rs = (n: number) => `Rs ${Math.round(n).toLocaleString("en-PK")}`;
/** minutes after midnight as a clock time (after-midnight trading wraps round) */
export const clock = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  return `${h % 12 || 12}:${String(Math.floor(min % 60)).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
/** newest first, across days */
export const newestFirst = <T extends { day: string; at: number }>(a: T, z: T) => (z.day + String(z.at).padStart(5, "0")).localeCompare(a.day + String(a.at).padStart(5, "0"));

/**
 * Rows over time: one per hour, day, week or month. `metrics` reads what a row shows from its totals.
 * Returns rows with their comparison values and the chart series.
 */
export function overTime(ctx: ReportCtx, metrics: (t: Totals, range?: Range) => Record<string, number>, chartKeys: { key: string; label: string; fmt: Fmt }[]) {
  const { groupBy } = ctx;
  let parts: { label: string; sub?: string; cur: Record<string, number>; prev: Record<string, number> | null; drill?: Row["drill"]; range?: Range }[];
  if (groupBy === "hour") {
    const oneDay = ctx.range.from === ctx.range.to;
    parts = Array.from({ length: HOUR_COUNT }, (_, i) => ({
      label: hourLabel(i),
      sub: `– ${hourLabel(i + 1)}`,
      cur: metrics(hourTotals(ctx.cur, i)),
      prev: ctx.before ? metrics(hourTotals(ctx.before, i)) : null,
      // one day's hour opens the bills rung up in it
      drill: oneDay ? { range: ctx.range, groupBy: "bill" as const, hour: i } : undefined,
    }));
  } else {
    parts = buckets(ctx.range, groupBy === "bill" ? "day" : groupBy).map((b) => {
      const pr = ctx.shift(b.range);
      return {
        label: b.label,
        sub: b.sub,
        cur: metrics(ctx.sum(b.range), b.range),
        prev: pr ? metrics(ctx.sum(pr), pr) : null,
        drill: b.drill ? { range: b.range, groupBy: b.drill } : undefined,
        range: b.range,
      };
    });
  }
  const chart: ChartSpec = {
    labels: parts.map((p) => p.label),
    subs: parts.map((p) => p.sub ?? ""),
    metrics: chartKeys,
    cur: Object.fromEntries(chartKeys.map((m) => [m.key, parts.map((p) => p.cur[m.key] ?? 0)])),
    prev: ctx.before ? Object.fromEntries(chartKeys.map((m) => [m.key, parts.map((p) => p.prev?.[m.key] ?? 0)])) : null,
  };
  return { parts, chart };
}

export const periodName: Record<GroupBy, string> = { hour: "Hour", day: "Day", week: "Week", month: "Month", bill: "Bill" };

export function bestIndex(values: number[]) {
  let b = -1, v = -Infinity;
  values.forEach((x, i) => x > v && x > 0 && ((v = x), (b = i)));
  return b;
}

export const ALL_GROUPS: GroupBy[] = ["hour", "day", "week", "month"];
export const DATE_GROUPS: GroupBy[] = ["day", "week", "month"];

/** The "When" cells of a log row: date, and the clock time underneath. */
export const when = (day: string, at: number) => ({ label: D(day, { day: "numeric", month: "short" }), sub: clock(at) });

export const channelLabel = (c: Channel) => CHANNELS.find((x) => x.id === c)?.label ?? c;
export const methodLabel = (m: Method) => METHODS.find((x) => x.id === m)?.label ?? m;
export const branchName = (b: keyof typeof BRANCH_META) => BRANCH_META[b].name;

/* ------------------------------------------------------------------ bill level */

/**
 * The bills behind one hour of one day: the bottom of every drill-down. Bills are rebuilt from that
 * hour's totals (count, sales, channels and payment mix), so they add up to the hour's figures.
 */
export function billsResult(range: Range, hour: number, filter: ReportFilter, now: Date): ReportResult {
  const days = collect(range, filter, now);
  const rows: Row[] = [];
  let net = 0, tax = 0, disc = 0;
  for (const d of days) {
    const n = Math.round(d.hourOrders[hour] ?? 0);
    const sales = d.hourNet[hour] ?? 0;
    if (!n || sales <= 0) continue;
    const { r, between, weighted, pick, chance } = dice(`${d.key}:${d.branch}:bills:${hour}`);
    const w = Array.from({ length: n }, () => between(0.45, 1.8));
    const ws = w.reduce((a, b) => a + b, 0);
    let no = 100000 + Math.floor(r() * 400000) + hour * 40;
    const chans = CHANNELS.map((c) => c.id).filter((c) => d.chNet[c] > 0);
    for (let i = 0; i < n; i++) {
      const amount = (sales * w[i]) / ws;
      const ch = chans.length ? weighted(chans, (c) => d.chNet[c]) : "dine-in";
      const m: Method = ch === "foodpanda" ? "Foodpanda" : weighted(METHODS.map((x) => x.id).filter((x) => x !== "Foodpanda"), (x) => d.pay[x]);
      const rate = METHODS.find((x) => x.id === m)!.tax;
      const dc = chance(0.09) ? amount * 0.1 : 0;
      const crew = STAFF_OF[d.branch];
      const by = ch === "dine-in" ? pick(crew.waiters) : pick(crew.cashiers);
      const at = (OPEN_HOUR + hour) * 60 + Math.floor((60 * (i + r())) / n);
      no += 1 + Math.floor(r() * 3);
      rows.push({
        id: `${d.key}-${d.branch}-${no}`,
        label: `#${no}`,
        sub: `${clock(at)} · ${D(d.key, { day: "numeric", month: "short" })}`,
        cells: { branch: BRANCH_META[d.branch].name, type: channelLabel(ch), by, items: Math.max(1, Math.round(amount / 430)), method: methodLabel(m), disc: dc, net: amount, tax: amount * rate, total: amount * (1 + rate) },
        tones: { type: ch === "dine-in" ? "info" : ch === "foodpanda" ? "warn" : "good" },
      });
      net += amount;
      tax += amount * rate;
      disc += dc;
    }
  }
  rows.sort((a, z) => String(a.sub).localeCompare(String(z.sub)));
  return {
    kpis: [
      { id: "bills", label: "Bills", value: rows.length, fmt: "count", good: "none", sub: `${hourLabel(hour)} – ${hourLabel(hour + 1)}` },
      { id: "net", label: "Net sales", value: net, fmt: "money", good: "none" },
      { id: "avg", label: "Avg bill", value: div(net, rows.length), fmt: "money", good: "none" },
      { id: "tax", label: "Sales tax", value: tax, fmt: "money", good: "none", sub: disc ? `${rs(disc)} discounted` : "no discounts" },
    ],
    firstCol: "Bill",
    columns: [
      { key: "branch", label: "Branch", fmt: "text", left: true, optional: true },
      { key: "type", label: "Order type", fmt: "text", left: true },
      { key: "by", label: "Rung up by", fmt: "text", left: true, optional: true },
      { key: "items", label: "Items", fmt: "count", optional: true },
      { key: "method", label: "Paid by", fmt: "text", left: true },
      { key: "disc", label: "Discount", fmt: "money", muted: true, optional: true },
      { key: "net", label: "Net", fmt: "money", strong: true },
      { key: "tax", label: "Tax", fmt: "money", optional: true },
      { key: "total", label: "Bill total", fmt: "money" },
    ],
    rows,
    total: rows.length ? { id: "total", label: `${rows.length} bills`, cells: { branch: "", type: "", by: "", items: sumBy(rows, (x) => Number(x.cells.items)), method: "", disc, net, tax, total: net + tax } } : undefined,
    note: "Every bill closed in this hour. Totals match the hour's row in the summary.",
  };
}

/* ------------------------------------------------------------------ running a report */

/** Runs a report for the chosen dates and filters. `hour` with groupBy "bill" opens that hour's bills. */
export function runReport(def: ReportDef, opts: { range: Range; compare: Compare; groupBy: GroupBy; filter: ReportFilter; now: Date; hour?: number }): ReportResult | null {
  if (!def.build) return null;
  if (opts.groupBy === "bill" && opts.hour !== undefined) return billsResult(opts.range, opts.hour, opts.filter, opts.now);
  const memo = new Map<string, Totals>();
  const sum = (r: Range) => {
    const k = `${r.from}|${r.to}`;
    if (!memo.has(k)) memo.set(k, total(collect(r, opts.filter, opts.now)));
    return memo.get(k)!;
  };
  const prevRange = compareRange(opts.range, opts.compare);
  const offset = prevRange ? dayCount(prevRange.from, opts.range.from) - 1 : 0;
  const shift = (r: Range) => (prevRange ? { from: addDays(r.from, -offset), to: addDays(r.to, -offset) } : null);
  const groupBy = def.groups ? (def.groups.includes(opts.groupBy) ? opts.groupBy : def.groups.includes(autoGroup(opts.range)) ? autoGroup(opts.range) : def.groups[0]) : opts.groupBy === "bill" ? autoGroup(opts.range) : opts.groupBy;
  const ctx: ReportCtx = {
    range: opts.range,
    prevRange,
    groupBy,
    filter: opts.filter,
    now: opts.now,
    cur: sum(opts.range),
    before: prevRange ? sum(prevRange) : null,
    sum,
    shift,
  };
  return def.build(ctx);
}

export { keyOf };
