/*
 * Shared report shapes, date/range helpers, filter constants, and declarative metadata types.
 * All 40 reports are backed by live indexed SQLite queries (src/server/services/reports-*.ts).
 */

/* ------------------------------------------------------------------ dimensions & dates */

export type Channel = "dine-in" | "takeaway" | "delivery" | "foodpanda";
export const CHANNELS: { id: Channel; label: string; color: string }[] = [
  { id: "dine-in", label: "Dine-in", color: "#ea580c" },
  { id: "takeaway", label: "Takeaway", color: "#fb923c" },
  { id: "delivery", label: "Own delivery", color: "#f59e0b" },
  { id: "foodpanda", label: "Foodpanda", color: "#d946ef" },
];

/** Trading hours open at noon; sales after midnight stay on the previous business day until cut-off. */
export const OPEN_HOUR = 12;
export const hourLabel = (i: number) => {
  const h = (OPEN_HOUR + i) % 24;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
};

/** Earliest date selectable in the custom range picker. */
export const HISTORY_START = "2024-01-01";

/** A local calendar day as "YYYY-MM-DD". */
export const keyOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const dateOf = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (key: string, n: number) => {
  const d = dateOf(key);
  d.setDate(d.getDate() + n);
  return keyOf(d);
};

export const dayCount = (from: string, to: string) =>
  Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000) + 1;

export interface Range {
  from: string;
  to: string;
}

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
  /** true when built from live SQLite tables */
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

export type CategoryId =
  | "sales"
  | "menu"
  | "payments"
  | "audit"
  | "inventory"
  | "staff"
  | "operations"
  | "customers"
  | "finance";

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

/* ------------------------------------------------------------------ dates and ranges */

export type Preset =
  | "today"
  | "yesterday"
  | "7d"
  | "thisWeek"
  | "lastWeek"
  | "30d"
  | "thisMonth"
  | "lastMonth"
  | "90d"
  | "thisYear"
  | "custom";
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
      return {
        from: keyOf(new Date(d.getFullYear(), d.getMonth() - 1, 1)),
        to: keyOf(new Date(d.getFullYear(), d.getMonth(), 0)),
      };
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

export const D = (key: string, o: Intl.DateTimeFormatOptions) =>
  dateOf(key).toLocaleDateString("en-GB", o);

export function rangeText({ from, to }: Range) {
  const fy = from.slice(0, 4);
  const ty = to.slice(0, 4);
  if (from === to) return D(from, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (fy !== ty) {
    return `${D(from, { day: "numeric", month: "short", year: "numeric" })} – ${D(to, { day: "numeric", month: "short", year: "numeric" })}`;
  }
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return `${D(from, { day: "numeric" })} – ${D(to, { day: "numeric", month: "short", year: "numeric" })}`;
  }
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

/* ------------------------------------------------------------------ formatting & grouping helpers */

/** minutes after midnight as a clock time (after-midnight trading wraps round) */
export const clock = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  return `${h % 12 || 12}:${String(Math.floor(min % 60)).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

export const periodName: Record<GroupBy, string> = {
  hour: "Hour",
  day: "Day",
  week: "Week",
  month: "Month",
  bill: "Bill",
};

export function bestIndex(values: number[]) {
  let b = -1;
  let v = -Infinity;
  values.forEach((x, i) => x > v && x > 0 && ((v = x), (b = i)));
  return b;
}

export const ALL_GROUPS: GroupBy[] = ["hour", "day", "week", "month"];
export const DATE_GROUPS: GroupBy[] = ["day", "week", "month"];
