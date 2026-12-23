"use client";

import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PayRunDto, PayRunItemDto } from "./pay-run-tab";

function fmtHours(mins: number): string {
  return `${(mins / 60).toFixed(2)} h`;
}

export function PayslipDialog({
  run,
  item,
  onClose,
}: {
  run: PayRunDto;
  item: PayRunItemDto;
  onClose: () => void;
}) {
  const { branch } = useDashboard();
  const paidDate = run.paidAt
    ? new Date(run.paidAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : null;

  const slipLines: Array<[string, string, boolean?]> = [
    ["Regular pay", `${fmtHours(item.regularMins)} · ${rs(item.regularPay)}`],
    ["Overtime (1.5×)", `${fmtHours(item.overtimeMins)} · ${rs(item.overtimePay)}`],
    ["Gross pay", rs(item.grossPay), true],
    ["Advance deduction", item.advanceDeduction > 0 ? `−${rs(item.advanceDeduction)}` : rs(0)],
  ];

  const printableSlip =
    typeof document !== "undefined"
      ? createPortal(
          <div className="receipt hidden font-mono text-[11px] leading-snug text-black print:block">
            <div className="border-b border-dashed border-black pb-2 text-center">
              <p className="text-[13px] font-bold uppercase">{branch.name}</p>
              <p className="font-semibold">STAFF PAYSLIP · {run.runNo}</p>
              <p>
                {run.fromDate} to {run.toDate}
              </p>
            </div>
            <div className="space-y-0.5 border-b border-dashed border-black py-2">
              <div className="flex justify-between">
                <span>Employee</span>
                <span>{item.memberName}</span>
              </div>
              <div className="flex justify-between">
                <span>Emp ID</span>
                <span>{item.empId}</span>
              </div>
              <div className="flex justify-between">
                <span>Role</span>
                <span className="capitalize">{item.role.replace("-", " ")}</span>
              </div>
              <div className="flex justify-between">
                <span>Days worked</span>
                <span>{item.daysWorked}</span>
              </div>
              <div className="flex justify-between">
                <span>Leave days</span>
                <span>{item.leaveDays}</span>
              </div>
              <div className="flex justify-between">
                <span>Hourly rate</span>
                <span>{rs(item.hourlyRate)}</span>
              </div>
            </div>
            <div className="space-y-0.5 border-b border-dashed border-black py-2">
              <div className="flex justify-between">
                <span>Regular ({fmtHours(item.regularMins)})</span>
                <span>{rs(item.regularPay)}</span>
              </div>
              <div className="flex justify-between">
                <span>Overtime ({fmtHours(item.overtimeMins)})</span>
                <span>{rs(item.overtimePay)}</span>
              </div>
              <div className="flex justify-between font-bold">
                <span>Gross Pay</span>
                <span>{rs(item.grossPay)}</span>
              </div>
              <div className="flex justify-between">
                <span>Advance deducted</span>
                <span>-{rs(item.advanceDeduction)}</span>
              </div>
            </div>
            <div className="flex justify-between py-2 text-[13px] font-bold">
              <span>NET PAY</span>
              <span>{rs(item.netPay)}</span>
            </div>
            <div className="border-t border-dashed border-black pt-2 text-[10px]">
              <p>
                Status: {run.status === "paid" ? `PAID (${run.payMethod.toUpperCase()}${paidDate ? ` · ${paidDate}` : ""})` : "DRAFT"}
              </p>
              <p>Breaks: {run.paidBreaks ? "Paid" : "Deducted"}</p>
              <p className="mt-4">Signature: ______________________</p>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-w-md rounded-2xl p-6 print:hidden">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div>
              <DialogTitle className="text-[19px] font-semibold tracking-[-0.02em]">
                {item.memberName}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">
                {branch.name} · {run.runNo} · {run.fromDate} – {run.toDate}
              </DialogDescription>
            </div>
            <span
              className={cn(
                "inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11.5px] font-semibold capitalize",
                run.status === "paid"
                  ? "bg-[#ecfbf1] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]"
                  : "bg-[#fff7e6] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fbbf24]",
              )}
            >
              {run.status}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl border border-[#ece8e4] bg-[#faf8f5] p-3 text-[12.5px] dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div>
              <p className="text-muted-foreground">Emp ID</p>
              <p className="mt-0.5 font-semibold tabular-nums">{item.empId}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Days worked</p>
              <p className="mt-0.5 font-semibold tabular-nums">{item.daysWorked}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Leave days</p>
              <p className="mt-0.5 font-semibold tabular-nums">{item.leaveDays}</p>
            </div>
          </div>

          <div className="mt-4 divide-y divide-[#f4f1ee] rounded-2xl border border-[#ece8e4] dark:divide-white/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center justify-between px-4 py-2.5 text-[13px]">
              <span className="text-muted-foreground">Hourly rate</span>
              <span className="font-semibold tabular-nums">{rs(item.hourlyRate)}</span>
            </div>
            {slipLines.map(([label, val, bold]) => (
              <div key={label} className="flex items-center justify-between px-4 py-2.5 text-[13px]">
                <span className={bold ? "font-semibold" : "text-muted-foreground"}>{label}</span>
                <span className={cn("tabular-nums", bold ? "font-semibold" : "font-medium")}>{val}</span>
              </div>
            ))}
            <div className="flex items-center justify-between bg-[#faf8f5] px-4 py-3.5 dark:bg-white/[0.03]">
              <span className="text-[14px] font-semibold">Net pay</span>
              <span className="text-[19px] font-semibold tracking-[-0.02em] tabular-nums">
                {rs(item.netPay)}
              </span>
            </div>
          </div>

          <p className="mt-3 text-[12px] text-muted-foreground">
            {run.paidBreaks ? "Paid breaks included." : "Unpaid breaks deducted."}
            {run.status === "paid" && paidDate ? ` Paid via ${run.payMethod} on ${paidDate}.` : " Draft run — not yet paid."}
          </p>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center rounded-full border border-[#e7e2dd] px-4 text-[13.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:hover:bg-white/[0.06]"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#1c1917] px-5 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#292524] active:scale-[0.97] dark:bg-white dark:text-[#1c1917] dark:hover:bg-white/90"
            >
              <Printer className="size-4" /> Print payslip
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {printableSlip}
    </>
  );
}
