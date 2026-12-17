"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import type { Kpi } from "@/lib/report-defs";
import { cn } from "@/lib/utils";
import { change, fmtBig } from "./report-format";

/** The green/red change chip. `good` says which direction is good news; "none" keeps it neutral. */
export function Delta({ value, good = "up", className }: { value: number | null; good?: "up" | "down" | "none"; className?: string }) {
  if (value === null) return <span className={cn("text-[12px] text-muted-foreground", className)}>New</span>;
  const up = value >= 0;
  const flat = Math.abs(value) < 0.05;
  const tone = flat || good === "none" ? "neutral" : (up && good === "up") || (!up && good === "down") ? "good" : "bad";
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[11.5px] font-semibold whitespace-nowrap tabular-nums",
        tone === "good" && "bg-[#ecfdf3] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]",
        tone === "bad" && "bg-[#fef2f2] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]",
        tone === "neutral" && "bg-[#f5f5f4] text-[#57534e] dark:bg-white/[0.08] dark:text-white/70",
        className,
      )}
    >
      {!flat && <Icon className="size-3" strokeWidth={2.6} />}
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

/** The headline figures across the top of a report. The selected one drives the chart. */
export function ReportKpis({ kpis, selected, onSelect, compareLabel }: { kpis: Kpi[]; selected: string | null; onSelect: (metric: string) => void; compareLabel: string | null }) {
  return (
    <div className="@container">
    <div
      className="grid overflow-hidden rounded-[18px] border border-[#ece8e4] dark:border-white/[0.08]"
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${kpis.length > 4 ? 150 : 200}px, 1fr))` }}
    >
      {kpis.map((k) => {
        const d = compareLabel ? change(k.value, k.prev) : null;
        const on = !!k.metric && k.metric === selected;
        const Tag = k.metric ? "button" : "div";
        return (
          <Tag
            key={k.id}
            {...(k.metric ? { type: "button" as const, onClick: () => onSelect(k.metric!), "aria-pressed": on } : {})}
            className={cn(
              "relative -mr-px -mb-px min-w-0 border-r border-b border-[#f1eeeb] px-[18px] py-4 text-left @max-[900px]:px-3.5 transition-colors dark:border-white/[0.06]",
              k.metric && "cursor-pointer hover:bg-[#fffaf6] dark:hover:bg-white/[0.03]",
              on && "bg-gradient-to-b from-transparent to-[#fff6ef] shadow-[inset_0_-2.5px_0_#ea580c] dark:bg-none dark:bg-[#f26b2a]/[0.08]",
            )}
          >
            <span className="block text-[12.5px] text-muted-foreground">{k.label}</span>
            <span className={cn("mt-2 block truncate leading-none font-semibold tracking-[-0.035em] tabular-nums", kpis.length > 4 ? "text-[clamp(19px,2.3cqi,24px)]" : "text-[26px]")}>{fmtBig(k.value, k.fmt)}</span>
            <span className="mt-2.5 flex min-w-0 items-center gap-1.5 text-[12px] text-[#a8a29e] tabular-nums dark:text-white/40">
              {compareLabel && k.prev !== undefined && k.prev !== null ? (
                <>
                  <Delta value={d} good={k.good} />
                  <span className="truncate">
                    vs {fmtBig(k.prev, k.fmt)}
                    {k.sub ? ` · ${k.sub}` : ""}
                  </span>
                </>
              ) : (
                <span className="truncate">{k.sub ?? " "}</span>
              )}
            </span>
          </Tag>
        );
      })}
    </div>
    </div>
  );
}
