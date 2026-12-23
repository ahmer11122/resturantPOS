"use client";

import { useSyncExternalStore } from "react";
import { ComingUp } from "@/components/expenses/expense-side";
import { useExpenses } from "@/components/expenses/expenses-store";
import { PANEL } from "./order-pipeline";
import { cn } from "@/lib/utils";

const noop = () => () => {};
let loadedAt = 0;
const clientNow = () => (loadedAt ||= Date.now());

/** The next six bills due, shown on the dashboard under Top expenses (read only). */
export function DashboardUpcoming() {
  const { bills } = useExpenses();
  const now = useSyncExternalStore(noop, clientNow, () => null);
  if (now === null) {
    return (
      <section className={cn(PANEL, "flex h-full min-h-[260px] flex-col px-[22px] py-5")} aria-hidden>
        <div className="h-4 w-36 animate-pulse rounded-md bg-[#f5f3f1] dark:bg-white/[0.06]" />
        <div className="mt-4 space-y-3">
          <div className="h-12 animate-pulse rounded-xl bg-[#faf8f6] dark:bg-white/[0.03]" />
          <div className="h-12 animate-pulse rounded-xl bg-[#faf8f6] dark:bg-white/[0.03]" />
          <div className="h-12 animate-pulse rounded-xl bg-[#faf8f6] dark:bg-white/[0.03]" />
        </div>
      </section>
    );
  }
  return <ComingUp bills={bills.slice(0, 6)} className="h-full" now={now} />;
}
