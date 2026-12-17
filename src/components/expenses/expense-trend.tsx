"use client";

import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { Expense } from "@/lib/expenses-data";
import { axisK, niceStep, useWidth } from "@/components/overview/ops-insights";
import { PANEL } from "@/components/overview/order-pipeline";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

type Range = "day" | "week" | "month";
const RANGES: { id: Range; label: string; note: string; prev: string; unit: string }[] = [
  { id: "day", label: "Daily", note: "today, by hour", prev: "Yesterday", unit: "hour" },
  { id: "week", label: "Weekly", note: "last 7 days", prev: "Previous 7 days", unit: "day" },
  { id: "month", label: "Monthly", note: "last 30 days", prev: "Previous 30 days", unit: "day" },
];

interface Point {
  /** tooltip heading */
  label: string;
  /** axis label, empty to skip */
  axis: string;
  /** spent in this hour or day (null for hours still to come) */
  spent: number | null;
  /** spent in the same hour or day of the period before */
  prev: number;
  prevLabel: string;
  /** the biggest expense of this hour or day, so a jump explains itself */
  top?: { what: string; amount: number };
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const H = 250;
const PAD = { l: 46, r: 14, t: 22, b: 26 };
const MUTED = "text-[#78716c] dark:text-white/55";
const LINE = "#ea580c";
const PREV = "#a8a29e";

const hourName = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
const hourAxis = (h: number) => `${h % 12 || 12}${h < 12 ? "a" : "p"}`;
const dayName = (t: number) => new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const compactRs = (n: number) => (n >= 1e6 ? `Rs ${+(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `Rs ${+(n / 1e3).toFixed(0)}k` : rs(n));
const total = (list: Expense[]) => list.reduce((a, e) => a + e.amount, 0);

/** Monotone cubic through the points (Fritsch–Carlson): soft, but never swings past a value, so a quiet hour stays on zero. */
function smooth(p: [number, number][]) {
  const n = p.length;
  if (!n) return "";
  const f = (v: number) => v.toFixed(1);
  if (n < 3) return p.map(([x, y], i) => `${i ? "L" : "M"}${f(x)},${f(y)}`).join(" ");
  const dx = p.slice(1).map((q, i) => q[0] - p[i][0]);
  const m = p.slice(1).map((q, i) => (q[1] - p[i][1]) / dx[i]);
  const t = p.map((_, i) => (i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i])));
  let d = `M${f(p[0][0])},${f(p[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${f(p[i][0] + h)},${f(p[i][1] + h * t[i])} ${f(p[i + 1][0] - h)},${f(p[i + 1][1] - h * t[i + 1])} ${f(p[i + 1][0])},${f(p[i + 1][1])}`;
  }
  return d;
}

function biggest(list: Expense[]) {
  let top: Expense | undefined;
  for (const e of list) if (!top || e.amount > top.amount) top = e;
  return top && { what: top.what, amount: top.amount };
}

/** What was spent, today by hour, over the last 7 days or the last 30 days, against the stretch just before. */
export function ExpenseTrend({ expenses, now }: { expenses: Expense[]; now: number }) {
  const [box, W] = useWidth<HTMLDivElement>();
  const [range, setRange] = useState<Range>("day");
  const [hover, setHover] = useState<number | null>(null);
  const R = RANGES.find((r) => r.id === range)!;

  const points = useMemo<Point[]>(() => {
    const today = new Date(now).setHours(0, 0, 0, 0);
    const within = (from: number, to: number) => expenses.filter((e) => e.at >= from && e.at < to);
    if (range === "day") {
      // buying starts early in the morning and the last bills come in the evening: 8 am to 11 pm
      const nowHour = new Date(now).getHours();
      return Array.from({ length: 16 }, (_, i) => {
        const h = 8 + i;
        const inHour = within(today + h * HOUR, today + (h + 1) * HOUR);
        return {
          label: hourName(h),
          axis: h % 2 === 0 ? hourAxis(h) : "",
          spent: h <= nowHour ? total(inHour) : null,
          prev: total(within(today - DAY + h * HOUR, today - DAY + (h + 1) * HOUR)),
          prevLabel: "Yesterday",
          top: biggest(inHour),
        };
      });
    }
    const days = range === "week" ? 7 : 30;
    return Array.from({ length: days }, (_, i) => {
      const from = new Date(today).setDate(new Date(today).getDate() - (days - 1 - i));
      const pFrom = new Date(from).setDate(new Date(from).getDate() - days);
      const inDay = within(from, from + DAY);
      const d = new Date(from);
      return {
        label: i === days - 1 ? `Today · ${dayName(from)}` : dayName(from),
        axis: range === "week" ? d.toLocaleDateString("en-GB", { weekday: "short" }) : i % 5 === 4 || i === 0 ? `${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "short" })}` : "",
        spent: total(inDay),
        prev: total(within(pFrom, pFrom + DAY)),
        prevLabel: dayName(pFrom),
        top: biggest(inDay),
      };
    });
  }, [range, expenses, now]);

  const lastIdx = points.reduce((k, p, i) => (p.spent != null ? i : k), 0);
  const done = points.slice(0, lastIdx + 1);
  const spent = done.reduce((a, p) => a + (p.spent ?? 0), 0);
  // like for like: the period before, up to the same hour or day
  const before = done.reduce((a, p) => a + p.prev, 0);
  const change = before ? ((spent - before) / before) * 100 : null;
  const average = done.length ? spent / done.length : 0;
  const peak = done.reduce<Point | null>((best, p) => ((p.spent ?? 0) > (best?.spent ?? -1) ? p : best), null);

  // a payroll or rent day can be several times a normal day: the axis follows the everyday figures,
  // and anything above it is drawn at the top with its amount written on
  const vals = points.flatMap((p) => [p.spent ?? 0, p.prev]).sort((a, b) => a - b);
  const typical = vals[Math.floor(vals.length * 0.9)] ?? 0;
  const ceiling = Math.max(typical, 1000) * 1.15;
  const step = niceStep(ceiling);
  const max = Math.ceil(ceiling / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);

  const n = points.length;
  const iw = Math.max(0, W - PAD.l - PAD.r);
  const ih = H - PAD.t - PAD.b;
  const X = (i: number) => PAD.l + (i * iw) / (n - 1);
  const Y = (v: number) => PAD.t + ih - (Math.min(v, max) / max) * ih;
  const base = PAD.t + ih;
  const nowPts = points.flatMap((p, i) => (p.spent == null ? [] : [[X(i), Y(p.spent)] as [number, number]]));
  const prevPts = points.map((p, i) => [X(i), Y(p.prev)] as [number, number]);
  const nowLine = smooth(nowPts);
  const at = hover ?? lastIdx;
  const p = points[at];
  const tipRight = X(at) < W - 230;
  // the tooltip sits at the bottom when the lines run high at this point, at the top otherwise
  const highest = Math.min(p.spent != null ? Y(p.spent) : base, Y(p.prev));
  const tipLow = highest < PAD.t + ih * 0.55;

  const pick = (clientX: number, el: Element) => {
    const x = clientX - el.getBoundingClientRect().left;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((x - PAD.l) / iw) * (n - 1)))));
  };
  const up = (change ?? 0) >= 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;

  return (
    <section className={cn(PANEL, "flex min-w-0 flex-col rounded-[22px] px-5 pt-[18px] pb-3 shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)]")} aria-label="Expense trend">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Expense trend</h2>
          <p className={cn("text-[12.5px]", MUTED)}>What was spent · {R.note}</p>
        </div>
        <div className="ml-auto flex rounded-full bg-[#f5f3f1] p-[3px] dark:bg-white/[0.06]" role="tablist" aria-label="Period">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={range === r.id}
              onClick={() => (setRange(r.id), setHover(null))}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors",
                range === r.id ? "bg-white text-[#1c1917] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/15 dark:text-white" : "text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-x-7 gap-y-2">
        <div>
          <span className={cn("block text-[12px] font-medium", MUTED)}>{range === "day" ? "Spent today" : range === "week" ? "Spent in 7 days" : "Spent in 30 days"}</span>
          <span className="flex flex-wrap items-center gap-x-2.5">
            <b className="text-[30px] leading-[36px] font-semibold tracking-[-0.03em] tabular-nums">{rs(spent)}</b>
            {change !== null && (
              <span className={cn("inline-flex items-center gap-0.5 rounded-full py-0.5 pr-[7px] pl-1 text-[12px] font-semibold tabular-nums", up ? "bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400" : "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-green-400")}>
                <Arrow className="size-[13px]" strokeWidth={2.4} />
                {Math.abs(change).toFixed(1)}%
              </span>
            )}
            <span className={cn("text-[12.5px]", MUTED)}>vs {R.prev.toLowerCase()}</span>
          </span>
        </div>
        <div>
          <span className={cn("block text-[12px] font-medium", MUTED)}>Average per {R.unit}</span>
          <b className="text-[20px] leading-[30px] font-semibold tracking-[-0.02em] tabular-nums">{rs(average)}</b>
        </div>
        {peak && (
          <div>
            <span className={cn("block text-[12px] font-medium", MUTED)}>Highest {R.unit}</span>
            <span className="flex items-baseline gap-2">
              <b className="text-[20px] leading-[30px] font-semibold tracking-[-0.02em] tabular-nums">{compactRs(peak.spent ?? 0)}</b>
              <span className={cn("text-[12.5px]", MUTED)}>{peak.label.replace("Today · ", "")}</span>
            </span>
          </div>
        )}
        <span className={cn("ml-auto flex items-center gap-4 pb-1 text-[12.5px]", MUTED)}>
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2" style={{ borderColor: LINE }} /> Expenses
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed" style={{ borderColor: PREV }} /> {R.prev}
          </span>
        </span>
      </div>

      <div ref={box} className="relative mt-3 h-[250px] touch-none select-none">
        {W > 0 && (
          <svg
            width={W}
            height={H}
            className="absolute inset-0"
            onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
            onPointerLeave={() => setHover(null)}
            role="img"
            aria-label={`Expense trend, ${R.note}: ${rs(spent)} spent${change !== null ? `, ${up ? "up" : "down"} ${Math.abs(change).toFixed(1)}% on ${R.prev.toLowerCase()}` : ""}`}
          >
            <defs>
              <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={LINE} stopOpacity="0.16" />
                <stop offset="1" stopColor={LINE} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.l} x2={W - PAD.r} y1={Y(t)} y2={Y(t)} className="stroke-[#efebe7] dark:stroke-white/[0.06]" strokeDasharray={t ? "3 4" : undefined} />
                <text x={PAD.l - 10} y={Y(t) + 4} textAnchor="end" className="fill-[#a8a29e] text-[11px] tabular-nums">
                  {axisK(t)}
                </text>
              </g>
            ))}
            {points.map((pt, i) =>
              pt.axis ? (
                <text key={i} x={X(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className={cn("text-[11px]", i === at ? "fill-[#1c1917] font-semibold dark:fill-white" : "fill-[#a8a29e]")}>
                  {pt.axis}
                </text>
              ) : null,
            )}
            <line x1={X(at)} x2={X(at)} y1={PAD.t} y2={base} className="stroke-[#d6d3d1] dark:stroke-white/20" />
            <path d={smooth(prevPts)} fill="none" stroke={PREV} strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" />
            {nowPts.length > 1 && <path d={`${nowLine} L${nowPts[nowPts.length - 1][0]},${base} L${nowPts[0][0]},${base} Z`} fill="url(#trend-fill)" />}
            <path d={nowLine} fill="none" stroke={LINE} strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" />
            {/* hours or days above the axis: a cap at the top with the real amount */}
            {points.map((pt, i) =>
              (pt.spent ?? 0) > max ? (
                <g key={`cap-${i}`}>
                  <circle cx={X(i)} cy={PAD.t} r="3.5" fill={LINE} />
                  <text x={X(i)} y={PAD.t - 8} textAnchor="middle" className="fill-[#57534e] text-[10.5px] font-semibold tabular-nums dark:fill-white/70">
                    {compactRs(pt.spent!)}
                  </text>
                </g>
              ) : null,
            )}
            <circle cx={X(at)} cy={Y(p.prev)} r="4" fill={PREV} className="stroke-white dark:stroke-card" strokeWidth="2" />
            {p.spent != null && <circle cx={X(at)} cy={Y(p.spent)} r="4.5" fill={LINE} className="stroke-white dark:stroke-card" strokeWidth="2.5" />}
          </svg>
        )}
        {W > 0 && (
          <div
            className="pointer-events-none absolute min-w-[200px] rounded-[12px] bg-[#1c1917] px-3 py-2 text-[12px] leading-[1.55] whitespace-nowrap text-white shadow-[0_8px_20px_-10px_rgba(0,0,0,0.4)] dark:bg-popover dark:text-popover-foreground dark:shadow-[0_12px_28px_-10px_rgba(0,0,0,0.7)] dark:ring-1 dark:ring-white/10"
            style={{ ...(tipRight ? { left: X(at) + 12 } : { right: W - X(at) + 12 }), ...(tipLow ? { bottom: PAD.b + 6 } : { top: 4 }) }}
          >
            <b className="font-semibold">{p.label}</b>
            <span className="flex items-center justify-between gap-4">
              <span>
                <span className="mr-1.5 inline-block size-2 rounded-[2px]" style={{ background: LINE }} />
                Expenses
              </span>
              <span className="font-semibold tabular-nums">{p.spent == null ? "—" : rs(p.spent)}</span>
            </span>
            <span className="flex items-center justify-between gap-4">
              <span>
                <span className="mr-1.5 inline-block size-2 rounded-[2px]" style={{ background: PREV }} />
                {p.prevLabel}
              </span>
              <span className="tabular-nums">{rs(p.prev)}</span>
            </span>
            {p.top && <span className="mt-1 block max-w-[240px] truncate border-t border-white/15 pt-1 text-[11px] text-white/60 dark:border-white/10 dark:text-muted-foreground">Biggest: {p.top.what} · {rs(p.top.amount)}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
