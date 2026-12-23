"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  FileText,
  Plus,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { apiGet, apiPost, ApiClientError } from "@/lib/api-client";
import { rs } from "@/lib/format";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PayslipDialog } from "./payslip-dialog";

export interface PayRunItemDto {
  id: string;
  runId: string;
  memberId: string;
  empId: string;
  memberName: string;
  role: string;
  hourlyRate: number;
  daysWorked: number;
  leaveDays: number;
  regularMins: number;
  overtimeMins: number;
  regularPay: number;
  overtimePay: number;
  advanceDeduction: number;
  grossPay: number;
  netPay: number;
}

export interface PayRunDto {
  id: string;
  branchId: string;
  runNo: string;
  fromDate: string;
  toDate: string;
  paidBreaks: boolean;
  status: "draft" | "paid";
  staffCount: number;
  grossTotal: number;
  advancesTotal: number;
  netTotal: number;
  payMethod: string;
  expenseId: string | null;
  createdById: string;
  createdByName: string | null;
  paidAt: number | null;
  notes: string;
  createdAt: number;
  items: PayRunItemDto[];
}

const PAY_METHODS: { value: "bank" | "drawer" | "petty" | "jazz" | "card"; label: string }[] = [
  { value: "bank", label: "Bank transfer" },
  { value: "drawer", label: "Cash drawer (open shift required)" },
  { value: "petty", label: "Petty cash" },
  { value: "jazz", label: "JazzCash / Easypaisa" },
  { value: "card", label: "Card" },
];

const PILL_BTN =
  "inline-flex h-10 items-center gap-2 rounded-full border border-[#e7e2dd] bg-white px-4 text-[13.5px] font-semibold transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";

function defaultRange(): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const to = `${y}-${m}-${d}`;
  const dow = (now.getDay() + 6) % 7;
  const mon = new Date(now.getTime() - dow * 86_400_000);
  const from = `${mon.getFullYear()}-${String(mon.getMonth() + 1).padStart(2, "0")}-${String(mon.getDate()).padStart(2, "0")}`;
  return { from, to };
}

function fmtHours(mins: number): string {
  return `${(mins / 60).toFixed(1)}h`;
}

