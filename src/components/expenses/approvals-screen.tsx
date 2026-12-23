"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Lock, RefreshCw } from "lucide-react";
import { toast } from "@/lib/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { ScreenHeading } from "@/components/screen-heading";
import { rs } from "@/lib/format";
import { type ExpenseRequest } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { CARD, OUTLINE } from "./expense-bits";
import { expenseErrorMessage, useExpenses } from "./expenses-store";
import { PendingApprovals } from "./pending-approvals";

/** Dedicated approvals screen for manager review of pending and rejected expense requests. */
export function ApprovalsScreen() {
  const { now: clockNow, branch } = useDashboard();
  const {
    requests,
    rejected,
    isLoading,
    isError,
    error,
    canManage,
    refetch,
    approve,
    reject,
    restore,
  } = useExpenses();
  const [busyId, setBusyId] = useState<string | null>(null);
  const now = clockNow?.getTime() ?? null;

  const handleApprove = async (r: ExpenseRequest, opts?: { payNow?: number }) => {
    setBusyId(r.id);
    try {
      const payNow = opts?.payNow ?? r.amount;
      const saved = await approve(r.id, { payNow, payMethod: r.pay });
      if (!saved) return; // manager drawer approval cancelled
      toast.success(payNow > 0 ? `Approved & paid ${rs(payNow)}` : "Approved as unpaid", {
        description: `${r.what} · ${r.vendor}`,
      });
    } catch (err) {
      toast.error("Could not approve expense request", {
        description: expenseErrorMessage(err, "Check shift status and try again."),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (r: ExpenseRequest, reason: string) => {
    setBusyId(r.id);
    try {
      await reject(r.id, reason);
      toast.success("Expense request rejected", {
        description: `${r.what} · ${reason}`,
      });
    } catch (err) {
      toast.error("Could not reject expense request", {
        description: expenseErrorMessage(err, "Please try again."),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (r: ExpenseRequest) => {
    setBusyId(r.id);
    try {
      await restore(r.id);
      toast.success("Restored to pending approvals", { description: r.what });
    } catch (err) {
      toast.error("Could not restore request", {
        description: expenseErrorMessage(err, "Please try again."),
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!canManage) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "Approvals" }]}
            title="Expense approvals"
            description={branch.name}
          />
          <section className={cn(CARD, "mt-6 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06]">
              <Lock className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Manager permission required</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
              Only managers or staff with reports/staff access can review and approve expense requests.
            </p>
            <Link href="/expenses" className={cn(OUTLINE, "mt-5")}>
              <ArrowLeft className="size-4" /> Back to expenses
            </Link>
          </section>
        </div>
      </div>
    );
  }

  if (now === null || isLoading) {
    return (
      <div className="h-[calc(100svh-4rem)] overflow-y-auto p-4 sm:p-6 md:h-[calc(100svh-1.25rem)] md:scroll-pt-[5.5rem] md:px-px md:pt-[calc(5.5rem+1px)]">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="mt-5 h-[280px] w-full rounded-[22px]" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "Approvals" }]}
            title="Expense approvals"
            description={branch.name}
          />
          <section className={cn(CARD, "mt-6 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">
              <AlertCircle className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Could not load approvals</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
              {expenseErrorMessage(error, "Check the server connection and try again.")}
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className={cn(OUTLINE, "mt-5 transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
            >
              <RefreshCw className="size-4" /> Retry
            </button>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "Approvals" }]}
            title="Expense approvals"
            description={`Review team requests and over-limit expenses before payment · ${branch.name}`}
          />
          <Link href="/expenses" className={cn(OUTLINE, "transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
            <ArrowLeft className="size-4" /> Back to expenses
          </Link>
        </div>

        <PendingApprovals
          requests={requests}
          rejected={rejected}
          now={now}
          busyId={busyId}
          onApprove={(r, opts) => void handleApprove(r, opts)}
          onReject={(r, reason) => void handleReject(r, reason)}
          onRestore={(r) => void handleRestore(r)}
        />
      </div>
    </div>
  );
}
