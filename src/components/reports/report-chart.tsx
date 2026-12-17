"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ChartSpec, Fmt } from "@/lib/report-defs";
import { change, fmtAxis, fmtValue } from "./report-format";

export type ChartView = "bars" | "line" | "table";

/** The top of the y-axis: a round number a little above the tallest value, so bars fill the chart. */
function niceMax(max: number) {
  if (max <= 0) return 1;
  const raw = max * 1.06;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10].find((m) => m * p >= raw)!;
  return step * p;
}

interface Datum {
  label: string;
  sub: string;
  cur: number;
  prev: number | null;
}

function Tip({ active, payload, fmt, curLabel, prevLabel, bestIdx, data }: { active?: boolean; payload?: { payload: Datum }[]; fmt: Fmt; curLabel: string; prevLabel: string | null; bestIdx?: number; data: Datum[] }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const ch = prevLabel ? change(d.cur, d.prev) : null;
  const isBest = bestIdx !== undefined && data[bestIdx] === d;
  return (
    <div className="min-w-[200px] rounded-xl bg-[#1c1917] px-3 py-2.5 text-[12px] text-[#e7e5e4] shadow-[0_14px_28px_-12px_rgba(0,0,0,0.55)] dark:bg-popover dark:text-popover-foreground dark:ring-1 dark:ring-white/10">
      <p className="mb-1.5 text-[13px] font-semibold text-white">
        {d.label}
        {d.sub && !d.sub.startsWith("–") ? ` · ${d.sub}` : d.sub ? ` ${d.sub}` : ""}
        {isBest && <span className="font-medium text-[#fdba74]"> · best</span>}
      </p>
      <p className="flex items-center gap-2">
        <i className="size-2 rounded-[2px] bg-[#ea580c]" />
        {curLabel}
        <span className="ml-auto pl-4 font-semibold text-white tabular-nums">{fmtValue(d.cur, fmt)}</span>
      </p>
      {prevLabel && (
        <p className="mt-1 flex items-center gap-2">
          <i className="size-2 rounded-[2px] bg-[#d6cfc8] dark:bg-white/40" />
          {prevLabel}
          <span className="ml-auto pl-4 font-semibold text-white tabular-nums">{fmtValue(d.prev ?? 0, fmt)}</span>
        </p>
      )}
      {ch !== null && (
        <p className={ch >= 0 ? "mt-1.5 text-[#86efac]" : "mt-1.5 text-[#fca5a5]"}>
          {ch >= 0 ? "↑" : "↓"} {Math.abs(ch).toFixed(1)}% vs before
        </p>
      )}
    </div>
  );
}

/** The report's chart: this period in orange, the comparison period in warm grey behind it. */
export function ReportChart({ spec, metric, view, curLabel, prevLabel }: { spec: ChartSpec; metric: string; view: Exclude<ChartView, "table">; curLabel: string; prevLabel: string | null }) {
  const m = spec.metrics.find((x) => x.key === metric) ?? spec.metrics[0];
  if (!m) return null;
  const cur = spec.cur[m.key] ?? [];
  const prev = prevLabel ? (spec.prev?.[m.key] ?? null) : null;
  const data: Datum[] = spec.labels.map((label, i) => ({ label, sub: spec.subs?.[i] ?? "", cur: cur[i] ?? 0, prev: prev ? (prev[i] ?? 0) : null }));
  const many = data.length > 16;
  const best = spec.best !== undefined && spec.best >= 0 ? data[spec.best] : undefined;
  const axis = { tickLine: false, axisLine: false } as const;
  const top = niceMax(Math.max(...data.map((d) => Math.max(d.cur, d.prev ?? 0))));
  const tip = <Tooltip cursor={view === "bars" ? { fill: "rgba(234,88,12,0.06)", radius: 12 } : { stroke: "#ea580c", strokeDasharray: "3 4" }} content={<Tip fmt={m.fmt} curLabel={curLabel} prevLabel={prevLabel} bestIdx={spec.best} data={data} />} />;
  const xTick = ({ x, y, payload, index }: { x?: number | string; y?: number | string; payload?: { value?: unknown }; index?: number }) => (
    <g transform={`translate(${x},${y})`}>
      <text dy={14} textAnchor="middle" fontSize={12} fill={best && data[index ?? -1] === best ? "currentColor" : "#78716c"} fontWeight={best && data[index ?? -1] === best ? 600 : 400} className="text-foreground">
        {String(payload?.value ?? "")}
        {!many && data[index ?? -1]?.sub && !data[index ?? -1].sub.startsWith("–") ? ` ${data[index ?? -1].sub}` : ""}
      </text>
    </g>
  );

  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        {view === "bars" ? (
          <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 4 }} barGap={6} barCategoryGap={many ? "18%" : "26%"}>
            <defs>
              <linearGradient id="rep-bar" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#fb923c" />
                <stop offset="1" stopColor="#ea580c" />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#ece6e1" className="dark:opacity-20" />
            {best && !many && <ReferenceArea x1={best.label} x2={best.label} fill="#fff4ec" fillOpacity={1} className="dark:opacity-10" ifOverflow="extendDomain" />}
            <XAxis dataKey="label" {...axis} tick={xTick} interval={many ? "preserveStartEnd" : 0} minTickGap={many ? 18 : 4} height={30} />
            <YAxis {...axis} width={54} tickFormatter={(v: number) => fmtAxis(v, m.fmt)} tick={{ fontSize: 11.5, fill: "#a8a29e" }} domain={[0, top]} ticks={[0, top / 4, top / 2, (top * 3) / 4, top]} allowDataOverflow />
            {tip}
            {prev && <Bar dataKey="prev" fill="#e7e1dc" radius={[7, 7, 0, 0]} maxBarSize={38} isAnimationActive={false} className="dark:opacity-30" />}
            <Bar dataKey="cur" fill="url(#rep-bar)" radius={[7, 7, 0, 0]} maxBarSize={38} animationDuration={450} />
          </BarChart>
        ) : (
          <AreaChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
            <defs>
              <linearGradient id="rep-area" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="#ea580c" stopOpacity={0.22} />
                <stop offset="1" stopColor="#ea580c" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#ece6e1" className="dark:opacity-20" />
            <XAxis dataKey="label" {...axis} tick={xTick} interval={many ? "preserveStartEnd" : 0} minTickGap={many ? 18 : 4} height={30} />
            <YAxis {...axis} width={54} tickFormatter={(v: number) => fmtAxis(v, m.fmt)} tick={{ fontSize: 11.5, fill: "#a8a29e" }} domain={[0, top]} ticks={[0, top / 4, top / 2, (top * 3) / 4, top]} allowDataOverflow />
            {tip}
            {prev && <Line type="monotone" dataKey="prev" stroke="#a8a29e" strokeWidth={2} strokeDasharray="5 5" dot={false} isAnimationActive={false} />}
            <Area type="monotone" dataKey="cur" stroke="#ea580c" strokeWidth={2.6} fill="url(#rep-area)" dot={!many ? { r: 3.5, fill: "#fff", stroke: "#ea580c", strokeWidth: 2 } : false} activeDot={{ r: 5.5, fill: "#fff", stroke: "#ea580c", strokeWidth: 2.6 }} animationDuration={450} />
          </AreaChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
