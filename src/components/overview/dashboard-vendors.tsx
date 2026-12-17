"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useExpenses } from "@/components/expenses/expenses-store";
import { TopVendors } from "@/components/expenses/top-vendors";
import { TopCategories } from "@/components/expenses/top-categories";
import { periodOf, periodQuery, periodWords, type CatId, type Expense } from "@/lib/expenses-data";

const DAY = 86_400_000;

/** The Top vendors and Top categories cards from Expenses, on the dashboard: this month, for the branch picked on the top bar. */
export function DashboardSpending({ className, only }: { className?: string; /** show just one of the two cards */ only?: "categories" | "vendors" }) {
  const router = useRouter();
  const { now: clockNow, branch } = useDashboard();
  const { expenses } = useExpenses();
  const now = clockNow?.getTime() ?? null;

  const data = useMemo(() => {
    if (now === null) return null;
    const period = periodOf("month", now);
    const mine = expenses.filter((e) => branch.id === "all" || e.branch === branch.id);
    const within = (from: number, to: number) => mine.filter((e) => e.at >= from && e.at < to);
    const firstAt = mine.reduce((a, e) => Math.min(a, e.at), Infinity);
    const list = within(period.from, period.to);
    const prev = within(period.prevFrom, period.prevTo);
    const byCat = (xs: Expense[]) => xs.reduce((m, e) => m.set(e.cat, (m.get(e.cat) ?? 0) + e.amount), new Map<CatId, number>());
    const cats = [...byCat(list).entries()].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
    return { period, list, prev, cats, prevCats: byCat(prev), compare: period.prevFrom >= firstAt - DAY };
  }, [now, expenses, branch.id]);

  if (!data) return null;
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
