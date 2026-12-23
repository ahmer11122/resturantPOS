"use client";

import { useState, type CSSProperties } from "react";
import { Wallet } from "lucide-react";
import { catOf, type CatId } from "@/lib/expenses-data";
import { PANEL } from "@/components/overview/order-pipeline";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

const MUTED = "text-[#78716c] dark:text-white/55";
const FAINT = "text-[#a8a29e] dark:text-white/40";

/** One colour per rank (light, dark), so a ring and its row match; the second is ink, which flips in dark mode. */
const COLOURS: [string, string][] = [
  ["#ea580c", "#f26b2a"],
  ["#292524", "#e7e5e4"],
  ["#f59e0b", "#fbbf24"],
  ["#a8a29e", "#a8a29e"],
  ["#fdba74", "#fdba74"],
];
const SHOWN = COLOURS.length;
const tint = (i: number) => ({ "--c": COLOURS[i][0], "--cd": COLOURS[i][1] }) as CSSProperties;

/* rings, outermost first: each arc is that category's share of everything spent */
const SIZE = 132;
const STROKE = 6;
const OUTER = 62;
const STEP = 8;

/** Change against the period before: up is red (it cost more), down is green. */
function Change({ now, prev }: { now: number; prev: number | undefined }) {
  if (!prev) return <span className={FAINT}>New</span>;
  const d = ((now - prev) / prev) * 100;
  if (Math.abs(d) < 0.5) return <span className={FAINT}>No change</span>;
  return (
    <span className={cn("font-medium tabular-nums", d > 0 ? "text-[#b42318] dark:text-[#fca5a5]" : "text-[#067647] dark:text-[#86efac]")}>
      {d > 0 ? "+" : "−"}
      {Math.abs(d).toFixed(Math.abs(d) >= 10 ? 0 : 1)}%
    </span>
  );
}

/**
 * Which categories took the money in the period: the top five as rings, each row with its amount,
 * share and change, then the total and the biggest jump against the period before.
 */
