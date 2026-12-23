"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Store } from "lucide-react";
import { catOf, type CatId, type Expense, type Period } from "@/lib/expenses-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CARD, ViewAll } from "./expense-bits";

const MUTED = "text-[#78716c] dark:text-white/55";
const FAINT = "text-[#a8a29e] dark:text-white/40";
const TH = "text-[10.5px] font-semibold tracking-[0.06em] uppercase text-[#a8a29e] dark:text-white/40";
/* on a narrow card the rank column goes, so the vendor's name keeps its room */
const COLS = "grid grid-cols-[minmax(0,1fr)_92px_44px] items-center gap-x-3 @min-[520px]:grid-cols-[22px_minmax(0,1fr)_104px_56px]";
const RANK = "hidden @min-[520px]:block";
const SHOWN = 5;
/** the five leaders in the footer's share bar, darkest first */
const SEG = ["#ea580c", "#f97316", "#fb923c", "#fdba74", "#fed7aa"];

/** The words on the card. */
const t = {
  title: "Top vendors",
  sub: (n: number) => `paid to ${n} ${n === 1 ? "vendor" : "vendors"} · staff salaries not included`,
  others: (n: number) => `${n} other ${n === 1 ? "vendor" : "vendors"}`,
  fresh: "New",
  topShare: (n: number) => `Top ${n} vendors take`,
  ofVendors: "of what you pay vendors",
  empty: "No vendor was paid in this period.",
  vs: (label: string) => `vs ${label}`,
};

interface Vendor {
  name: string;
  amount: number;
  prev: number;
  /** the category most of the money went to */
  cat: CatId;
}

/** Two letters for the vendor's tile: the first letter of its first two words ("Al-Madina Poultry" → AM). */
function initials(name: string) {
  const words = name
    .split(/[\s-]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? words[0]?.[1] ?? "")).toUpperCase();
}

/** Change against the period before, with a small arrow: up is red (it cost more), down is green. */
function Change({ now, prev, label }: { now: number; prev: number; label: string }) {
  if (!prev) return <span className={cn("text-[12px]", FAINT)}>{t.fresh}</span>;
  const d = ((now - prev) / prev) * 100;
  if (Math.abs(d) < 0.5)
    return (
      <span className={cn("text-[12px] tabular-nums", FAINT)} title={t.vs(label)}>
        0%
      </span>
    );
  const up = d > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span title={t.vs(label)} className={cn("inline-flex items-center justify-end gap-0.5 text-[12px] font-medium tabular-nums", up ? "text-[#b42318] dark:text-[#fca5a5]" : "text-[#067647] dark:text-[#86efac]")}>
      <Icon className="size-3" strokeWidth={2.4} />
      {Math.abs(d).toFixed(0)}%
    </span>
  );
}

/**
 * The five vendors paid the most in the period, biggest first. Each row's tint is as long as that vendor's total
 * against the biggest; the share is of everything paid to vendors (salaries go to staff, so they are left out).
 */
