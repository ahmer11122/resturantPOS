"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, Lock, RefreshCw } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { rs } from "@/lib/format";
import { catOf, dateLabel, periodOf, periodQuery, periodWords, readPeriod, type CatId, type DayRange, type Expense, type PeriodId } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { expenseErrorMessage, useExpenses } from "./expenses-store";
import { CARD, CatIcon, OUTLINE } from "./expense-bits";
import { METHODS } from "./payment-methods";
import { PeriodMenu } from "./period-menu";
import { ScreenHeading } from "@/components/screen-heading";

export type BreakdownKind = "vendors" | "payments";

const MUTED = "text-muted-foreground";

const COPY: Record<BreakdownKind, { title: string; lead: string; name: string; one: string; unit: string; note?: string }> = {
  vendors: { title: "Top vendors", lead: "Every vendor paid", name: "Vendor", one: "vendor", unit: "vendors", note: "Staff salaries are not counted, they are paid to our own team and not to a vendor." },
  payments: { title: "Payment methods", lead: "How every expense was paid", name: "Method", one: "method", unit: "methods", note: "Cash is the cash drawer and petty cash together." },
};

interface Row {
  key: string;
  name: string;
  sub: string;
  icon: React.ReactNode;
  count: number;
  amount: number;
  /** the extra column: when a vendor was last paid, the biggest single payment */
  extra: string;
  href: string;
}

const sum = (l: Expense[]) => l.reduce((a, e) => a + e.amount, 0);

