"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Lock, RefreshCw } from "lucide-react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { expenseErrorMessage, useExpenses } from "@/components/expenses/expenses-store";
import { TopVendors } from "@/components/expenses/top-vendors";
import { TopCategories } from "@/components/expenses/top-categories";
import { periodOf, periodQuery, periodWords, type CatId, type Expense } from "@/lib/expenses-data";
import { PANEL } from "./order-pipeline";
import { cn } from "@/lib/utils";

const DAY = 86_400_000;

function SpendingSkeleton({ only, className }: { only?: "categories" | "vendors"; className?: string }) {
  const isCategories = only === "categories";
  return (
    <div className={className}>
      <section className={cn(PANEL, "flex flex-col px-[22px] py-5", isCategories ? "min-h-[214px]" : "min-h-[168px]")}>
        <div className="h-4 w-28 animate-pulse rounded-md bg-[#f5f3f1] dark:bg-white/[0.06]" />
        <div className="mt-2 h-3.5 w-44 animate-pulse rounded-md bg-[#f5f3f1] dark:bg-white/[0.05]" />
        <div className="mt-5 flex-1 animate-pulse rounded-2xl bg-[#faf8f6] dark:bg-white/[0.03]" />
      </section>
    </div>
  );
}

/** The Top vendors and Top categories cards from Expenses, on the dashboard: this month for the active branch. */
export function DashboardSpending({ className, only }: { className?: string; /** show just one of the two cards */ only?: "categories" | "vendors" }) {
  const router = useRouter();
  const { now: clockNow } = useDashboard();
  const { expenses, isLoading, isError, error, canRead, refetch } = useExpenses();
  const now = clockNow?.getTime() ?? null;

  const data = useMemo(() => {
    if (now === null) return null;
    const period = periodOf("month", now);
    // Server /api/expenses already scopes strictly to the authenticated single branch.
    const within = (from: number, to: number) => expenses.filter((e) => e.at >= from && e.at < to);
    const firstAt = expenses.reduce((a, e) => Math.min(a, e.at), Infinity);
    const list = within(period.from, period.to);
    const prev = within(period.prevFrom, period.prevTo);
    const byCat = (xs: Expense[]) => xs.reduce((m, e) => m.set(e.cat, (m.get(e.cat) ?? 0) + e.amount), new Map<CatId, number>());
    const cats = [...byCat(list).entries()].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
    return { period, list, prev, cats, prevCats: byCat(prev), compare: period.prevFrom >= firstAt - DAY };
  }, [now, expenses]);

  if (!canRead) {
    return (
      <div className={className}>
        <section className={cn(PANEL, "flex min-h-[168px] flex-col items-center justify-center px-[22px] py-6 text-center")}>
          <span className="grid size-10 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06]">
            <Lock className="size-4" />
          </span>
          <p className="mt-2.5 text-[13px] font-medium">Spending breakdown restricted</p>
        </section>
      </div>
    );
  }

  if (!data || isLoading) return <SpendingSkeleton only={only} className={className} />;

  if (isError) {
    return (
      <div className={className}>
        <section className={cn(PANEL, "flex min-h-[168px] flex-col items-center justify-center px-[22px] py-6 text-center")}>
          <span className="grid size-10 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">
            <AlertCircle className="size-4" />
          </span>
          <p className="mt-2.5 text-[13.5px] font-medium">Could not load spending data</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {expenseErrorMessage(error, "Check the server connection.")}
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-full border border-[#ece8e4] bg-white px-3 text-[12.5px] font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#dcd5cf] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:bg-white/[0.04]"
          >
            <RefreshCw className="size-3.5" /> Retry
          </button>
        </section>
      </div>
    );
  }

  const pq = periodQuery("month", null);
  return (
    <div className={className}>
      {only !== "vendors" && (
        <TopCategories title="Top expenses" rows={data.cats} prev={data.compare ? data.prevCats : null} prevLabel={data.period.prevLabel} periodLabel={periodWords(data.period)} picked={[]} onPick={(c) => router.push(`/expenses/all?${pq}&cat=${c}`)} />
      )}
      {only !== "categories" && <TopVendors viewAllHref={`/expenses/vendors?${pq}`} expenses={data.list} prevExpenses={data.prev} period={data.period} compare={data.compare} compact onPick={(v) => router.push(`/expenses/all?${pq}&q=${encodeURIComponent(v)}`)} />}
    </div>
  );
}