export function TopVendors({
  expenses,
  prevExpenses,
  period,
  compare,
  onPick,
  viewAllHref,
  compact,
}: {
  expenses: Expense[];
  prevExpenses: Expense[];
  period: Period;
  /** false when records do not reach back to the period before, so there is nothing to compare against */
  compare: boolean;
  onPick: (vendor: string) => void;
  viewAllHref: string;
  /** a shorter card for the dashboard: total on the title line, slimmer rows, no share bar at the foot */
  compact?: boolean;
}) {
  const { top, count, rest, restPrev, restCount, total, prevTotal } = useMemo(() => {
    const before = new Map<string, number>();
    for (const e of prevExpenses) if (e.cat !== "sal") before.set(e.vendor, (before.get(e.vendor) ?? 0) + e.amount);
    const by = new Map<string, { amount: number; cats: Map<CatId, number> }>();
    for (const e of expenses) {
      if (e.cat === "sal") continue;
      const v = by.get(e.vendor) ?? { amount: 0, cats: new Map<CatId, number>() };
      v.amount += e.amount;
      v.cats.set(e.cat, (v.cats.get(e.cat) ?? 0) + e.amount);
      by.set(e.vendor, v);
    }
    const list: Vendor[] = [...by.entries()].map(([name, v]) => ({ name, amount: v.amount, prev: before.get(name) ?? 0, cat: [...v.cats.entries()].sort((a, b) => b[1] - a[1])[0][0] })).sort((a, b) => b.amount - a.amount);
    const head = list.slice(0, SHOWN);
    const tail = list.slice(SHOWN);
    const prevAll = [...before.values()].reduce((a, n) => a + n, 0);
    return {
      top: head,
      count: list.length,
      rest: tail.reduce((a, v) => a + v.amount, 0),
      // what this period's smaller vendors were paid before: everyone paid before, less the five leaders
      restPrev: prevAll - head.reduce((a, v) => a + v.prev, 0),
      restCount: tail.length,
      total: list.reduce((a, v) => a + v.amount, 0),
      prevTotal: prevAll,
    };
  }, [expenses, prevExpenses]);

  const max = top[0]?.amount ?? 0;
  const share = (v: number) => (total ? (v / total) * 100 : 0);
  const topSum = top.reduce((a, v) => a + v.amount, 0);
  const change = compare && prevTotal ? ((total - prevTotal) / prevTotal) * 100 : null;

  return (
    <section className={cn(CARD, "@container flex flex-col px-[22px] pt-5", compact ? "pb-3" : "pb-4")} aria-label={t.title}>
      <div className="flex items-start gap-3">
        <div className="mr-auto min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em]">{t.title}</h2>
          <p className={cn("text-[12.5px]", MUTED)}>
            {compact && top.length ? (
              <>
                <b className="font-semibold text-[#1c1917] tabular-nums dark:text-white">{rs(total)}</b> to {count} {count === 1 ? "vendor" : "vendors"} · {period.span}
              </>
            ) : (
              <>
                {period.label} · {period.span}
              </>
            )}
          </p>
        </div>
        {!compact && <ViewAll href={viewAllHref} />}
      </div>

      {top.length ? (
        <>
          {!compact && (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <b className="text-[28px] leading-none font-semibold tracking-[-0.04em] tabular-nums">{rs(total)}</b>
                {change !== null && Math.abs(change) >= 0.05 && (
                  <span
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11.5px] font-semibold tabular-nums",
                      change > 0 ? "bg-[#fef3f2] text-[#b42318] dark:bg-red-500/15 dark:text-[#fca5a5]" : "bg-[#ecfdf3] text-[#067647] dark:bg-green-500/15 dark:text-[#86efac]",
                    )}
                  >
                    {change > 0 ? <ArrowUpRight className="size-3" strokeWidth={2.6} /> : <ArrowDownRight className="size-3" strokeWidth={2.6} />}
                    {Math.abs(change).toFixed(1)}% {t.vs(period.prevLabel)}
                  </span>
                )}
              </div>
              <p className={cn("mt-1.5 text-[12.5px]", MUTED)}>{t.sub(count)}</p>
            </>
          )}

          <div className={cn(COLS, compact ? "mt-3" : "mt-5", "border-b border-[#f0ece8] pb-2 dark:border-white/[0.07]")}>
            <span className={cn(TH, RANK)}>#</span>
            <span className={TH}>Vendor</span>
            <span className={cn(TH, "text-right")}>Paid</span>
            <span className={cn(TH, "text-right")} title={compare ? t.vs(period.prevLabel) : undefined}>
              Change
            </span>
          </div>

          <ol className={cn("mt-2 flex flex-col", compact ? "gap-1" : "gap-1.5")}>
            {top.map((v, i) => {
              const lead = i === 0;
              return (
                <li key={v.name}>
                  <button type="button" onClick={() => onPick(v.name)} aria-label={`${v.name}, ${rs(v.amount)}`} title={`Show ${v.name} expenses`} className={cn(COLS, "group w-full text-left transition-transform duration-150 ease-[var(--ease-out)] outline-none active:scale-[0.99]")}>
                    <span className={cn("text-[12px] font-semibold tabular-nums", RANK, lead ? "text-[#ea580c]" : FAINT)}>{String(i + 1).padStart(2, "0")}</span>
                    <span
                      className={cn(
                        "relative block min-w-0 overflow-hidden rounded-[13px] bg-[#faf9f7] ring-[#e7e2dc] transition-[box-shadow,background-color] duration-150 ease-[var(--ease-out)] group-hover:ring-1 group-focus-visible:ring-2 group-focus-visible:ring-[#ea580c]/40 dark:bg-white/[0.025] dark:ring-white/10",
                        compact ? "h-[40px]" : "h-[50px]",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute inset-0 origin-left rounded-[13px] transition-[transform,background-color] duration-[250ms] ease-[var(--ease-out)]",
                          lead ? "bg-[linear-gradient(90deg,#ffd9bf,#ffe8d8)] dark:bg-[linear-gradient(90deg,rgba(242,107,42,0.32),rgba(242,107,42,0.18))]" : "bg-[#f1ede9] group-hover:bg-[#ebe6e1] dark:bg-white/[0.06] dark:group-hover:bg-white/[0.09]",
                        )}
                        style={{ transform: `scaleX(${max ? v.amount / max : 0})` }}
                      />
                      <span className="relative flex h-full items-center gap-3 px-2.5">
                        <span
                          aria-hidden
                          className={cn(
                            "grid shrink-0 place-items-center rounded-[9px] text-[11px]",
                            compact ? "size-[26px] text-[10px]" : "size-[30px]",
                            " font-semibold tracking-[-0.02em]",
                            lead
                              ? "bg-[#ea580c] text-white shadow-[0_4px_10px_-4px_rgba(234,88,12,0.7)]"
                              : v.cat === "rent"
                                ? "bg-white text-[#c2410c] ring-1 ring-[#f6dccb] dark:bg-white/[0.05] dark:text-[#fdba74] dark:ring-[#f26b2a]/25"
                                : "bg-white text-[#44403c] ring-1 ring-[#e7e2dc] dark:bg-white/[0.05] dark:text-white/80 dark:ring-white/10",
                          )}
                        >
                          {initials(v.name)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <b title={v.name} className="block truncate text-[13px] font-semibold">{v.name}</b>
                          {!compact && <span className={cn("block truncate text-[11.5px]", lead ? "text-[#c2410c]/75 dark:text-[#fdba74]/80" : FAINT)}>{catOf(v.cat).name}</span>}
                        </span>
                        <span className={cn("hidden shrink-0 text-[12px] font-medium tabular-nums @min-[440px]:block", lead ? "text-[#c2410c] dark:text-[#fdba74]" : MUTED)}>{share(v.amount).toFixed(1)}%</span>
                      </span>
                    </span>
                    <b className="text-right text-[13.5px] font-semibold tabular-nums">{rs(v.amount)}</b>
                    <span className="text-right">{compare ? <Change now={v.amount} prev={v.prev} label={period.prevLabel} /> : <span className={FAINT}>—</span>}</span>
                  </button>
                </li>
              );
            })}

            {restCount > 0 && (
              <li>
                <Link href={viewAllHref} className={cn(COLS, "group outline-none")}>
                  <span className={RANK} />
                  <span
                    className={cn(
                      "flex min-w-0 items-center gap-3 rounded-[13px] border border-dashed border-[#e2ddd8] px-2.5 transition-colors group-hover:border-[#d6cfc8] group-hover:bg-[#faf9f7] group-focus-visible:ring-2 group-focus-visible:ring-[#ea580c]/40 dark:border-white/10 dark:group-hover:bg-white/[0.03]",
                      compact ? "h-[38px]" : "h-[46px]",
                    )}
                  >
                    <span className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-[#faf9f7] text-[11px] font-semibold text-[#a8a29e] dark:bg-white/[0.05] dark:text-white/45">+{restCount}</span>
                    <span className={cn("min-w-0 flex-1 truncate text-[13px]", MUTED)}>{t.others(restCount)}</span>
                    <span className={cn("hidden shrink-0 text-[12px] tabular-nums @min-[440px]:block", FAINT)}>{share(rest).toFixed(1)}%</span>
                  </span>
                  <b className="text-right text-[13.5px] font-medium text-[#57534e] tabular-nums dark:text-white/70">{rs(rest)}</b>
                  <span className="text-right">{compare ? <Change now={rest} prev={Math.max(0, restPrev)} label={period.prevLabel} /> : <span className={FAINT}>—</span>}</span>
                </Link>
              </li>
            )}
          </ol>

          {/* at the foot of the card, even when the card beside it makes the row taller */}
          {restCount > 0 && !compact && (
            <div className="mt-auto pt-4">
              <div className="flex items-center gap-3 border-t border-[#f0ece8] pt-3.5 dark:border-white/[0.07]">
                <span className="flex h-2 w-[120px] shrink-0 gap-[2px] overflow-hidden rounded-full bg-[#efebe7] dark:bg-white/[0.07]" aria-hidden>
                  {top.map((v, i) => (
                    <span key={v.name} className="h-full" style={{ width: `${share(v.amount)}%`, background: SEG[i] }} />
                  ))}
                </span>
                <span className={cn("min-w-0 text-[12.5px]", MUTED)}>
                  {t.topShare(top.length)} <b className="font-semibold text-[#1c1917] dark:text-white">{share(topSum).toFixed(0)}%</b> {t.ofVendors}
                </span>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="my-auto flex flex-col items-center py-8 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">
            <Store className="size-5" />
          </span>
          <p className="mt-3 text-[13.5px] font-medium">{t.empty}</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Recorded vendor payments will rank here.</p>
        </div>
      )}
    </section>
  );
}
