"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowDownRight, ArrowUpRight, Bike, House, Store, TrendingUp, UtensilsCrossed } from "lucide-react";
import { useMenu } from "@/components/menu/menu-store";
import { DishImage } from "@/components/terminal/dish-image";
import { useOverviewReport, type OverviewSeries } from "@/hooks/use-reports-query";
import { initials, type SalesRange, type TopRange } from "@/lib/overview-data";
import { fmt, mmss, rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ROUTE, START_AT, along, toPath } from "./overview-cards";
import { PANEL, useOrderFlow } from "./order-pipeline";
import { TrackingStreets } from "./street-map";
import { SegmentedControl } from "./segmented-control";

const MUTED = "text-[#78716c] dark:text-white/55";

/* ---------------------------------------------------------------- on the road */

export function OnTheRoad() {
  const { counts, road } = useOrderFlow();
  const lead = road[0];
  if (!lead) return null;
  const left = lead.leftSec;
  const { point, done } = along(START_AT + (1 - START_AT) * (1 - left / lead.etaSec));
  const [sx, sy] = ROUTE[0];
  const [ex, ey] = ROUTE[ROUTE.length - 1];
  const riders = new Set(road.map((r) => r.rider)).size;

  return (
    <section className={cn(PANEL, "flex flex-col gap-3 px-[18px] py-4")} aria-label="Deliveries on the road">
      <div className="flex items-center gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">On the road</h2>
        <span className={cn("text-[12.5px]", MUTED)}>
          {counts.out} orders · {riders} riders
        </span>
      </div>

      <div className="relative min-h-[132px] flex-1 overflow-hidden rounded-[14px] border border-[#ebe7e3] dark:border-white/[0.07]">
        <svg viewBox="0 0 640 260" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full" role="img" aria-label={`${lead.rider} is about ${Math.ceil(left / 60)} minutes from ${lead.customer}`}>
          <TrackingStreets />
          <path d={toPath(ROUTE)} fill="none" stroke="#ea580c" strokeOpacity="0.45" strokeWidth="4" strokeDasharray="1 9" strokeLinecap="round" strokeLinejoin="round" />
          <path d={toPath(done)} fill="none" stroke="#ea580c" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <g transform={`translate(${sx} ${sy})`}>
            <circle r="17" className="fill-white dark:fill-[#2c2622]" />
            <circle r="13" fill="#1c1917" />
            <Store x="-7" y="-7" width="14" height="14" color="white" strokeWidth={2.2} />
          </g>
          <g transform={`translate(${ex} ${ey})`}>
            <circle r="17" fill="#ea580c" />
            <circle r="13" className="fill-white dark:fill-[#2c2622]" />
            <House x="-7" y="-7" width="14" height="14" color="#ea580c" strokeWidth={2.2} />
          </g>
          <g style={{ transform: `translate(${point[0].toFixed(1)}px, ${point[1].toFixed(1)}px)`, transition: "transform 1s linear" }}>
            <circle r="19" className="fill-white dark:fill-[#2c2622]" />
            <circle r="15" fill="#ea580c" />
            <Bike x="-8" y="-8" width="16" height="16" color="white" strokeWidth={2.2} />
          </g>
        </svg>
      </div>

      <div className="flex items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ea580c] text-[11.5px] font-semibold text-white">{initials(lead.rider)}</span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-semibold">
            {lead.rider} · {lead.id}
          </span>
          <span className={cn("block truncate text-[11.5px]", MUTED)}>
            {lead.platform} · {lead.area}
          </span>
        </span>
        <span className="ml-auto text-right leading-tight">
          <b className="block text-[17px] font-semibold tracking-[-0.02em] tabular-nums">{mmss(left)}</b>
          <span className={cn("text-[11.5px]", MUTED)}>min left</span>
        </span>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- sales today */

/** Catmull-Rom through the points, as cubic Béziers (a soft line that still passes every value). */
function smooth(p: [number, number][]) {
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

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const H = 230;
const PAD = { l: 42, r: 12, t: 12, b: 26 };

const PERIODS: { id: SalesRange; label: string }[] = [
  { id: "day", label: "Daily" },
  { id: "week", label: "Weekly" },
  { id: "month", label: "Monthly" },
];

/** A round step for the y-axis so there are about four gridlines. */
export function niceStep(max: number) {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}

export const axisK = (t: number) =>
  t === 0 ? "0" : t >= 1_000_000 ? `${+(t / 1_000_000).toFixed(1)}M` : t >= 1000 ? `${+(t / 1000).toFixed(1)}k` : String(t);

/** Sales over time from live `/api/reports/overview`, switchable between today, week, and month. */
export function SalesToday() {
  const [box, W] = useWidth<HTMLDivElement>();
  const [range, setRange] = useState<SalesRange>("day");
  const [hover, setHover] = useState<number | null>(null);
  const draggingRef = useRef(false);
  const overview = useOverviewReport();

  const emptySeries: OverviewSeries = {
    title: range === "day" ? "Sales today" : range === "week" ? "Sales this week" : "Sales this month",
    nowLabel: range === "day" ? "Today" : range === "week" ? "Last 7 days" : "Last 30 days",
    beforeLabel: range === "day" ? "Last week" : range === "week" ? "Previous 7 days" : "Previous 30 days",
    total: 0,
    beforeTotal: 0,
    changePct: 0,
    points: [],
  };
  const S = overview.data?.series[range] ?? emptySeries;
  const n = S.points.length;
  const lastIdx = n ? S.points.reduce<number>((acc, p, i) => (p.now != null ? i : acc), 0) : 0;
  const at = n ? Math.min(hover ?? lastIdx, n - 1) : 0;
  const total = S.total;
  const change = S.changePct;

  const dataMax = Math.max(
    1000,
    ...S.points.map((p) => p.before),
    ...S.points.map((p) => p.now ?? 0),
  );
  const step = niceStep(dataMax);
  const max = Math.ceil(dataMax / step) * step;
  const ticks = [...new Set(Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step))];
  const iw = Math.max(0, W - PAD.l - PAD.r);
  const ih = H - PAD.t - PAD.b;
  const X = (i: number) => PAD.l + (n > 1 ? (i * iw) / (n - 1) : iw / 2);
  const Y = (v: number) => PAD.t + ih - (v / max) * ih;
  const prev = S.points.map((p, i) => [X(i), Y(p.before)] as [number, number]);
  const nowPts = S.points.flatMap((p, i) => (p.now == null ? [] : [[X(i), Y(p.now)] as [number, number]]));
  const nowLine = smooth(nowPts);
  const base = PAD.t + ih;

  const pick = (clientX: number, el: Element) => {
    if (n <= 1) return;
    const x = clientX - el.getBoundingClientRect().left;
    const next = Math.max(0, Math.min(n - 1, Math.round(((x - PAD.l) / iw) * (n - 1))));
    setHover((curr) => (curr === next ? curr : next));
  };
  const point = S.points[at];
  const tv = point?.now ?? null;
  const tipRight = X(at) < W - 190;
  const tipX = W > 0 ? Math.max(8, Math.min(W - 180, tipRight ? X(at) + 12 : X(at) - 168)) : 0;
  const pointDelta = tv != null && point && point.before > 0 ? ((tv - point.before) / point.before) * 100 : null;
  const vs =
    range === "day"
      ? `vs ${S.beforeLabel.toLowerCase()}`
      : range === "week"
        ? "vs previous 7 days"
        : "vs previous 30 days";

  return (
    <section className={cn(PANEL, "flex min-w-0 flex-col px-[18px] pt-4 pb-3")} aria-label={S.title}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em]">{S.title}</h2>
          <span className={cn("text-[12px]", MUTED)}>Net sales · ex. tax</span>
        </div>
        <SegmentedControl
          options={PERIODS}
          value={range}
          onChange={(next) => {
            setRange(next);
            setHover(null);
          }}
          label="Period"
          className="ml-auto"
        />
      </div>

      <div className="mt-2.5 flex min-h-[42px] flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <b className="text-[30px] leading-[1.1] font-semibold tracking-[-0.03em] tabular-nums">{rs(total)}</b>
        <Delta value={change} />
        <span className={cn("text-[12.5px]", MUTED)}>{vs}</span>
        <span className={cn("ml-auto flex items-center gap-3.5 self-center text-[12px]", MUTED)}>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 border-t-2 border-[#ea580c]" /> {S.nowLabel}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3.5 border-t-2 border-dashed border-[#a8a29e]" /> {S.beforeLabel}
          </span>
        </span>
      </div>

      <div ref={box} className="relative mt-2.5 h-[230px] touch-none select-none">
        {W > 0 && n > 0 && (
          <svg
            width={W}
            height={H}
            tabIndex={0}
            className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[#f26b2a]/40"
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              pick(e.clientX, e.currentTarget);
            }}
            onPointerMove={(e) => {
              if (e.pointerType === "mouse" || draggingRef.current) pick(e.clientX, e.currentTarget);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
            onPointerLeave={() => {
              if (!draggingRef.current) setHover(null);
            }}
            onKeyDown={(e) => {
              if (n <= 1) return;
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                setHover((curr) => Math.max(0, (curr ?? lastIdx) - 1));
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                setHover((curr) => Math.min(n - 1, (curr ?? lastIdx) + 1));
              } else if (e.key === "Escape") {
                setHover(null);
              }
            }}
            role="img"
            aria-label={`${S.title}: ${rs(total)}, ${change >= 0 ? "up" : "down"} ${Math.abs(change).toFixed(1)}% ${vs}`}
          >
            <defs>
              <linearGradient id="sales-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#ea580c" stopOpacity="0.16" />
                <stop offset="1" stopColor="#ea580c" stopOpacity="0" />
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
            {S.points.map((p, i) =>
              p.axis ? (
                <text key={i} x={X(i)} y={H - 6} textAnchor="middle" className={cn("text-[11px]", i === at ? "fill-[#1c1917] font-semibold dark:fill-white" : "fill-[#a8a29e]")}>
                  {p.axis}
                </text>
              ) : null,
            )}
            <line x1={X(at)} x2={X(at)} y1={PAD.t} y2={base} className="stroke-[#d6d3d1] dark:stroke-white/20" />
            <path d={smooth(prev)} fill="none" stroke="#a8a29e" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" />
            {nowPts.length > 1 && <path d={`${nowLine} L${nowPts[nowPts.length - 1][0]},${base} L${nowPts[0][0]},${base} Z`} fill="url(#sales-fill)" />}
            {nowPts.length > 0 && <path d={nowLine} fill="none" stroke="#ea580c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
            {point && <circle cx={X(at)} cy={Y(point.before)} r="4" fill="#a8a29e" className="stroke-white dark:stroke-card" strokeWidth="2" />}
            {tv != null && (
              <>
                <circle cx={X(at)} cy={Y(tv)} r="9" fill="#ea580c" fillOpacity="0.16" />
                <circle cx={X(at)} cy={Y(tv)} r="4.5" fill="#ea580c" className="stroke-white dark:stroke-card" strokeWidth="2.5" />
              </>
            )}
          </svg>
        )}
        {W > 0 && point && (
          <div
            className="pointer-events-none absolute top-1 left-0 min-w-[156px] rounded-[10px] bg-[#1c1917] px-2.5 py-[7px] text-[11.5px] leading-[1.5] whitespace-nowrap text-white shadow-[0_8px_20px_-10px_rgba(0,0,0,0.4)] transition-[transform,opacity] duration-100 ease-[var(--ease-out)] dark:bg-popover dark:text-popover-foreground dark:shadow-[0_12px_28px_-10px_rgba(0,0,0,0.7)] dark:ring-1 dark:ring-white/10"
            style={{ transform: `translate3d(${tipX}px, 0, 0)` }}
          >
            <div className="flex items-center justify-between gap-2">
              <b className="font-semibold">{point.label}</b>
              {pointDelta !== null && (
                <span className={cn("text-[10.5px] font-semibold tabular-nums", pointDelta >= 0 ? "text-[#4ade80]" : "text-[#f87171]")}>
                  {pointDelta >= 0 ? "+" : "−"}
                  {Math.abs(pointDelta).toFixed(0)}%
                </span>
              )}
            </div>
            <span className="block tabular-nums">
              <span className="mr-1.5 inline-block size-2 rounded-[2px] bg-[#ea580c]" />
              {S.nowLabel} {tv != null ? rs(tv) : "—"}
            </span>
            <span className="block tabular-nums">
              <span className="mr-1.5 inline-block size-2 rounded-[2px] bg-[#a8a29e]" />
              {S.beforeLabel} {rs(point.before)}
            </span>
          </div>
        )}
        {n === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center">
            {overview.isLoading ? (
              <div className="h-[140px] w-full animate-pulse rounded-2xl bg-[#f5f3f1] dark:bg-white/[0.04]" />
            ) : (
              <>
                <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">
                  <TrendingUp className="size-5" />
                </span>
                <p className="mt-3 text-[13.5px] font-medium">No sales recorded yet</p>
                <p className="mt-1 text-[12.5px] text-muted-foreground">Completed bills will plot here automatically.</p>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Delta({ value }: { value: number }) {
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full py-0.5 pr-[7px] pl-1 text-[12px] font-semibold tabular-nums",
        up ? "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-green-400" : "bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400",
      )}
    >
      <Icon className="size-[13px]" strokeWidth={2.4} />
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

/* ---------------------------------------------------------------- top dishes */

const RANGES: { id: TopRange; label: string; note: string; vs: string }[] = [
  { id: "today", label: "Today", note: "today", vs: "vs last week" },
  { id: "week", label: "Week", note: "this week", vs: "vs last week" },
  { id: "month", label: "Month", note: "this month", vs: "vs last month" },
];

function Change({ value, className }: { value: number; className?: string }) {
  const up = value >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full py-[3px] pr-2 pl-1.5 text-[11.5px] leading-none font-semibold tabular-nums",
        up ? "bg-[#ecfdf3] text-[#15803d] dark:bg-green-500/15 dark:text-green-400" : "bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400",
        className,
      )}
    >
      <Icon className="size-3" strokeWidth={2.6} />
      {Math.abs(value)}%
    </span>
  );
}

/** Top dishes from live `/api/reports/overview`: podium for top 3, rows for #4 and #5. */
export function TopDishes() {
  const { items } = useMenu();
  const overview = useOverviewReport();
  const [range, setRange] = useState<TopRange>("today");
  const r = RANGES.find((x) => x.id === range)!;
  const rows = (overview.data?.topDishes[range] ?? []).map((d) => {
    const item = items.find((m) => m.id === d.id);
    return {
      id: d.id,
      name: item?.name ?? d.name,
      emoji: item?.emoji ?? d.emoji,
      sold: d.sold,
      revenue: d.revenue,
      change: d.changePct,
    };
  });
  const podium = [rows[1], rows[0], rows[2]].filter(Boolean);
  const rest = rows.slice(3);

  return (
    <section className={cn(PANEL, "flex min-h-[368px] flex-col px-[18px] pt-4 pb-[18px]")} aria-label={`Top dishes ${r.note}`}>
      <div className="flex items-center gap-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em]">Top dishes</h2>
          <p className={cn("text-[12.5px] first-letter:uppercase", MUTED)}>{r.note}</p>
        </div>
        <SegmentedControl options={RANGES} value={range} onChange={setRange} label="Period" className="ml-auto" />
      </div>

      {rows.length === 0 ? (
        overview.isLoading ? (
          <div className="mt-[18px] grid flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1fr)] items-end gap-2.5 pb-2">
            <div className="h-[188px] animate-pulse rounded-2xl bg-[#f5f3f1] dark:bg-white/[0.04]" />
            <div className="h-[224px] animate-pulse rounded-2xl bg-[#f5f3f1] dark:bg-white/[0.04]" />
            <div className="h-[188px] animate-pulse rounded-2xl bg-[#f5f3f1] dark:bg-white/[0.04]" />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
            <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">
              <UtensilsCrossed className="size-5" />
            </span>
            <p className="mt-3 text-[13.5px] font-medium">No dishes sold in this period</p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">Best-selling dishes will appear here as orders close.</p>
          </div>
        )
      ) : (
        <>
          <div className="mt-[18px] grid grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1fr)] items-end gap-2.5">
            {podium.map((d) => {
              const rank = rows.indexOf(d) + 1;
              const first = rank === 1;
              const plateWord = d.sold === 1 ? "plate" : "plates";
              return (
                <motion.div
                  key={`${range}-${d.id}`}
                  initial={{ opacity: 0, y: first ? 8 : 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: first ? 0.2 : 0.18, delay: first ? 0 : rank === 2 ? 0.03 : 0.05, ease: [0.23, 1, 0.32, 1] }}
                  className={cn(
                    "relative flex min-w-0 flex-col items-center rounded-2xl border px-2.5 text-center",
                    first
                      ? "border-[#fbd5bd] bg-[linear-gradient(180deg,#fff4ec_0%,#ffffff_72%)] pt-[26px] pb-4 dark:border-[#ea580c]/30 dark:bg-[linear-gradient(180deg,rgba(234,88,12,0.14)_0%,transparent_72%)]"
                      : "border-[#f0ece8] bg-[#faf8f6] pt-5 pb-3.5 dark:border-white/[0.07] dark:bg-white/[0.03]",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-2.5 left-2.5 rounded-full border px-[7px] py-px text-[11px] font-bold tabular-nums",
                      first ? "border-[#ea580c] bg-[#ea580c] text-white" : "border-[#ebe7e3] bg-white text-[#78716c] dark:border-white/10 dark:bg-white/10 dark:text-white/70",
                    )}
                  >
                    {first ? "1st" : rank}
                  </span>
                  <DishImage
                    id={d.id}
                    emoji={d.emoji}
                    alt={d.name}
                    className={cn("shrink-0 rounded-full border-[3px] border-white shadow-[0_6px_14px_-6px_rgba(28,25,23,0.35)] dark:border-white/10", first ? "size-[84px]" : "size-16")}
                    emojiClass={first ? "text-3xl" : "text-2xl"}
                  />
                  <span title={d.name} className="mt-2.5 block max-w-full truncate text-[13px] font-semibold">{d.name}</span>
                  <b className={cn("mt-1.5 block leading-none font-semibold tracking-[-0.03em] tabular-nums", first ? "text-[28px]" : "text-[22px]")}>{fmt(d.sold)}</b>
                  <span className="mt-1 block max-w-full truncate text-[11px] text-[#a8a29e] dark:text-white/45">{first ? `${plateWord} · ${rs(d.revenue)}` : plateWord}</span>
                  <Change value={d.change} className="mt-2" />
                </motion.div>
              );
            })}
          </div>

          <ol className="mt-auto pt-1" start={4}>
            {rest.map((d, i) => (
              <motion.li
                key={`${range}-${d.id}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                className="grid grid-cols-[18px_34px_minmax(0,1fr)_auto_auto] items-center gap-2.5 pt-3"
              >
                <span className="text-[12px] font-semibold text-[#a8a29e] tabular-nums">{i + 4}</span>
                <DishImage id={d.id} emoji={d.emoji} alt={d.name} className="size-[34px] rounded-[10px]" emojiClass="text-lg" />
                <span title={d.name} className="truncate text-[13px] font-semibold">{d.name}</span>
                <Change value={d.change} />
                <span className="min-w-[64px] text-right text-[13px] font-semibold tabular-nums">
                  {fmt(d.sold)} <span className="text-[11.5px] font-normal text-[#a8a29e]">sold</span>
                </span>
              </motion.li>
            ))}
          </ol>
        </>
      )}
      <span className="sr-only">Change shown {r.vs}.</span>
    </section>
  );
}
