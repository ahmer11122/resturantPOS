"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { apiPost, ApiClientError } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { Member } from "@/lib/staff-data";

type LeaveKind = "annual" | "sick" | "casual" | "unpaid";
type AdvancePayMethod = "drawer" | "petty" | "bank" | "jazz" | "ledger";

function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function MarkLeaveDialog({
  member,
  onClose,
}: {
  member: Member;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const today = todayLocal();
  const [kind, setKind] = useState<LeaveKind>("casual");
  const [isPaid, setIsPaid] = useState(true);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const changeKind = (next: LeaveKind) => {
    setKind(next);
    setIsPaid(next !== "unpaid");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiPost<{
        leave: { id: string; days: number };
        daysMarked: number;
        clockedDatesSkipped: string[];
      }>("/api/staff/leaves", {
        memberId: member.id,
        kind,
        isPaid,
        fromDate,
        toDate,
        reason: reason.trim(),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["staff-leaves"] }),
        queryClient.invalidateQueries({ queryKey: ["staff-roster"] }),
        queryClient.invalidateQueries({ queryKey: ["staff"] }),
      ]);
      const skipped = res.clockedDatesSkipped.length;
      toast.success(`Leave recorded for ${member.name}`, {
        description: `${res.leave.days} day${res.leave.days === 1 ? "" : "s"} (${kind})${skipped ? ` · ${skipped} already-clocked day${skipped === 1 ? "" : "s"} kept` : ""}.`,
      });
      onClose();
    } catch (err) {
      toast.error("Could not mark leave", {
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
          Mark leave · {member.name}
        </DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground">
          Marks selected days as leave on the attendance sheet and roster.
        </DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label className="text-[12.5px]">Leave type</Label>
            <Select value={kind} onValueChange={(v) => changeKind(v as LeaveKind)}>
              <SelectTrigger className="h-10 w-full rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="annual">Annual leave</SelectItem>
                <SelectItem value="sick">Sick leave</SelectItem>
                <SelectItem value="casual">Casual leave</SelectItem>
                <SelectItem value="unpaid">Unpaid leave</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="lv-from" className="text-[12.5px]">From</Label>
              <Input
                id="lv-from"
                type="date"
                required
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  if (e.target.value > toDate) setToDate(e.target.value);
                }}
                className="h-10 rounded-xl tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lv-to" className="text-[12.5px]">To</Label>
              <Input
                id="lv-to"
                type="date"
                required
                min={fromDate}
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-10 rounded-xl tabular-nums"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#ece8e4] px-3.5 py-2.5 text-[13.5px] dark:border-white/[0.08]">
            <span>Paid leave</span>
            <Switch
              checked={isPaid}
              onCheckedChange={setIsPaid}
              className="data-checked:bg-[#1c1917] dark:data-checked:bg-white"
            />
          </label>

          <div className="space-y-1.5">
            <Label htmlFor="lv-reason" className="text-[12.5px]">Reason (optional)</Label>
            <Input
              id="lv-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Family wedding"
              maxLength={300}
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
              {saving ? "Saving…" : "Mark leave"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function IssueAdvanceDialog({
  member,
  openBalance,
  onClose,
}: {
  member: Member;
  openBalance: number;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [rawAmount, setRawAmount] = useState("");
  const [payMethod, setPayMethod] = useState<AdvancePayMethod>("drawer");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const amount = parseMoney(rawAmount);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || amount <= 0) return;
    setSaving(true);
    try {
      await apiPost("/api/staff/advances", {
        memberId: member.id,
        amount,
        payMethod,
        reason: reason.trim(),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["staff-advances"] }),
        queryClient.invalidateQueries({ queryKey: ["staff-pay-runs"] }),
        queryClient.invalidateQueries({ queryKey: ["staff"] }),
        queryClient.invalidateQueries({ queryKey: ["shift"] }),
      ]);
      toast.success(`Advance issued to ${member.name}`, {
        description: `${rs(amount)} via ${payMethod}. Deducted on next pay run.`,
      });
      onClose();
    } catch (err) {
      toast.error("Could not issue advance", {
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
          Issue advance · {member.name}
        </DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground tabular-nums">
          Current open advance balance: <span className="font-semibold text-foreground">{rs(openBalance)}</span>
        </DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="adv-amount" className="text-[12.5px]">Amount (Rs)</Label>
            <Input
              id="adv-amount"
              inputMode="numeric"
              required
              value={rawAmount}
              onChange={(e) => setRawAmount(cleanMoneyInput(e.target.value, 7))}
              placeholder="e.g. 5000"
              className="h-10 rounded-xl text-[15px] font-semibold tabular-nums"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-[12.5px]">Paid from</Label>
            <Select value={payMethod} onValueChange={(v) => setPayMethod(v as AdvancePayMethod)}>
              <SelectTrigger className="h-10 w-full rounded-xl">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value="drawer">Cash drawer (open shift required)</SelectItem>
                <SelectItem value="petty">Petty cash</SelectItem>
                <SelectItem value="bank">Bank transfer</SelectItem>
                <SelectItem value="jazz">JazzCash / Easypaisa</SelectItem>
                <SelectItem value="ledger">Ledger only (no drawer move)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {payMethod === "drawer" && (
            <p className="rounded-xl bg-[#fff7e6] px-3 py-2 text-[12.5px] text-[#92400e] dark:bg-[#d97706]/15 dark:text-[#fcd34d]">
              Requires an open shift. Records a cash-out move labeled &ldquo;Staff advance · {member.name}&rdquo;.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="adv-reason" className="text-[12.5px]">Note (optional)</Label>
            <Input
              id="adv-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Emergency medical expense"
              maxLength={300}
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
              disabled={saving || amount <= 0}
              className="inline-flex h-10 items-center rounded-full bg-[#1c1917] px-5 text-[13.5px] font-semibold text-white transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#292524] active:scale-[0.97] disabled:opacity-45 dark:bg-white dark:text-[#1c1917]"
            >
              {saving ? "Issuing…" : amount > 0 ? `Issue ${rs(amount)}` : "Issue advance"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