export function TopCategories({
  rows,
  prev,
  prevLabel,
  periodLabel,
  onPick,
  picked,
  title = "Top categories",
}: {
  rows: { cat: CatId; amount: number }[];
  /** spending per category in the period before, or null when there is nothing to compare against */
  prev: Map<CatId, number> | null;
  prevLabel: string;
  periodLabel: string;
  onPick: (c: CatId) => void;
  picked: CatId[];
  /** the card heading; the dashboard calls it "Top expenses" */
  title?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const sum = rows.reduce((a, r) => a + r.amount, 0);
  const top = rows.slice(0, SHOWN);
  const share = (v: number) => (sum ? (v / sum) * 100 : 0);

  const pickedAt = top.findIndex((r) => picked.includes(r.cat));
  const focusAt = hover ?? (pickedAt >= 0 ? pickedAt : 0);
  const focus = top[focusAt];

  // the category that moved the most in rupees, so a small one doubling does not crowd out the real story
  const moves = prev ? rows.filter((r) => prev.get(r.cat)).map((r) => ({ cat: r.cat, by: r.amount - prev.get(r.cat)!, pct: ((r.amount - prev.get(r.cat)!) / prev.get(r.cat)!) * 100 })) : [];
  const up = moves.filter((m) => m.by > 0).sort((a, b) => b.by - a.by)[0];
  const down = moves.filter((m) => m.by < 0).sort((a, b) => a.by - b.by)[0];
  const jump = up ?? down;

  return (
    <section className={cn(PANEL, "flex min-w-0 flex-col p-2")} aria-label={title}>
      <div className="flex items-start gap-3 px-3 pt-2.5">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em]">{title}</h2>
          <p className={cn("mt-0.5 truncate text-[12.5px]", MUTED)}>Where most money went · {periodLabel}</p>
        </div>
        {rows.length > 0 && (
          <span className={cn("shrink-0 pt-0.5 text-[12.5px] tabular-nums", MUTED)}>
            {rows.length} {rows.length === 1 ? "category" : "categories"}
          </span>
        )}
      </div>

      {focus ? (
        <>
          <div className="mt-3.5 flex flex-1 items-stretch gap-1">
            <div className="grid shrink-0 place-items-center rounded-[16px] bg-[#faf8f6] px-1.5 py-3 dark:bg-white/[0.03]">
              <div className="relative" style={{ width: SIZE, height: SIZE }}>
                <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="-rotate-90" role="img" aria-label={`${catOf(top[0].cat).name} is ${share(top[0].amount).toFixed(0)}% of spending`}>
                  {top.map((r, i) => {
                    const rad = OUTER - i * STEP;
                    const len = 2 * Math.PI * rad;
                    return (
                      <g key={r.cat} style={tint(i)} className="transition-opacity duration-200" opacity={hover !== null && hover !== i ? 0.22 : 1}>
                        <circle cx={SIZE / 2} cy={SIZE / 2} r={rad} fill="none" strokeWidth={STROKE} className="stroke-[#efebe7] dark:stroke-white/[0.07]" />
                        <circle
                          cx={SIZE / 2}
                          cy={SIZE / 2}
                          r={rad}
                          fill="none"
                          strokeWidth={STROKE}
                          strokeLinecap="round"
                          strokeDasharray={`${Math.max((len * share(r.amount)) / 100, 0.5)} ${len}`}
                          className="stroke-(--c) transition-[stroke-dasharray] duration-[260ms] ease-[var(--ease-out)] dark:stroke-(--cd)"
                        />
                      </g>
                    );
                  })}
                </svg>
                <div className="absolute inset-0 grid place-content-center text-center" aria-hidden>
                  <b className="text-[19px] leading-6 font-semibold tracking-[-0.03em] tabular-nums">{share(focus.amount).toFixed(0)}%</b>
                  <span className={cn("max-w-[52px] truncate text-[10.5px]", MUTED)}>{catOf(focus.cat).name}</span>
                </div>
              </div>
            </div>

            <ul className="flex min-w-0 flex-1 flex-col justify-center">
              {top.map((r, i) => {
                const c = catOf(r.cat);
                const on = picked.includes(r.cat);
                return (
                  <li key={r.cat}>
                    <button
                      type="button"
                      onClick={() => onPick(r.cat)}
                      onMouseEnter={() => setHover(i)}
                      onMouseLeave={() => setHover(null)}
                      onFocus={() => setHover(i)}
                      onBlur={() => setHover(null)}
                      aria-pressed={on}
                      title={`Show ${c.name} expenses`}
                      className={cn(
                        "grid w-full grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-px rounded-[10px] px-2 py-[6px] text-left transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] outline-none active:scale-[0.985]",
                        i === focusAt ? "bg-[#faf8f6] dark:bg-white/[0.04]" : "hover:bg-[#faf8f6] dark:hover:bg-white/[0.04]",
                        "focus-visible:ring-2 focus-visible:ring-[#ea580c]/40",
                      )}
                    >
                      <span style={tint(i)} className="row-span-2 size-2 rounded-full bg-(--c) dark:bg-(--cd)" />
                      <span className={cn("truncate text-[13px] font-medium", on && "text-[#c2410c] dark:text-[#fdba74]")}>{c.name}</span>
                      <span className="text-right text-[12.5px] font-semibold tabular-nums">{rs(r.amount)}</span>
                      <span className={cn("text-[11.5px] tabular-nums", FAINT)}>{share(r.amount).toFixed(1)}%</span>
                      <span className="text-right text-[11.5px]">{prev && <Change now={r.amount} prev={prev.get(r.cat)} />}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-2 grid grid-cols-2 divide-x divide-[#f0ece8] border-t border-[#f0ece8] pt-3 pb-1.5 dark:divide-white/[0.07] dark:border-white/[0.07]">
            <div className="min-w-0 px-3">
              <span className={cn("block truncate text-[11.5px]", FAINT)}>Total spent</span>
              <b className="block truncate text-[15px] font-semibold tracking-[-0.02em] tabular-nums">{rs(sum)}</b>
            </div>
            <div className="min-w-0 px-3.5">
              {jump ? (
                <>
                  <span className={cn("block truncate text-[11.5px]", FAINT)} title={`Compared with ${prevLabel}`}>
                    {jump === up ? "Biggest jump" : "Biggest saving"} vs {prevLabel}
                  </span>
                  <b className="block truncate text-[15px] font-semibold tracking-[-0.02em]" title={`${jump.by > 0 ? "+" : "−"}${rs(Math.abs(jump.by))}`}>
                    {catOf(jump.cat).name}{" "}
                    <span className={cn("font-medium tabular-nums", jump === up ? "text-[#b42318] dark:text-[#fca5a5]" : "text-[#067647] dark:text-[#86efac]")}>
                      {jump.pct > 0 ? "+" : "−"}
                      {Math.abs(jump.pct).toFixed(Math.abs(jump.pct) >= 10 ? 0 : 1)}%
                    </span>
                  </b>
                </>
              ) : (
                <>
                  <span className={cn("block truncate text-[11.5px]", FAINT)}>Largest</span>
                  <b className="block truncate text-[15px] font-semibold tracking-[-0.02em]">
                    {catOf(top[0].cat).name} <span className={cn("font-medium tabular-nums", MUTED)}>{share(top[0].amount).toFixed(0)}%</span>
                  </b>
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="my-auto flex flex-col items-center py-9 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">
            <Wallet className="size-5" />
          </span>
          <p className="mt-3 text-[13.5px] font-medium">Nothing spent in this period</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Category breakdown will appear as expenses are logged.</p>
        </div>
      )}
    </section>
  );
}
