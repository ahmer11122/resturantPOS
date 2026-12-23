"use client";

import { useState, useSyncExternalStore } from "react";
import { AlertCircle, Lock, RefreshCw } from "lucide-react";
import { toast } from "@/lib/toast";
import { ComingUp } from "@/components/expenses/expense-side";
import { expenseErrorMessage, useExpenses } from "@/components/expenses/expenses-store";
import { PAY, type UpcomingBill } from "@/lib/expenses-data";
import { rs } from "@/lib/format";
import { PANEL } from "./order-pipeline";
import { cn } from "@/lib/utils";

const noop = () => () => {};
let loadedAt = 0;
const clientNow = () => (loadedAt ||= Date.now());

/** The next six bills due, shown on the dashboard under Top expenses with honest loading/error/empty states and Mark paid. */
export function DashboardUpcoming() {
  const { bills, isLoading, isError, error, canRead, canManage, refetch, payBill } = useExpenses();
  const [busyId, setBusyId] = useState<string | null>(null);
  const now = useSyncExternalStore(noop, clientNow, () => null);

  const handlePay = async (b: UpcomingBill) => {
    setBusyId(b.id);
    try {
      const saved = await payBill(b.id, "bank");
      if (!saved) return;
      if (saved.status === "pending") {
        toast.success(`${b.what} submitted for approval`, {
          description: `${rs(b.amount)} · pending manager approval before payment.`,
        });
      } else {
        toast.success(`${b.what} marked paid`, {
          description: `${rs(b.amount)} recorded via ${PAY.bank.name}.`,
        });
      }
    } catch (err) {
      toast.error("Could not mark bill paid", {
        description: expenseErrorMessage(err, "Please try again."),
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!canRead) {
    return (
      <section className={cn(PANEL, "flex h-full min-h-[260px] flex-col items-center justify-center px-[22px] py-8 text-center")}>
        <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06]">
          <Lock className="size-5" />
        </span>
        <p className="mt-3 text-[13.5px] font-medium">Upcoming bills are restricted</p>
        <p className="mt-1 max-w-[220px] text-[12.5px] text-muted-foreground">Visible to managers and staff with drawer access.</p>
      </section>
    );
  }

  if (now === null || isLoading) {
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

  if (isError) {
    return (
      <section className={cn(PANEL, "flex h-full min-h-[260px] flex-col items-center justify-center px-[22px] py-8 text-center")}>
        <span className="grid size-11 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">
          <AlertCircle className="size-5" />
        </span>
        <p className="mt-3 text-[13.5px] font-medium">Could not load upcoming bills</p>
        <p className="mt-1 max-w-[240px] text-[12.5px] text-muted-foreground">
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
    );
  }

  return (
    <ComingUp
      bills={bills.slice(0, 6)}
      className="h-full"
      now={now}
      busyId={busyId}
      onPay={canManage ? (b) => void handlePay(b) : undefined}
    />
  );
}
