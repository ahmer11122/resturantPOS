"use client";

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowDownRight, ArrowLeft, ArrowUpRight, ArrowRight, Calculator, Download, Info, Sparkles, Sigma, Trophy } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsDark } from "@/hooks/use-theme";
import { rangeText, type Col, type GroupBy, type Kpi, type ReportDef, type ReportResult, type Row } from "@/lib/report-defs";
import { CHANNELS, collect, dateOf, DAYPARTS, keyOf, rangeKeys, total, type Range, type ReportFilter, filterKey } from "@/lib/reports-data";
import { change, fmtAxis, fmtBig, fmtValue } from "./report-format";
import { Delta } from "./report-kpis";
import { CustomerCard } from "./customer-card";
import { ExpenseCard } from "./expense-card";
import { InventoryCard } from "./inventory-card";
import { PaymentMix } from "./payment-mix";
import { ReportTable } from "./report-table";
import { StaffPanel } from "./staff-panel";
import { photosFor, StatCard } from "./stat-card";
import { STAT_GRID } from "@/components/stat-card-style";
import { TaxCard } from "./tax-card";
import { TopDishes } from "./top-dishes";
import { TopProducts } from "./top-products";

/* ------------------------------------------------------------------ look */

const OR = "#ea580c";
const INK = "#3f3a36";
/** reports that show no "Every …" table under their cards */
const NO_TABLE = new Set(["stock-levels"]);

const CARD = "rounded-[20px] border border-[#ece8e4] bg-white shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)] dark:border-white/[0.08] dark:bg-card dark:shadow-none";
const SM_BTN = "inline-flex h-[34px] items-center gap-2 rounded-full border px-[13px] text-[13px] font-semibold whitespace-nowrap transition-colors";
const LIGHT_BTN = "border-[#ece8e4] bg-white hover:bg-[#faf8f5] dark:border-white/10 dark:bg-white/[0.04]";
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIME_COLS = new Set(["Hour", "Day", "Week", "Month"]);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const plural = (w: string) => (/[^aeiou]y$/i.test(w) ? w.slice(0, -1) + "ies" : /(s|ch|sh|x)$/i.test(w) ? w + "es" : w + "s");
const lower = (w: string) => (w === w.toUpperCase() ? w : w.charAt(0).toLowerCase() + w.slice(1));
const short = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : String(Math.round(v)));

const AV_TONES = [
  ["#fde2cf", "#9a3412"],
  ["#e0e7ff", "#3730a3"],
  ["#dcfce7", "#166534"],
  ["#fae8ff", "#86198f"],
  ["#fef3c7", "#92400e"],
  ["#e0f2fe", "#075985"],
];
const toneOf = (name: string) => AV_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_TONES.length];