/** The full list behind one of the cards on the Expenses page: every vendor, method or category, biggest first. */
export function ExpenseBreakdown({ kind }: { kind: BreakdownKind }) {
  const { now: clockNow, branch } = useDashboard();
  const { expenses, isLoading, isError, error, canRead, refetch } = useExpenses();
  const sp = useSearchParams();
  const now = clockNow?.getTime() ?? null;
  const [picked] = useState(() => readPeriod((k) => sp.get(k)));
  const [periodId, setPeriodId] = useState<PeriodId>(picked.id);
  const [range, setRange] = useState<DayRange | null>(picked.range);
  const choosePeriod = (id: PeriodId, r?: DayRange) => (setPeriodId(id), setRange(r ?? null));
  const copy = COPY[kind];

  const { rows, total, count } = useMemo(() => {
    if (now === null) return { rows: [] as Row[], total: 0, count: 0 };
    const p = periodOf(periodId, now, range);
    const list = expenses.filter((e) => e.at >= p.from && e.at < p.to);
    const q = periodQuery(periodId, range);
    const groups = new Map<string, Expense[]>();
    const add = (key: string, e: Expense) => groups.set(key, [...(groups.get(key) ?? []), e]);
    let out: Row[] = [];

    if (kind === "vendors") {
      for (const e of list) if (e.cat !== "sal") add(e.vendor, e);
      out = [...groups.entries()].map(([name, es]) => {
        const byCat = new Map<CatId, number>();
        for (const e of es) byCat.set(e.cat, (byCat.get(e.cat) ?? 0) + e.amount);
        const cat = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0][0];
        return { key: name, name, sub: catOf(cat).name, icon: <CatIcon cat={cat} />, count: es.length, amount: sum(es), extra: `Last paid ${dateLabel(Math.max(...es.map((e) => e.at)))}`, href: `/expenses/all?${q}&q=${encodeURIComponent(name)}` };
      });
    } else {
      out = METHODS.map((m) => {
        const es = list.filter((e) => m.pays.includes(e.pay));
        const big = es.reduce((a, e) => Math.max(a, e.amount), 0);
        return {
          key: m.id,
          name: m.name,
          sub: m.note,
          icon: (
            <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px]" style={{ background: `${m.colour}1a`, color: m.colour }}>
              <m.icon className="size-[16px]" strokeWidth={2} />
            </span>
          ),
          count: es.length,
          amount: sum(es),
          extra: es.length ? `Largest ${rs(big)}` : "",
          href: `/expenses/all?${q}&pay=${m.pays.join(",")}`,
        };
      });
    }
    out = out.filter((r) => r.count > 0).sort((a, b) => b.amount - a.amount);
    return { rows: out, total: out.reduce((a, r) => a + r.amount, 0), count: out.reduce((a, r) => a + r.count, 0) };
  }, [kind, expenses, periodId, range, now]);

  if (!canRead) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading className="mr-auto" trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: copy.title }]} title={copy.title} description={branch.name} />
          <section className={cn(CARD, "mt-5 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06]">
              <Lock className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">You do not have permission to view expenses</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">Ask a manager if you need access to this breakdown.</p>
          </section>
        </div>
      </div>
    );
  }

  if (now === null || isLoading) {
    return (
      <div className="h-[calc(100svh-4rem)] overflow-y-auto p-4 sm:p-6 md:h-[calc(100svh-1.25rem)] md:scroll-pt-[5.5rem] md:px-px md:pt-[calc(5.5rem+1px)]">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="mt-5 h-[96px] w-full rounded-[22px]" />
        <Skeleton className="mt-5 h-[460px] w-full rounded-[22px]" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading className="mr-auto" trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: copy.title }]} title={copy.title} description={branch.name} />
          <section className={cn(CARD, "mt-5 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">
              <AlertCircle className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Could not load {copy.title.toLowerCase()}</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
              {expenseErrorMessage(error, "Check your connection and try again.")}
            </p>
            <button type="button" onClick={() => void refetch()} className={cn(OUTLINE, "mt-5 transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
              <RefreshCw className="size-4" /> Retry
            </button>
          </section>
        </div>
      </div>
    );
  }

  const max = rows[0]?.amount ?? 0;
  const lead = rows[0];
  const period = periodOf(periodId, now, range);

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-4">
          <ScreenHeading className="mr-auto" trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: copy.title }]} title={copy.title} />
          <div className="flex flex-wrap items-center gap-2.5">
            <PeriodMenu period={period} now={now} onSelect={choosePeriod} />
          </div>
        </div>

        {/* the three figures that frame the list */}
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className={cn(CARD, "px-5 py-4")}>
            <span className={cn("block text-[12.5px] font-medium", MUTED)}>Total {kind === "vendors" ? "paid to vendors" : "spent"}</span>
            <b className="mt-1 block text-[26px] leading-9 font-semibold tracking-[-0.03em] tabular-nums">{rs(total)}</b>
            <span className={cn("block text-[12.5px]", MUTED)}>{periodWords(period)}</span>
          </div>
          <div className={cn(CARD, "px-5 py-4")}>
            <span className={cn("block text-[12.5px] font-medium", MUTED)}>Payments</span>
            <b className="mt-1 block text-[26px] leading-9 font-semibold tracking-[-0.03em] tabular-nums">{count}</b>
            <span className={cn("block text-[12.5px]", MUTED)}>
              across {rows.length} {rows.length === 1 ? copy.one : copy.unit}
            </span>
          </div>
          <div className={cn(CARD, "bg-[linear-gradient(140deg,#fff3ea_0%,#fff_70%)] px-5 py-4 dark:bg-[linear-gradient(140deg,rgba(242,107,42,0.12)_0%,transparent_70%)]")}>
            <span className={cn("block text-[12.5px] font-medium", MUTED)}>Biggest</span>
            <b className="mt-1 block truncate text-[20px] leading-9 font-semibold tracking-[-0.02em]">{lead?.name ?? "—"}</b>
            <span className={cn("block text-[12.5px]", MUTED)}>{lead ? `${rs(lead.amount)} · ${((lead.amount / total) * 100).toFixed(1)}% of the total` : "Nothing spent in this period"}</span>
          </div>
        </div>

        <section className={cn(CARD, "@container mt-5 overflow-clip")}>
          <div className="px-5 pt-[18px] pb-3">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{copy.lead}</h2>
            <p className={cn("text-[12.5px]", MUTED)}>
              {rows.length} {rows.length === 1 ? copy.one : copy.unit} · {periodWords(period)}, biggest first. Click a row to see its expenses.
            </p>
          </div>

          {rows.length ? (
            <>
              <div className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-4 border-y border-[#f1eeeb] bg-[#faf9f7] px-5 py-3 text-[11px] font-semibold tracking-[0.07em] text-[#a8a29e] uppercase @min-[860px]:grid-cols-[28px_minmax(0,1fr)_88px_150px_130px_190px_16px] dark:border-white/[0.06] dark:bg-white/[0.02]">
                <span>#</span>
                <span>{copy.name}</span>
                <span className="hidden text-right @min-[860px]:block">Payments</span>
                <span className="hidden @min-[860px]:block">Details</span>
                <span className="text-right">Total</span>
                <span className="hidden @min-[860px]:block">Share</span>
                <span className="hidden @min-[860px]:block" />
              </div>
              <ol>
                {rows.map((r, i) => {
                  const pct = total ? (r.amount / total) * 100 : 0;
                  return (
                    <li key={r.key} className="border-b border-[#f4f1ee] last:border-b-0 dark:border-white/[0.05]">
                      <Link
                        href={r.href}
                        className="group grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-3 outline-none transition-colors hover:bg-[#fbfaf8] focus-visible:bg-[#fbfaf8] @min-[860px]:grid-cols-[28px_minmax(0,1fr)_88px_150px_130px_190px_16px] dark:hover:bg-white/[0.03]"
                      >
                        <span className={cn("text-[13px] font-semibold tabular-nums", i === 0 ? "text-[#ea580c]" : "text-[#a8a29e]")}>{i + 1}</span>
                        <span className="flex min-w-0 items-center gap-3">
                          {r.icon}
                          <span className="min-w-0">
                            <span className="block truncate text-[14px] font-semibold tracking-[-0.01em]">{r.name}</span>
                            <span className={cn("block truncate text-[12.5px]", MUTED)}>{r.sub}</span>
                          </span>
                        </span>
                        <span className="hidden text-right text-[13.5px] tabular-nums @min-[860px]:block">{r.count}</span>
                        <span className={cn("hidden truncate text-[12.5px] @min-[860px]:block", MUTED)}>{r.extra}</span>
                        <span className="text-right">
                          <span className="block text-[14px] font-semibold tabular-nums">{rs(r.amount)}</span>
                          <span className={cn("block text-[12px] tabular-nums @min-[860px]:hidden", MUTED)}>{pct.toFixed(1)}%</span>
                        </span>
                        <span className="hidden items-center gap-2.5 @min-[860px]:flex">
                          <span className="h-2 flex-1 overflow-hidden rounded-full bg-[#f4f1ee] dark:bg-white/[0.06]">
                            <span className={cn("block h-full rounded-full", i === 0 ? "bg-[#ea580c]" : "bg-[#f4a371]")} style={{ width: `${max ? Math.max(2, (r.amount / max) * 100) : 0}%` }} />
                          </span>
                          <span className={cn("w-11 text-right text-[12.5px] tabular-nums", MUTED)}>{pct.toFixed(1)}%</span>
                        </span>
                        <ArrowRight className="hidden size-4 text-[#d6cfc8] transition-colors group-hover:text-[#ea580c] @min-[860px]:block" />
                      </Link>
                    </li>
                  );
                })}
              </ol>
              <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#f1eeeb] px-5 py-3.5 text-[12.5px] dark:border-white/[0.06]", MUTED)}>
                <span className="tabular-nums">
                  {rows.length} {rows.length === 1 ? copy.one : copy.unit} · {rs(total)}
                </span>
                {copy.note && <span>{copy.note}</span>}
              </div>
            </>
          ) : (
            <p className={cn("border-t border-[#f1eeeb] py-16 text-center text-[13px] dark:border-white/[0.06]", MUTED)}>Nothing spent in this period.</p>
          )}
        </section>
      </div>
    </div>
  );
}