export function PayRunTab({ isManager }: { isManager: boolean }) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [payingRun, setPayingRun] = useState<PayRunDto | null>(null);
  const [slipTarget, setSlipTarget] = useState<{ run: PayRunDto; item: PayRunItemDto } | null>(null);

  const query = useQuery({
    queryKey: ["staff-pay-runs"],
    queryFn: () => apiGet<{ runs: PayRunDto[] }>("/api/staff/pay-runs"),
    staleTime: 20_000,
  });

  const runs = query.data?.runs ?? [];
  const selectedRun = runs.find((r) => r.id === selectedId) ?? runs[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[13.5px] text-muted-foreground">
            Calculate wages from clocked hours, deduct open salary advances, and post paid runs to expenses.
          </p>
        </div>
        {isManager && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#ea580c] px-4 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97]"
          >
            <Plus className="size-4" /> New pay run
          </button>
        )}
      </div>

      {query.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-[20px]" />
          <Skeleton className="h-64 w-full rounded-[20px]" />
        </div>
      ) : query.isError ? (
        <div className="grid place-items-center rounded-[20px] bg-white py-14 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#fff0f0] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#f87171]">
            <AlertCircle className="size-5" />
          </span>
          <p className="mt-3 text-[14.5px] font-semibold">Could not load pay runs</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {query.error instanceof ApiClientError ? query.error.message : "Check the connection and retry."}
          </p>
          <button type="button" onClick={() => void query.refetch()} className={cn(PILL_BTN, "mt-4")}>
            <RefreshCw className="size-3.5" /> Retry
          </button>
        </div>
      ) : runs.length === 0 ? (
        <div className="grid place-items-center rounded-[20px] bg-white py-16 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
          <span className="grid size-11 place-items-center rounded-2xl bg-muted text-muted-foreground">
            <Banknote className="size-5" />
          </span>
          <p className="mt-3 text-[14.5px] font-semibold">No pay runs yet</p>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {isManager
              ? "Create your first pay run to review regular hours, overtime, and advance deductions."
              : "A manager can create and disburse pay runs here."}
          </p>
          {isManager && (
            <button type="button" onClick={() => setCreating(true)} className={cn(PILL_BTN, "mt-4")}>
              <Plus className="size-4" /> Create pay run
            </button>
          )}
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-[20px] bg-white ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            {runs.map((r) => {
              const active = selectedRun?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={cn(
                    "block w-full border-b border-[#f3f0ed] px-4 py-3.5 text-left transition-[background-color,box-shadow] duration-150 ease-[var(--ease-out)] last:border-b-0 hover:bg-[#fbfaf8] dark:border-white/[0.05] dark:hover:bg-white/[0.03]",
                    active && "bg-[#fff7f1] shadow-[inset_3px_0_0_#ea580c] hover:bg-[#fff7f1] dark:bg-[#f26b2a]/10",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold tabular-nums">{r.runNo}</span>
                    <span
                      className={cn(
                        "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold capitalize",
                        r.status === "paid"
                          ? "bg-[#ecfbf1] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]"
                          : "bg-[#fff7e6] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fbbf24]",
                      )}
                    >
                      {r.status}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] text-muted-foreground tabular-nums">
                    {r.fromDate} – {r.toDate} · {r.staffCount} staff
                  </p>
                  <p className="mt-1.5 text-[15px] font-semibold tabular-nums">{rs(r.netTotal)}</p>
                </button>
              );
            })}
          </div>

          {selectedRun && (
            <div className="space-y-4 rounded-[20px] bg-white p-5 ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-[18px] font-semibold tracking-[-0.02em] tabular-nums">
                    {selectedRun.runNo}
                  </h3>
                  <p className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">
                    {selectedRun.fromDate} to {selectedRun.toDate} ·{" "}
                    {selectedRun.paidBreaks ? "Paid breaks" : "Breaks deducted"}
                    {selectedRun.status === "paid" ? ` · Paid via ${selectedRun.payMethod}` : ""}
                  </p>
                </div>
                {selectedRun.status === "draft" && isManager && (
                  <button
                    type="button"
                    onClick={() => setPayingRun(selectedRun)}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-[#1c1917] px-4 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#292524] active:scale-[0.97] dark:bg-white dark:text-[#1c1917] dark:hover:bg-white/90"
                  >
                    <CheckCircle2 className="size-4" /> Mark paid
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[
                  ["Staff", String(selectedRun.staffCount)],
                  ["Gross", rs(selectedRun.grossTotal)],
                  ["Advances", `−${rs(selectedRun.advancesTotal)}`],
                  ["Net payout", rs(selectedRun.netTotal)],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className="rounded-2xl border border-[#ece8e4] bg-[#faf8f5] px-3.5 py-3 dark:border-white/[0.08] dark:bg-white/[0.03]"
                  >
                    <p className="text-[11.5px] text-muted-foreground">{label}</p>
                    <p className="mt-1 text-[16px] font-semibold tracking-[-0.02em] tabular-nums">{val}</p>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-2xl border border-[#ece8e4] dark:border-white/[0.08]">
                <table className="w-full min-w-[700px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#f1eeeb] bg-[#faf9f7] text-[11px] font-semibold tracking-[0.06em] text-[#a8a29e] uppercase dark:border-white/[0.06] dark:bg-[#232020]">
                      <th className="px-4 py-2.5">Member</th>
                      <th className="px-3 py-2.5 text-right">Days</th>
                      <th className="px-3 py-2.5 text-right">Leave</th>
                      <th className="px-3 py-2.5 text-right">Reg / OT</th>
                      <th className="px-3 py-2.5 text-right">Gross</th>
                      <th className="px-3 py-2.5 text-right">Advance</th>
                      <th className="px-3 py-2.5 text-right">Net</th>
                      <th className="px-4 py-2.5 text-right">Slip</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedRun.items.map((item) => (
                      <tr key={item.id} className="border-b border-[#f3f0ed] last:border-b-0 dark:border-white/[0.05]">
                        <td className="px-4 py-2.5">
                          <p className="font-semibold">{item.memberName}</p>
                          <p className="text-[11.5px] text-muted-foreground tabular-nums">{item.empId}</p>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{item.daysWorked}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{item.leaveDays}</td>
                        <td className="px-3 py-2.5 text-right text-muted-foreground tabular-nums">
                          {fmtHours(item.regularMins)} / {fmtHours(item.overtimeMins)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{rs(item.grossPay)}</td>
                        <td className="px-3 py-2.5 text-right text-[#b91c1c] tabular-nums dark:text-[#f87171]">
                          {item.advanceDeduction > 0 ? `−${rs(item.advanceDeduction)}` : "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{rs(item.netPay)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setSlipTarget({ run: selectedRun, item })}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#e7e2dd] px-3 text-[12px] font-semibold transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#ea580c]/50 hover:bg-[#fff7f1] active:scale-[0.97] dark:border-white/10 dark:hover:bg-[#f26b2a]/10"
                          >
                            <FileText className="size-3.5" /> Payslip
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {selectedRun.notes && (
                <p className="text-[12.5px] text-muted-foreground">Note: {selectedRun.notes}</p>
              )}
            </div>
          )}
        </div>
      )}

      {creating && (
        <CreatePayRunDialog
          onClose={() => setCreating(false)}
          onCreated={async (run) => {
            setCreating(false);
            setSelectedId(run.id);
            await queryClient.invalidateQueries({ queryKey: ["staff-pay-runs"] });
          }}
        />
      )}

      {payingRun && (
        <MarkPaidDialog
          run={payingRun}
          onClose={() => setPayingRun(null)}
          onPaid={async () => {
            setPayingRun(null);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["staff-pay-runs"] }),
              queryClient.invalidateQueries({ queryKey: ["staff-advances"] }),
              queryClient.invalidateQueries({ queryKey: ["staff"] }),
              queryClient.invalidateQueries({ queryKey: ["expenses"] }),
              queryClient.invalidateQueries({ queryKey: ["shift"] }),
            ]);
          }}
        />
      )}

      {slipTarget && (
        <PayslipDialog
          run={slipTarget.run}
          item={slipTarget.item}
          onClose={() => setSlipTarget(null)}
        />
      )}
    </div>
  );
}

function CreatePayRunDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (run: PayRunDto) => Promise<void>;
}) {
  const def = defaultRange();
  const [fromDate, setFromDate] = useState(def.from);
  const [toDate, setToDate] = useState(def.to);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiPost<{ run: PayRunDto }>("/api/staff/pay-runs", {
        fromDate,
        toDate,
        notes: notes.trim(),
      });
      await onCreated(res.run);
      toast.success(`Created ${res.run.runNo}`, {
        description: `${res.run.staffCount} staff · Net payout ${rs(res.run.netTotal)}`,
      });
    } catch (err) {
      toast.error("Could not create pay run", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md rounded-2xl p-6">
        <DialogTitle className="text-[18px] font-semibold tracking-[-0.02em]">New pay run</DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground">
          Pulls clocked punches and deducts open salary advances up to each member&apos;s gross pay.
        </DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pr-from" className="text-[12.5px]">From</Label>
              <Input
                id="pr-from"
                type="date"
                required
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-10 rounded-xl tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pr-to" className="text-[12.5px]">To</Label>
              <Input
                id="pr-to"
                type="date"
                required
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-10 rounded-xl tabular-nums"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-notes" className="text-[12.5px]">Notes (optional)</Label>
            <Input
              id="pr-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Week 51 payroll"
              maxLength={400}
              className="h-10 rounded-xl"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center rounded-full border border-[#e7e2dd] px-4 text-[13.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || fromDate > toDate}
              className="inline-flex h-10 items-center rounded-full bg-[#ea580c] px-5 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97] disabled:opacity-50"
            >
              {saving ? "Calculating…" : "Create draft"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MarkPaidDialog({
  run,
  onClose,
  onPaid,
}: {
  run: PayRunDto;
  onClose: () => void;
  onPaid: () => Promise<void>;
}) {
  const [payMethod, setPayMethod] = useState<"bank" | "drawer" | "petty" | "jazz" | "card">("bank");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await apiPost(`/api/staff/pay-runs/${encodeURIComponent(run.id)}/pay`, { payMethod });
      await onPaid();
      toast.success(`${run.runNo} marked paid`, {
        description: `${rs(run.netTotal)} posted to salaries expense (${payMethod}).`,
      });
    } catch (err) {
      toast.error("Could not mark pay run paid", {
        description: err instanceof ApiClientError ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md rounded-2xl p-6">
        <DialogTitle className="text-[18px] font-semibold tracking-[-0.02em]">
          Mark {run.runNo} paid
        </DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground tabular-nums">
          Records an approved salary expense of {rs(run.netTotal)} and marks deducted advances ({rs(run.advancesTotal)}) repaid.
        </DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">Payment method</Label>
            <Select value={payMethod} onValueChange={(v) => setPayMethod(v as typeof payMethod)}>
              <SelectTrigger className="h-10 w-full rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                {PAY_METHODS.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {payMethod === "drawer" && (
            <p className="rounded-xl bg-[#fff7e6] px-3 py-2 text-[12.5px] text-[#92400e] dark:bg-[#d97706]/15 dark:text-[#fcd34d]">
              An open shift is required. Paying from the drawer logs a matching Cash Out move.
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 items-center rounded-full border border-[#e7e2dd] px-4 text-[13.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center rounded-full bg-[#1c1917] px-5 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#292524] active:scale-[0.97] disabled:opacity-50 dark:bg-white dark:text-[#1c1917]"
            >
              {saving ? "Paying…" : `Confirm ${rs(run.netTotal)}`}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