function Avatar({ name }: { name: string }) {
  const [bg, fg] = toneOf(name);
  return (
    <span className="inline-grid size-[30px] shrink-0 place-items-center rounded-full text-[11px] font-semibold bg-(--av) text-(--av-fg) dark:bg-[color-mix(in_oklab,var(--av)_16%,transparent)] dark:text-(--av)" style={{ "--av": bg, "--av-fg": fg } as CSSProperties}>
      {name
        .split(" ")
        .map((p) => p[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()}
    </span>
  );
}

function Rank({ n }: { n: number }) {
  return (
    <span
      className={cn(
        "grid size-[30px] shrink-0 place-items-center rounded-[10px] text-[12.5px] font-semibold tabular-nums",
        n === 1 ? "bg-[#fff1e6] text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#fdba74]" : "border border-[#ece8e4] bg-[#faf8f5] text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]",
      )}
    >
      {n}
    </span>
  );
}

function Head({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="mb-3 flex min-w-0 items-center gap-2">
      <h3 className="shrink-0 text-[15px] font-semibold tracking-[-0.015em]">{title}</h3>
      {sub && <span className="truncate text-[12.5px] text-muted-foreground">· {sub}</span>}
      <span className="flex-1" />
      {right}
    </div>
  );
}

/* ------------------------------------------------------------------ the chart */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** A round step for the y-axis, so there are about four gridlines. */
const niceStep = (span: number) => {
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
};

/** Catmull-Rom through the points, as cubic Béziers: a soft line that still passes every value. */
function smooth(p: (readonly [number, number])[]) {
  if (!p.length) return "";
  let d = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] ?? p[i];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[i + 2] ?? p2;
    const t = 1 / 6;
    d += ` C${(p1[0] + (p2[0] - p0[0]) * t).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) * t).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) * t).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) * t).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

interface Bar {
  label: string;
  long: string;
  v: number;
  p: number | null;
}

const CH = 230;
const PAD = { l: 42, r: 12, t: 12, b: 26 };

/** This period as a soft orange line over a light fill and the period before as a dashed grey line,
    the same chart as Sales today on the dashboard. Pointing at it reads out both values. */
function StoryChart({ bars, fmt, curName, prevName }: { bars: Bar[]; fmt: Col["fmt"]; curName: string; prevName: string | null }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = bars.length;
  const at = Math.min(hover ?? n - 1, n - 1);
  const withPrev = !!prevName && bars.some((b) => b.p !== null);
  const vals = bars.flatMap((b) => (withPrev ? [b.v, b.p ?? 0] : [b.v]));
  const hi = Math.max(fmt === "pct" ? 1 : 10, ...vals),
    lo = Math.min(0, ...vals);
  const step = niceStep(hi - lo || 1);
  const max = Math.ceil(hi / step) * step,
    min = Math.floor(lo / step) * step;
  const rawTicks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) rawTicks.push(Math.round(v * 1000) / 1000);
  const ticks = [...new Set(rawTicks)];
  const iw = Math.max(0, W - PAD.l - PAD.r),
    ih = CH - PAD.t - PAD.b;
  const X = (i: number) => PAD.l + (n > 1 ? (i * iw) / (n - 1) : iw / 2);
  const Y = (v: number) => PAD.t + ih - ((v - min) / (max - min || 1)) * ih;
  const base = PAD.t + ih;
  const cur = bars.map((b, i) => [X(i), Y(b.v)] as const);
  const before = withPrev ? bars.map((b, i) => [X(i), Y(b.p ?? 0)] as const) : null;
  const line = smooth(cur);
  // name every k-th point, so long names never run into each other
  const gap = n > 1 ? iw / (n - 1) : iw;
  const maxLabelLen = n > 0 ? Math.max(1, ...bars.map((b) => b.label.length)) : 1;
  const every = Math.max(1, Math.ceil((maxLabelLen * 6.2 + 16) / Math.max(gap, 1)));
  const pick = (clientX: number, el: Element) => {
    const x = clientX - el.getBoundingClientRect().left;
    setHover(n > 1 ? Math.max(0, Math.min(n - 1, Math.round(((x - PAD.l) / iw) * (n - 1)))) : 0);
  };
  const a = n > 0 ? bars[at] : undefined;
  const tipRight = X(at) < W - 210;

  if (n === 0) {
    return (
      <div ref={ref} className="grid h-[230px] place-items-center text-[13px] text-muted-foreground">
        No data in this date range.
      </div>
    );
  }

  return (
    <div ref={ref} className="relative mt-2.5 h-[230px] touch-none select-none">
      {W > 0 && n > 0 && (
        <svg
          width={W}
          height={CH}
          className="absolute inset-0 overflow-visible"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`Chart of ${curName.toLowerCase()} over the period${withPrev ? ", with the period before as a dashed line" : ""}`}
        >
          <defs>
            <linearGradient id="story-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={OR} stopOpacity="0.16" />
              <stop offset="1" stopColor={OR} stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={Y(t)} y2={Y(t)} className="stroke-[#efebe7] dark:stroke-white/[0.06]" strokeDasharray={t ? "3 4" : undefined} />
              <text x={PAD.l - 10} y={Y(t) + 4} textAnchor="end" className="fill-[#a8a29e] text-[11px] tabular-nums">
                {t ? fmtAxis(t, fmt) : 0}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            if (i % every !== 0) return null;
            const w = b.label.length * 6.2;
            return (
              <text key={i} x={Math.min(Math.max(X(i), w / 2), W - w / 2)} y={CH - 6} textAnchor="middle" className={cn("text-[11px]", i === at ? "fill-[#1c1917] font-semibold dark:fill-white" : "fill-[#a8a29e]")}>
                {b.label}
              </text>
            );
          })}
          <line x1={X(at)} x2={X(at)} y1={PAD.t} y2={base} className="stroke-[#d6d3d1] dark:stroke-white/20" />
          {before && <path d={smooth(before)} fill="none" stroke="#a8a29e" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" />}
          {n > 1 && <path d={`${line} L${cur[n - 1][0]},${base} L${cur[0][0]},${base} Z`} fill="url(#story-fill)" />}
          <path d={line} fill="none" stroke={OR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          {a && before && <circle cx={X(at)} cy={Y(a.p ?? 0)} r="4" fill="#a8a29e" className="stroke-white dark:stroke-card" strokeWidth="2" />}
          {a && <circle cx={X(at)} cy={Y(a.v)} r="4.5" fill={OR} className="stroke-white dark:stroke-card" strokeWidth="2.5" />}
        </svg>
      )}
      {W > 0 && a && (
        <div
          className="pointer-events-none absolute top-1 rounded-[10px] bg-[#1c1917] px-2.5 py-[7px] text-[11.5px] leading-[1.5] whitespace-nowrap text-white shadow-[0_8px_20px_-10px_rgba(0,0,0,0.4)] dark:bg-popover dark:text-popover-foreground dark:shadow-[0_12px_28px_-10px_rgba(0,0,0,0.7)] dark:ring-1 dark:ring-white/10"
          style={tipRight ? { left: X(at) + 12 } : { right: W - X(at) + 12 }}
        >
          <b className="font-semibold">{a.long}</b>
          <span className="block">
            <span className="mr-1.5 inline-block size-2 rounded-[2px] bg-[#ea580c]" />
            {curName} {fmtValue(a.v, fmt)}
          </span>
          {before && (
            <span className="block">
              <span className="mr-1.5 inline-block size-2 rounded-[2px] bg-[#a8a29e]" />
              {prevName} {fmtValue(a.p ?? 0, fmt)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** The change chip beside the big figure, green when the move is good and red when it is not. */
function Chip({ value, good }: { value: number; good: Kpi["good"] }) {
  const up = value >= 0;
  const tone = good === "none" || Math.abs(value) < 0.05 ? "neutral" : up === (good !== "down") ? "good" : "bad";
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full py-0.5 pr-[7px] pl-1 text-[12px] font-semibold tabular-nums",
        tone === "good" && "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-green-400",
        tone === "bad" && "bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400",
        tone === "neutral" && "bg-[#f5f5f4] text-[#57534e] dark:bg-white/[0.08] dark:text-white/70",
      )}
    >
      <Icon className="size-[13px]" strokeWidth={2.4} />
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

const GROUP_NAME: Record<GroupBy, string> = {
  hour: "Hourly",
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  bill: "By bill",
};
const PILL_ON = "bg-white text-[#1c1917] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/15 dark:text-white";
const PILL_OFF = "text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white";

/* ------------------------------------------------------------------ the screen */

export interface StoryReportProps {
  def: ReportDef;
  result: ReportResult;
  range: Range;
  prevRange: Range | null;
  now: Date;
  filter: ReportFilter;
  /** the chart's metric, picked from a headline tile */
  metric: string | null;
  onMetric: (m: string) => void;
  group: GroupBy;
  onGroup: ((g: GroupBy) => void) | null;
  backTo: string | null;
  onBack: () => void;
  onDrill: (r: Row) => void;
  onCsv: () => void;
  /** opens the details behind a card; undefined when this role may not see that report */
  details: (reportId: string) => (() => void) | undefined;
}

/**
 * Any report as a one-screen story, laid out like Refunds & voids: the
 * headline figures, the chart, who or what led, what moved, the channel mix, when it happened,
 * the highlights and the full table.
 */
export function StoryReport({ def, result, range, prevRange, now, filter, metric, onMetric, group, onGroup, backTo, onBack, onDrill, onCsv, details }: StoryReportProps) {
  const tableRef = useRef<HTMLDivElement>(null);
  const dark = useIsDark();
  const isLive = Boolean(result.live);
  const days = rangeKeys(range);
  const hasPrev = !!prevRange;
  const prevName = hasPrev ? (days.length === 7 ? "Week before" : days.length === 1 ? "Day before" : "Period before") : null;

  /* the column the report is about, and how its rows rank on it */
  const cols = result.columns.filter((c) => !c.delta && !c.share);
  const main = cols.find((c) => c.strong) ?? cols.find((c) => c.fmt === "money") ?? cols.find((c) => c.fmt !== "text") ?? cols[0];
  const second = cols.find((c) => c !== main && c.fmt === "count");
  const additive = main.fmt === "money" || main.fmt === "count";
  const timeRows = TIME_COLS.has(result.firstCol);
  const singular = lower(result.firstCol === "Name" ? "Person" : result.firstCol === "Paid by" ? "Method" : result.firstCol === "When" ? "Entry" : result.firstCol);
  const many = singular === "person" ? "people" : plural(singular);
  const val = (r: Row) => num(r.cells[main.key]);
  const numeric = result.rows.filter((r) => !r.subtotal && typeof r.cells[main.key] === "number");
  /* a statement mixes money in and money out (costs as minus): rank those by size, not sign */
  const mixed = numeric.some((r) => val(r) < 0) && numeric.some((r) => val(r) > 0);
  const size = (r: Row) => (mixed ? Math.abs(val(r)) : val(r));
  const ranked = [...numeric].sort((a, z) => size(z) - size(a));
  /* in a statement each line is read against its own share column (% of revenue), not the sum of the lines */
  const pctCol = mixed ? cols.find((c) => c.fmt === "pct") : undefined;
  const totalMain = result.total && typeof result.total.cells[main.key] === "number" ? num(result.total.cells[main.key]) : numeric.reduce((s, r) => s + val(r), 0);
  const mainKpi = result.kpis.find((k) => k.metric === main.key || k.id === main.key);
  const good: Kpi["good"] = mainKpi?.good ?? main.deltaGood ?? "up";
  const lowIsGood = good === "down";
  const top = lowIsGood && timeRows ? [...ranked].reverse() : ranked;

  /* the chart */
  const chart = result.chart;
  const chartKey = chart ? (chart.metrics.some((m) => m.key === metric) ? metric! : chart.metrics[0]?.key) : null;
  const chartMetric = chart?.metrics.find((m) => m.key === chartKey);
  const chartKpi = result.kpis.find((k) => k.metric === chartKey);
  const bars: Bar[] =
    chart && chartKey
      ? chart.labels.map((l, i) => ({
          label: l,
          long: chart.subs?.[i] ? `${l} · ${chart.subs[i]}` : l,
          v: chart.cur[chartKey]?.[i] ?? 0,
          p: chart.prev?.[chartKey]?.[i] ?? null,
        }))
      : [];
  /* the big figure over the chart: the matching headline figure when there is one, else the period's
     total (money, or counts over time) or the average per row */
  const headline = (() => {
    if (!chart || !chartKey || !chartMetric) return null;
    if (chartKpi)
      return {
        value: chartKpi.value,
        delta: chartKpi.prev !== undefined && chartKpi.prev !== null ? change(chartKpi.value, chartKpi.prev) : null,
        caption: prevName ? `vs ${lower(prevName)}` : rangeText(range),
      };
    const c = chart.cur[chartKey] ?? [];
    const p = chart.prev?.[chartKey] ?? null;
    const sum = (xs: number[]) => xs.reduce((s, v) => s + v, 0);
    const totals = chartMetric.fmt === "money" || (chartMetric.fmt === "count" && timeRows);
    const of = (xs: number[]) => (totals ? sum(xs) : sum(xs) / Math.max(1, xs.length));
    return {
      value: of(c),
      delta: p && prevName ? change(of(c), of(p)) : null,
      caption: totals ? (prevName && p ? `vs ${lower(prevName)}` : rangeText(range)) : `average per ${singular}`,
    };
  })();

  /* what moved: rows against the same row in the period before */
  const movers = numeric
    .map((r) => ({
      r,
      d: change(val(r), r.prev?.[main.key]),
      p: r.prev?.[main.key] ?? null,
    }))
    .filter((x): x is { r: Row; d: number; p: number } => x.d !== null && x.p !== null && Number.isFinite(x.d) && Math.abs(x.p) > 0)
    .sort((a, z) => Math.abs(z.d) - Math.abs(a.d))
    .slice(0, 5);

  /* the channel mix and the shifts, from the raw days (skipped on live SQL reports!) */
  const hourKey = `${keyOf(now)}T${now.getHours()}`;
  const filterId = filterKey(filter);
  const facts = useMemo(() => {
    if (isLive) return null;
    const cur = collect(range, filter, now);
    const prev = prevRange ? total(collect(prevRange, filter, now)) : null;
    return { cur, t: total(cur), prev };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, range.from, range.to, prevRange?.from, prevRange?.to, filterId, hourKey]);
  const channels = isLive
    ? (result.channels ?? []).map((c) => ({
        ...c,
        d: c.prevNet !== undefined && c.prevNet !== null ? change(c.net, c.prevNet) : null,
      })).filter((c) => c.net > 0 || c.orders > 0)
    : facts
      ? CHANNELS.map((c) => ({
          ...c,
          net: facts.t.chNet[c.id] ?? 0,
          orders: facts.t.chOrders[c.id] ?? 0,
          d: facts.prev ? change(facts.t.chNet[c.id] ?? 0, facts.prev.chNet[c.id]) : null,
        })).filter((c) => c.net > 0 || c.orders > 0)
      : [];
  const totalOrdersCount = isLive
    ? channels.reduce((a, c) => a + c.orders, 0)
    : (facts?.t.orders ?? 0);
  const chMax = Math.max(1, ...channels.map((c) => c.net));
  const chTotal = channels.reduce((a, c) => a + c.net, 0) || 1;

  const heatCols =
    days.length <= 7
      ? days.map((d) => ({
          id: d,
          label: WEEKDAY[dateOf(d).getDay()],
          match: (k: string) => k === d,
        }))
      : [1, 2, 3, 4, 5, 6, 0].map((w) => ({
          id: String(w),
          label: WEEKDAY[w],
          match: (k: string) => dateOf(k).getDay() === w,
        }));
  const heat = facts
    ? DAYPARTS.map((p) => heatCols.map((c) => facts.cur.filter((d) => c.match(d.key)).reduce((a, d) => a + d.hourNet.slice(p.from, p.to).reduce((x, y) => x + y, 0), 0)))
    : DAYPARTS.map(() => heatCols.map(() => 0));
  const heatMax = Math.max(1, ...heat.flat());
  const shade = (n: number) => {
    const lvl = Math.min(4, Math.ceil((n / heatMax) * 4));
    // dark mode: the same four steps as tints of the paprika accent, so quiet hours stay quiet
    if (dark) return { bg: ["", "rgba(242,107,42,0.12)", "rgba(242,107,42,0.24)", "rgba(242,107,42,0.42)", "#d9561c"][lvl], fg: lvl >= 3 ? "#fff" : "#fdba74" };
    return {
      bg: ["", "#fde7d6", "#fbc9a3", "#f59f62", "#ea580c"][lvl],
      fg: lvl >= 3 ? "#fff" : "#9a3412",
    };
  };
  const busiest = (() => {
    let bi = 0,
      bj = 0;
    heat.forEach((row, j) => row.forEach((v, i) => (v > heat[bj][bi] ? ((bi = i), (bj = j)) : 0)));
    return heat[bj]?.[bi] ? { part: DAYPARTS[bj].label.toLowerCase(), col: heatCols[bi].label } : null;
  })();

  /* a log lists single entries: name them by what happened, not by the time */
  const isLog = result.firstCol === "When";
  const nameOf = (r: Row) => (isLog ? String(r.cells.what ?? r.label).replace(/^Bill · /, "") : r.label);
  const subOf = (r: Row) => (isLog ? [`${r.label}${r.sub ? `, ${r.sub}` : ""}`, r.cells.kind, r.cells.by].filter(Boolean).join(" · ") : r.sub && !r.sub.startsWith("–") ? r.sub : "");
  const byCol = !chart ? (result.columns.find((c) => c.fmt === "text" && c.key === "reason") ?? result.columns.find((c) => c.fmt === "text" && c.key !== "what")) : undefined;
  const byList = byCol
    ? [
        ...numeric
          .reduce((m, r) => {
            const key = String(r.cells[byCol.key] || "Not given");
            const x = m.get(key) ?? { name: key, n: 0, amt: 0 };
            x.n++;
            x.amt += val(r);
            return m.set(key, x);
          }, new Map<string, { name: string; n: number; amt: number }>())
          .values(),
      ].sort((a, z) => z.amt - a.amt)
    : [];

  const first = top[0];
  const tiles = result.kpis.slice(0, 4);
  const photos = photosFor(tiles);
  const extra = result.kpis.slice(4);
  const highlights: {
    icon: typeof Trophy;
    label: string;
    sub?: string;
    value: string;
  }[] = [];
  if (first)
    highlights.push({
      icon: Trophy,
      label: `${timeRows ? (lowIsGood ? "Best" : "Busiest") : "Top"} ${singular}`,
      sub: [nameOf(first), subOf(first)].filter(Boolean).join(" · "),
      value: fmtValue(val(first), main.fmt),
    });
  if (top.length > 2) {
    const last = top.at(-1)!;
    highlights.push({
      icon: ArrowDownRight,
      label: `${timeRows ? "Quietest" : "Lowest"} ${singular}`,
      sub: [nameOf(last), subOf(last)].filter(Boolean).join(" · "),
      value: fmtValue(val(last), main.fmt),
    });
  }
  if (additive && numeric.length > 1)
    highlights.push({
      icon: Calculator,
      label: `Average per ${singular}`,
      sub: `${numeric.length} ${numeric.length === 1 ? singular : many}`,
      value: fmtValue(totalMain / numeric.length, main.fmt),
    });
  extra.forEach((k) =>
    highlights.push({
      icon: Sparkles,
      label: k.label,
      sub: k.sub,
      value: fmtBig(k.value, k.fmt),
    }),
  );
  if (additive && totalMain)
    highlights.push({
      icon: Sigma,
      label: /^total /i.test(main.label) ? main.label : `Total ${lower(main.label)}`,
      sub: rangeText(range),
      value: fmtValue(totalMain, main.fmt),
    });

  /* the four headline cards of the overview each open their own report */
  const cardReport: Record<string, string> = result.paymentMix
    ? {
        all: "sales-summary",
        profit: "pnl",
        orders: "sales-by-type",
        expense: "expenses",
      }
    : {};
  const viewDetails = (reportId: string) => {
    const open = details(reportId);
    return (
      open && (
        <div className="mt-auto pt-3 print:hidden">
          <button type="button" onClick={open} className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[11px] border border-[#ece8e4] text-[13px] font-semibold text-[#c2410c] transition-colors hover:bg-[#fff6ef] dark:border-white/10 dark:text-[#fdba74] dark:hover:bg-[#f26b2a]/10">
            View details <ArrowRight className="size-4" />
          </button>
        </div>
      )
    );
  };

  /* the Top dishes podium sits beside the chart on demo sales and menu reports only */
  const showDishes = !isLive && (def.category === "sales" || def.category === "menu");
  /* with no table under it, "At a glance" shares the last row with the Top dishes podium */
  const showTable = isLive || !NO_TABLE.has(def.id);
  const withDishes = !isLive && !showTable && !result.staffPanel && !result.paymentMix;
  const chartCard =
    chart && chartMetric ? (
      <div className={cn(CARD, "flex min-w-0 flex-col px-5 py-[18px] print:break-inside-avoid", !showDishes && "lg:col-span-2")}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h3 className="text-[15px] font-semibold tracking-[-0.01em]">{chart.title ?? `${chartMetric.label} by ${lower(result.firstCol)}`}</h3>
          <span className="flex-1" />
          {chart.metrics.length > 1 && !result.kpis.some((x) => x.metric) && (
            <div className="flex rounded-full bg-[#f5f3f1] p-[3px] dark:bg-white/[0.06] print:hidden" role="tablist" aria-label="Figure">
              {chart.metrics.map((m) => (
                <button key={m.key} type="button" role="tab" aria-selected={chartKey === m.key} onClick={() => onMetric(m.key)} className={cn("rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors", chartKey === m.key ? PILL_ON : PILL_OFF)}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {def.groups && onGroup && (
            <div className="flex rounded-full bg-[#f5f3f1] p-[3px] dark:bg-white/[0.06] print:hidden" role="tablist" aria-label="Period">
              {def.groups.map((g) => (
                <button key={g} type="button" role="tab" aria-selected={group === g} onClick={() => onGroup(g)} className={cn("rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors", group === g ? PILL_ON : PILL_OFF)}>
                  {GROUP_NAME[g]}
                </button>
              ))}
            </div>
          )}
        </div>
        {headline && (
          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <b className="text-[30px] font-semibold tracking-[-0.03em] tabular-nums">{fmtValue(headline.value, chartMetric.fmt)}</b>
            {headline.delta !== null && <Chip value={headline.delta} good={chartKpi?.good ?? good} />}
            <span className="text-[12.5px] text-muted-foreground">{headline.caption}</span>
            <span className="ml-auto flex items-center gap-3.5 self-center text-[12px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="w-3.5 border-t-2 border-[#ea580c]" /> {chart.prev && prevName ? "This period" : chartMetric.label}
              </span>
              {chart.prev && prevName && (
                <span className="flex items-center gap-1.5">
                  <span className="w-3.5 border-t-2 border-dashed border-[#a8a29e]" /> {prevName}
                </span>
              )}
            </span>
          </div>
        )}
        <StoryChart key={`${chartKey}-${bars.length}`} bars={bars} fmt={chartMetric.fmt} curName={chart.prev && prevName ? "This period" : chartMetric.label} prevName={chart.prev ? prevName : null} />
        <div className="flex-1" />
        {viewDetails(result.topProducts ? "sales-summary" : def.id)}
      </div>
    ) : null;

  return (
    <div className="print:text-[12px]">
      {/* ---------------- headline figures */}
      <div className={cn(STAT_GRID, "mt-4 print:break-inside-avoid")}>
        {tiles.map((t, i) => (
          <StatCard
            key={t.id}
            kpi={t}
            photo={photos[i]}
            compareName={prevName}
            selected={!!t.metric && t.metric === chartKey}
            onSelect={t.metric ? () => onMetric(t.metric!) : undefined}
            onDetails={cardReport[t.id] ? details(cardReport[t.id]) : undefined}
          />
        ))}
      </div>

      {showDishes && (
        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_571px]">
          {chartCard}
          <TopDishes now={now} filter={filter} />
        </div>
      )}

      {/* ---------------- bento */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {!showDishes && chartCard}

        {!isLive && result.topProducts && facts && (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
            <TopProducts cur={facts.t.items} prev={facts.prev?.items ?? null} />
            {viewDetails("item-sales")}
          </div>
        )}

        {result.paymentMix ? (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] lg:col-span-2 print:break-inside-avoid")}>
            <PaymentMix rows={result.rows} />
            {viewDetails("payment-methods")}
          </div>
        ) : (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid", showDishes && "xl:col-span-2")}>
            <Head
              title={timeRows ? `${lowIsGood ? "Best" : "Busiest"} ${many}` : additive ? `Top ${many}` : `${many.charAt(0).toUpperCase()}${many.slice(1)}`}
              sub={`by ${lower(main.label)}`}
              right={
                <span className="shrink-0 text-[12.5px] text-muted-foreground">
                  {second ? `${second.label} · ` : ""}
                  {main.label}
                </span>
              }
            />
            {top.length ? (
              top.slice(0, chart ? 6 : 5).map((r, i) => (
                <div key={r.id} className={cn("grid items-center gap-2.5 py-[9px] text-[13.5px]", second ? "grid-cols-[30px_minmax(0,1fr)_auto_92px]" : "grid-cols-[30px_minmax(0,1fr)_100px]", i && "border-t border-[#f4f1ee] dark:border-white/[0.05]")}>
                  {result.firstCol === "Name" ? <Avatar name={r.label} /> : <Rank n={i + 1} />}
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate font-semibold">
                      {r.dot && <i className="size-2 shrink-0 rounded-full" style={{ background: r.dot }} />}
                      <span className="truncate">{nameOf(r)}</span>
                    </p>
                    <p className="truncate text-[12px] text-muted-foreground">
                      {subOf(r) ? subOf(r) : mixed ? (pctCol && typeof r.cells[pctCol.key] === "number" ? `${Math.abs(num(r.cells[pctCol.key])).toFixed(1)}% ${lower(pctCol.label).replace(/^%\s*/, "")}` : "") : additive && totalMain ? `${((val(r) / totalMain) * 100).toFixed(1)}% of the total` : " "}
                    </p>
                  </div>
                  {second && <span className="text-right text-muted-foreground tabular-nums">{fmtValue(r.cells[second.key], second.fmt)}</span>}
                  <span className="text-right font-semibold tabular-nums">{fmtValue(val(r), main.fmt)}</span>
                </div>
              ))
            ) : (
              <p className="py-6 text-center text-[13px] text-muted-foreground">Nothing in these dates.</p>
            )}
            {viewDetails(def.id)}
          </div>
        )}

        {/* what moved */}
        {chart && (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
            {movers.length ? (
              <>
                <Head title="What moved most" right={<span className="text-[12.5px] text-muted-foreground">vs {prevName?.toLowerCase()}</span>} />
                {(() => {
                  const mx = Math.max(1, ...movers.map((m) => Math.abs(m.d)));
                  return movers.map((m) => {
                    const ok = good === "none" ? null : m.d >= 0 === (good !== "down");
                    return (
                      <div key={m.r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2.5 py-1.5 text-[13px]">
                        <div className="flex min-w-0 flex-col gap-[5px]">
                          <span className="flex min-w-0 items-baseline gap-1.5">
                            <span className="truncate">{m.r.label}</span>
                            <span className="shrink-0 text-[11.5px] text-muted-foreground tabular-nums">
                              {fmtValue(m.p, main.fmt)} → {fmtValue(val(m.r), main.fmt)}
                            </span>
                          </span>
                          <span className="h-[7px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                            <i
                              className="block h-full rounded-full"
                              style={{
                                width: `${(Math.abs(m.d) / mx) * 100}%`,
                                background: ok === null ? INK : ok ? "#16a34a" : "#dc2626",
                              }}
                            />
                          </span>
                        </div>
                        <Delta value={m.d} good={good} />
                      </div>
                    );
                  });
                })()}
              </>
            ) : (
              <>
                <Head title={`${timeRows ? "Quietest" : "Lowest"} ${many}`} sub={`by ${lower(main.label)}`} />
                {top.length > 1 ? (
                  (() => {
                    const low = [...top].reverse().slice(0, 5);
                    const mx = Math.max(1e-6, ...top.map((r) => Math.abs(val(r))));
                    return low.map((r) => (
                      <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-2.5 py-1.5 text-[13px]">
                        <div className="flex min-w-0 flex-col gap-[5px]">
                          <span className="truncate">{r.label}</span>
                          <span className="h-[7px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                            <i
                              className="block h-full rounded-full dark:!bg-[#a8a29e]"
                              style={{
                                width: `${(Math.abs(val(r)) / mx) * 100}%`,
                                background: INK,
                              }}
                            />
                          </span>
                        </div>
                        <span className="text-right font-semibold tabular-nums">{fmtValue(val(r), main.fmt)}</span>
                      </div>
                    ));
                  })()
                ) : (
                  <p className="py-6 text-center text-[13px] text-muted-foreground">Turn on a comparison to see what moved.</p>
                )}
              </>
            )}
            {viewDetails(def.id)}
          </div>
        )}

        {/* for a log: what it was for; otherwise the channel mix */}
        {byCol ? (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
            <Head
              title={`By ${lower(byCol.label)}`}
              right={
                <span className="text-[12.5px] text-muted-foreground">
                  {isLog ? "Entries" : many.charAt(0).toUpperCase() + many.slice(1)} · {main.label}
                </span>
              }
            />
            {(() => {
              const mx = Math.max(1, ...byList.map((x) => x.amt));
              return byList.slice(0, 6).map((x) => (
                <div key={x.name} className="grid grid-cols-[minmax(0,1fr)_34px_80px] items-center gap-2.5 py-1.5 text-[13px]">
                  <div className="flex min-w-0 flex-col gap-[5px]">
                    <span className="truncate">{x.name}</span>
                    <span className="h-[7px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                      <i
                        className="block h-full rounded-full dark:!bg-[#a8a29e]"
                        style={{
                          width: `${(x.amt / mx) * 100}%`,
                          background: INK,
                        }}
                      />
                    </span>
                  </div>
                  <span className="text-right text-muted-foreground tabular-nums">{x.n}</span>
                  <span className="text-right font-semibold tabular-nums">{fmtValue(x.amt, main.fmt)}</span>
                </div>
              ));
            })()}
            {viewDetails(def.id)}
          </div>
        ) : (!isLive || result.channels) ? (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
            <Head
              title="Where sales came from"
              right={
                <span className="text-[12.5px] text-muted-foreground">
                  {totalOrdersCount.toLocaleString("en-PK", {
                    maximumFractionDigits: 0,
                  })}{" "}
                  orders
                </span>
              }
            />
            {channels.length ? (
              channels.map((c) => (
                <div key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto_92px] items-center gap-2.5 py-1.5 text-[13px]">
                  <div className="flex min-w-0 flex-col gap-[5px]">
                    <span className="flex items-center gap-1.5 truncate">
                      {c.label}
                      <span className="text-[11.5px] text-muted-foreground tabular-nums">{((c.net / chTotal) * 100).toFixed(0)}%</span>
                    </span>
                    <span className="h-[7px] overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                      <i
                        className="block h-full rounded-full"
                        style={{
                          width: `${(c.net / chMax) * 100}%`,
                          background: c.color,
                        }}
                      />
                    </span>
                  </div>
                  {hasPrev ? <Delta value={c.d} /> : <span className="text-right text-muted-foreground tabular-nums">{Math.round(c.orders)}</span>}
                  <span className="text-right font-semibold tabular-nums">{fmtValue(c.net, "money")}</span>
                </div>
              ))
            ) : (
              <p className="py-6 text-center text-[13px] text-muted-foreground">No sales in these dates.</p>
            )}
            {viewDetails("sales-by-type")}
          </div>
        ) : null}

        {/* shifts heatmap (demo reports only) */}
        {!isLive && chart && (
          <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
            <Head title="When sales happen" right={<span className="text-[12.5px] text-muted-foreground">{busiest ? `Busiest: ${busiest.col} ${busiest.part}` : "Net sales per shift"}</span>} />
            <div
              className="grid gap-[5px] text-[11.5px] text-muted-foreground"
              style={{
                gridTemplateColumns: `70px repeat(${heatCols.length}, minmax(0,1fr))`,
              }}
            >
              <span />
              {heatCols.map((c) => (
                <span key={c.id} className="text-center">
                  {c.label}
                </span>
              ))}
              {DAYPARTS.map((p, j) => (
                <div key={p.id} className="contents">
                  <span className="flex flex-col justify-center leading-tight">
                    <b className="text-[12.5px] font-semibold text-foreground">{p.label.replace(" night", "")}</b>
                    {p.hint.replace(" – ", "–").replace("12 AM", "12")}
                  </span>
                  {heat[j].map((n, i) => {
                    const s = shade(n);
                    return (
                      <span
                        key={i}
                        title={`${p.label}, ${heatCols[i].label}: ${fmtValue(n, "money")}`}
                        className={cn("grid h-10 place-items-center rounded-[9px] text-[12px] font-semibold tabular-nums", !n && "bg-[#f7f4f1] text-[#c9c1ba] dark:bg-white/[0.04] dark:text-white/25")}
                        style={n ? { background: s.bg, color: s.fg } : undefined}
                      >
                        {n ? short(n) : "·"}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            {viewDetails("sales-by-hour")}
          </div>
        )}

        {/* highlights; the payments overview has enough cards without them */}
        {!result.paymentMix && (
          <div className={withDishes ? "grid gap-4 lg:col-span-2 xl:col-span-3 xl:grid-cols-[minmax(0,1fr)_571px]" : "contents"}>
            <div className={cn(CARD, "flex h-full flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
              <Head title="At a glance" />
              <div>
                {highlights.slice(0, 6).map((h, i) => (
                  <div key={h.label} className={cn("flex items-center gap-2.5 py-2 text-[13.5px]", i && "border-t border-[#f4f1ee] dark:border-white/[0.05]")}>
                    <span className="grid size-8 shrink-0 place-items-center rounded-[10px] border border-[#ece8e4] bg-[#faf8f5] text-[#c2410c] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#fdba74]">
                      <h.icon className="size-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate">{h.label}</span>
                      {h.sub && <span className="block truncate text-[12px] text-muted-foreground">{h.sub}</span>}
                    </span>
                    <span className="ml-auto pl-2 text-right font-semibold whitespace-nowrap tabular-nums">{h.value}</span>
                  </div>
                ))}
              </div>
              {viewDetails(def.id)}
            </div>
            {/* Current stock has no table: the Top dishes podium takes its place beside the highlights */}
            {withDishes && <TopDishes now={now} filter={filter} />}
          </div>
        )}

        {!isLive && result.staffPanel && facts && (
          <>
            <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] lg:col-span-2 print:break-inside-avoid")}>
              <StaffPanel cur={facts.t} />
              {viewDetails("staff-sales")}
            </div>
            <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
              <ExpenseCard cur={facts.t} prev={facts.prev} />
              {viewDetails("expenses")}
            </div>
            <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
              <InventoryCard cur={facts.t} prev={facts.prev} now={now} filter={filter} />
              {viewDetails("stock-levels")}
            </div>
            <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
              <CustomerCard cur={facts.t} prev={facts.prev} now={now} />
              {viewDetails("top-customers")}
            </div>
            <div className={cn(CARD, "flex flex-col min-w-0 px-5 py-[18px] print:break-inside-avoid")}>
              <TaxCard cur={facts.t} prev={facts.prev} />
              {viewDetails("tax-summary")}
            </div>
          </>
        )}

        {/* the full table (always shown on live SQL reports) */}
        {showTable && (
          <div ref={tableRef} className={cn(CARD, "min-w-0 scroll-mt-4 px-5 pt-[18px] pb-2 lg:col-span-2", (!chart || showDishes || isLive) && "xl:col-span-3")}>
            <Head
              title={`Every ${singular}`}
              sub={`${result.rows.length.toLocaleString("en-PK")} ${result.rows.length === 1 ? singular : many}${result.rows.some((r) => r.drill) ? " · click one to open it" : ""}`}
              right={
                backTo ? (
                  <button type="button" onClick={onBack} className={cn(SM_BTN, "border-[#fde2cf] bg-[#fff4ed] text-[#9a3412] hover:bg-[#ffedd5] dark:border-transparent dark:bg-[#f26b2a]/15 dark:text-[#fdba74] print:hidden")}>
                    <ArrowLeft className="size-4" /> Back to {backTo}
                  </button>
                ) : (
                  <button type="button" onClick={onCsv} className={cn(SM_BTN, LIGHT_BTN, "print:hidden")}>
                    <Download className="size-4" /> CSV
                  </button>
                )
              }
            />
            <div className="-mx-1">
              <ReportTable key={`${def.id}-${group}`} result={result} compare={hasPrev} onDrill={onDrill} />
            </div>
            <p className="flex items-center gap-1.5 px-1 pt-3 pb-2 text-[12.5px] text-muted-foreground">
              <Info className="size-3.5 shrink-0" />
              {result.note}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
