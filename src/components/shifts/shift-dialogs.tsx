"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
} from "lucide-react";
import { askManagerToken } from "@/components/manager-approval";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiGet, apiPost, ApiClientError } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { useHasPerm, useSession } from "@/lib/session";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export type ShiftKind = "day" | "afternoon" | "night";

export interface ShiftDto {
  id: string;
  branchId: string;
  shiftKind: ShiftKind;
  businessDate: string;
  openedById: string;
  openedByName: string | null;
  closedById: string | null;
  closedByName: string | null;
  openedAt: number;
  closedAt: number | null;
  openingFloat: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  status: "open" | "closed";
  notes: string;
}

export interface CashDrawerMoveDto {
  id: string;
  branchId: string;
  shiftId: string;
  kind: "cash_in" | "cash_out" | "no_sale";
  amount: number;
  reason: string;
  expenseId: string | null;
  actorId: string;
  actorName: string | null;
  approvedById: string | null;
  createdAt: number;
}

export interface OpenShiftOrderDto {
  id: string;
  billNo: number;
  serviceType: "dine-in" | "takeaway" | "delivery" | "foodpanda";
  tableNo: string | null;
  total: number;
}

interface MethodTotals {
  count: number;
  total: number;
}

export interface ShiftReportDto {
  shift: ShiftDto;
  orders: {
    closedCount: number;
    voidedCount: number;
    grossSales: number;
    totalDiscounts: number;
    totalServiceCharge: number;
    totalPackaging: number;
    totalDelivery: number;
    totalTax: number;
    totalRoundOff: number;
    netSales: number;
    totalTips: number;
  };
  paymentsByMethod: Record<string, MethodTotals>;
  totalCollected: number;
  refundsByMethod: Record<string, MethodTotals>;
  totalRefunds: number;
  refundCount: number;
  creditCollectionsByMethod: Record<string, MethodTotals>;
  totalCreditCollections: number;
  drawerMoves: {
    cashIn: number;
    cashOut: number;
    noSaleCount: number;
    moves: CashDrawerMoveDto[];
  };
  openingFloat: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  openOrders: OpenShiftOrderDto[];
}

export interface CurrentShiftResponse {
  shift: ShiftDto | null;
  report: ShiftReportDto | null;
}

export const CURRENT_SHIFT_QUERY_KEY = ["shift", "current"] as const;

const PRIMARY_BTN =
  "rounded-full bg-[#ec5d1e] font-semibold text-white shadow-[0_6px_14px_-8px_rgba(236,93,30,0.8)] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#d24e14] active:scale-[0.97]";

const SHIFT_KIND_OPTIONS: Array<{ id: ShiftKind; label: string; hint: string }> = [
  { id: "day", label: "Day", hint: "Morning / lunch" },
  { id: "afternoon", label: "Afternoon", hint: "Midday handoff" },
  { id: "night", label: "Night", hint: "Dinner / close" },
];

const FLOAT_PRESETS = [0, 2000, 5000, 10000];

const CASH_MOVE_REASONS: Record<"cash_in" | "cash_out", string[]> = {
  cash_in: ["Change float top-up", "Owner deposit", "Returned petty cash"],
  cash_out: ["Safe drop", "Ice / supplies", "Petty cash", "Rider fuel"],
};

function defaultShiftKind(): ShiftKind {
  const hour = new Date().getHours();
  if (hour < 15) return "day";
  if (hour < 21) return "afternoon";
  return "night";
}

function shiftKindLabel(kind: ShiftKind): string {
  if (kind === "afternoon") return "Afternoon";
  if (kind === "night") return "Night";
  return "Day";
}

function serviceLabel(order: OpenShiftOrderDto): string {
  if (order.serviceType === "dine-in") return order.tableNo ? `Table ${order.tableNo}` : "Dine-in";
  if (order.serviceType === "foodpanda") return "Foodpanda";
  return order.serviceType === "takeaway" ? "Takeaway" : "Delivery";
}

/** Shared authenticated query for the branch's active shift and live X-report. */
export function useCurrentShiftQuery() {
  const session = useSession();
  const enabled = Boolean(session && !session.locked);
  return useQuery({
    queryKey: CURRENT_SHIFT_QUERY_KEY,
    queryFn: () => apiGet<CurrentShiftResponse>("/api/shifts/current"),
    enabled,
    staleTime: 15_000,
  });
}

/* ------------------------------------------------------------ Banner */

export function ShiftBanner({ className }: { className?: string }) {
  const session = useSession();
  const canOpen = useHasPerm("dayClose");
  const shiftQuery = useCurrentShiftQuery();
  const [openModal, setOpenModal] = useState(false);

  if (!session || session.locked) return null;

  if (shiftQuery.isError) {
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-wrap items-center gap-3 rounded-[16px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-[13px] text-[#991b1b] dark:border-[#dc2626]/30 dark:bg-[#dc2626]/10 dark:text-[#fca5a5]",
          className,
        )}
      >
        <AlertTriangle className="size-4 shrink-0" strokeWidth={2} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Could not verify shift status</p>
          <p className="text-[12px] opacity-85">
            {shiftQuery.error instanceof ApiClientError
              ? shiftQuery.error.message
              : "Check the POS server connection and try again."}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void shiftQuery.refetch()}
          className="h-8 gap-1.5 rounded-full border-[#fca5a5] bg-white px-3.5 text-[#991b1b] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fee2e2] active:scale-[0.97] dark:border-[#dc2626]/40 dark:bg-transparent dark:text-[#fecaca]"
        >
          <RefreshCw className="size-3.5" />
          Retry
        </Button>
      </div>
    );
  }

  if (!shiftQuery.isSuccess || shiftQuery.data.shift) return null;

  return (
    <>
      <div
        role="status"
        className={cn(
          "flex flex-wrap items-center gap-3 rounded-[16px] border border-[#fed7aa] bg-[#fff7ed] px-4 py-3 text-[13px] text-[#9a3412] dark:border-[#ea580c]/30 dark:bg-[#ea580c]/12 dark:text-[#fdba74]",
          className,
        )}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#ffedd5] text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fdba74]">
          <Clock className="size-4" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Shift not open — payments blocked</p>
          <p className="text-[12px] opacity-90">
            {canOpen
              ? "Open a shift with your starting float to take payments, refunds, or drawer payouts."
              : "Ask a cashier or manager to open a shift before taking payments."}
          </p>
        </div>
        {canOpen && (
          <Button
            type="button"
            size="sm"
            onClick={() => setOpenModal(true)}
            className={cn(PRIMARY_BTN, "h-8 shrink-0 px-4 text-[12.5px]")}
          >
            Open shift
          </Button>
        )}
      </div>
      {canOpen && <OpenShiftDialog open={openModal} onOpenChange={setOpenModal} />}
    </>
  );
}

/* ------------------------------------------------------------ Open Shift Dialog */

export function OpenShiftDialog({
  open,
  onOpenChange,
  allowSkip = false,
  onSkip,
  onOpened,
  canOpen: canOpenProp,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allowSkip?: boolean;
  onSkip?: () => void;
  onOpened?: (shift: ShiftDto) => void;
  canOpen?: boolean;
}) {
  const queryClient = useQueryClient();
  const hasDayClose = useHasPerm("dayClose");
  const canOpen = canOpenProp ?? hasDayClose;
  const [shiftKind, setShiftKind] = useState<ShiftKind>("day");
  const [floatRaw, setFloatRaw] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setShiftKind(defaultShiftKind()), 0);
    return () => clearTimeout(t);
  }, [open]);

  const openingFloat = parseMoney(floatRaw);

  const handleClose = (next: boolean) => {
    if (!next && allowSkip && onSkip) onSkip();
    onOpenChange(next);
  };

  const handleSkip = () => {
    onSkip?.();
    onOpenChange(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canOpen || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiPost<{ shift: ShiftDto; report: ShiftReportDto }>(
        "/api/shifts/open",
        {
          shiftKind,
          openingFloat,
          notes: notes.trim(),
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CURRENT_SHIFT_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["reports", "overview"] }),
      ]);
      toast.success(`${shiftKindLabel(res.shift.shiftKind)} shift opened`, {
        description: `Starting float ${rs(res.shift.openingFloat)}`,
      });
      setFloatRaw("");
      setNotes("");
      onOpened?.(res.shift);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "SHIFT_ALREADY_OPEN") {
        await queryClient.invalidateQueries({ queryKey: CURRENT_SHIFT_QUERY_KEY });
        toast.success("A shift is already open");
        onOpenChange(false);
        return;
      }
      const message =
        err instanceof ApiClientError ? err.message : "Could not open shift. Try again.";
      setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[460px]">
        {!canOpen ? (
          <div>
            <div className="border-b px-6 pt-6 pb-5">
              <p className="text-xs font-medium text-muted-foreground">Shift status</p>
              <DialogTitle className="mt-1 text-xl font-semibold tracking-tight">
                No shift open yet
              </DialogTitle>
              <DialogDescription className="mt-1">
                Payments and refunds are paused until a cashier or manager opens a shift. You can
                keep taking orders and working the kitchen normally.
              </DialogDescription>
            </div>
            <div className="flex justify-end gap-2 bg-muted/40 px-6 py-4">
              <Button
                type="button"
                onClick={handleSkip}
                className={cn(PRIMARY_BTN, "h-10 px-5")}
              >
                Skip for now
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="border-b px-6 pt-6 pb-5">
              <p className="text-xs font-medium text-muted-foreground">Start of shift</p>
              <DialogTitle className="mt-1 text-xl font-semibold tracking-tight">
                Open shift
              </DialogTitle>
              <DialogDescription className="mt-1">
                Count the starting cash in the drawer. Open unpaid bills attach automatically.
              </DialogDescription>
            </div>

            <div className="space-y-5 p-6">
              <div className="grid gap-2">
                <Label>Shift</Label>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Shift kind">
                  {SHIFT_KIND_OPTIONS.map((opt) => {
                    const active = shiftKind === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setShiftKind(opt.id)}
                        className={cn(
                          "rounded-2xl border px-3 py-2.5 text-left transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                          active
                            ? "border-[#f26b2a] bg-[#fff6f0] text-foreground dark:bg-[#f26b2a]/12"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <span className="block text-[13.5px] font-semibold text-foreground">
                          {opt.label}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">{opt.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="shift-opening-float">Opening float (Rs)</Label>
                <Input
                  id="shift-opening-float"
                  inputMode="decimal"
                  autoFocus
                  value={floatRaw}
                  onChange={(e) => {
                    setFloatRaw(cleanMoneyInput(e.target.value));
                    if (error) setError(null);
                  }}
                  placeholder="0"
                  className="h-12 rounded-2xl text-lg font-semibold tabular-nums"
                />
                <div className="flex flex-wrap gap-1.5">
                  {FLOAT_PRESETS.map((amount) => {
                    const active = openingFloat === amount && (floatRaw !== "" || amount === 0);
                    return (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => setFloatRaw(amount === 0 ? "0" : String(amount))}
                        className={cn(
                          "h-8 rounded-full border px-3 text-[12px] font-medium tabular-nums transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                          active
                            ? "border-transparent bg-foreground text-background"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {rs(amount)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-2">
                <Label htmlFor="shift-open-notes">Notes (optional)</Label>
                <Input
                  id="shift-open-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Small notes, coin float, handoff note"
                  maxLength={300}
                  className="h-10 rounded-2xl"
                />
              </div>

              {error && (
                <p role="alert" className="text-[13px] font-medium text-destructive">
                  {error}
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:justify-end">
              {allowSkip ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-10 rounded-full px-5 sm:mr-auto"
                  onClick={handleSkip}
                >
                  Skip for now
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 rounded-full px-5"
                  onClick={() => onOpenChange(false)}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                disabled={submitting}
                className={cn(PRIMARY_BTN, "h-10 px-5 tabular-nums")}
              >
                {submitting ? "Opening…" : `Open shift · ${rs(openingFloat)}`}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ Cash Move Dialog */

export function CashMoveDialog({
  open,
  onOpenChange,
  shiftId,
  defaultKind = "cash_in",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shiftId: string;
  defaultKind?: "cash_in" | "cash_out";
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<"cash_in" | "cash_out">(defaultKind);
  const [amountRaw, setAmountRaw] = useState("");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const amount = parseMoney(amountRaw);
  const trimmedReason = reason.trim();
  const validationError =
    amount <= 0 ? "Enter an amount above Rs 0" : !trimmedReason ? "Enter a reason" : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (validationError || submitting) return;

    setSubmitting(true);
    try {
      let approvalToken: string | undefined;
      const hasDrawerPerm = Boolean(session?.perms?.includes("drawer"));
      if (!hasDrawerPerm) {
        const approved = await askManagerToken({
          title: kind === "cash_in" ? "Approve cash in" : "Approve cash out",
          detail: `${rs(amount)} · ${trimmedReason}`,
          action: "drawer",
          entityId: shiftId,
          maxAmount: amount,
          params: { kind },
        });
        if (!approved) return;
        approvalToken = approved.approvalToken;
      }

      await apiPost(
        `/api/shifts/${encodeURIComponent(shiftId)}/cash-move`,
        { kind, amount, reason: trimmedReason },
        { approvalToken },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CURRENT_SHIFT_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["reports", "overview"] }),
      ]);
      toast.success(
        kind === "cash_in" ? `Cash in recorded · ${rs(amount)}` : `Cash out recorded · ${rs(amount)}`,
        { description: trimmedReason },
      );
      setAmountRaw("");
      setReason("");
      setTried(false);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Could not record cash move. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[440px]">
        <form onSubmit={handleSubmit}>
          <div className="border-b px-6 pt-6 pb-5">
            <p className="text-xs font-medium text-muted-foreground">Cash drawer</p>
            <DialogTitle className="mt-1 text-xl font-semibold tracking-tight">
              Record cash move
            </DialogTitle>
            <DialogDescription className="mt-1">
              Log cash added to or removed from the active drawer so your close balances.
            </DialogDescription>
          </div>

          <div className="space-y-4 p-6">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Move type">
              {(
                [
                  ["cash_in", "Cash in", "Added to drawer", ArrowDownLeft],
                  ["cash_out", "Cash out", "Taken from drawer", ArrowUpRight],
                ] as const
              ).map(([id, label, hint, Icon]) => {
                const active = kind === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setKind(id);
                      setError(null);
                    }}
                    className={cn(
                      "flex items-center gap-2.5 rounded-2xl border px-3.5 py-3 text-left transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                      active
                        ? id === "cash_in"
                          ? "border-[#16a34a] bg-[#f0fdf4] dark:bg-[#16a34a]/12"
                          : "border-[#f26b2a] bg-[#fff6f0] dark:bg-[#f26b2a]/12"
                        : "hover:bg-muted/60",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold">{label}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {hint}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="cash-move-amount">Amount (Rs)</Label>
              <Input
                id="cash-move-amount"
                inputMode="decimal"
                autoFocus
                value={amountRaw}
                onChange={(e) => {
                  setAmountRaw(cleanMoneyInput(e.target.value));
                  if (error) setError(null);
                }}
                placeholder="500"
                className="h-11 rounded-2xl text-base font-semibold tabular-nums"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="cash-move-reason">
                Reason <span className="text-destructive">*</span>
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {CASH_MOVE_REASONS[kind].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={reason === preset}
                    onClick={() => setReason(preset)}
                    className={cn(
                      "h-7 rounded-full border px-2.5 text-[12px] font-medium transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                      reason === preset
                        ? "border-transparent bg-foreground text-background"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <Input
                id="cash-move-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Why is cash moving?"
                maxLength={240}
                className="h-10 rounded-2xl"
              />
            </div>

            {(error || (tried && validationError)) && (
              <p role="alert" className="text-[13px] font-medium text-destructive">
                {error ?? validationError}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-full px-5"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className={cn(PRIMARY_BTN, "h-10 px-5 tabular-nums")}
            >
              {submitting
                ? "Saving…"
                : kind === "cash_in"
                  ? `Add ${amount > 0 ? rs(amount) : "cash"}`
                  : `Take out ${amount > 0 ? rs(amount) : "cash"}`}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ Close Shift Dialog */

function BreakdownRow({
  label,
  value,
  strong,
  muted,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 tabular-nums",
        strong
          ? "mt-1.5 border-t border-dashed border-[#dfd8d1] pt-2 text-[15px] font-bold dark:border-white/15"
          : "text-[13px]",
        muted && "text-muted-foreground",
      )}
    >
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export function CloseShiftDialog({
  open,
  onOpenChange,
  report,
  onClosed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: ShiftReportDto;
  onClosed?: (shift: ShiftDto) => void;
}) {
  const queryClient = useQueryClient();
  const [countedRaw, setCountedRaw] = useState("");
  const [notes, setNotes] = useState("");
  const [carryOpenOrders, setCarryOpenOrders] = useState(false);
  const [serverOpenOrders, setServerOpenOrders] = useState<OpenShiftOrderDto[] | null>(null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const openOrders = serverOpenOrders ?? report.openOrders ?? [];
  const hasCount = countedRaw.trim() !== "";
  const countedCash = parseMoney(countedRaw);
  const expectedCash = report.expectedCash;
  const variance = countedCash - expectedCash;
  const needsReason = hasCount && variance !== 0 && !notes.trim();
  const cashSales = report.paymentsByMethod.Cash?.total ?? 0;
  const creditCash = report.creditCollectionsByMethod.Cash?.total ?? 0;
  const cashRefunds = report.refundsByMethod.Cash?.total ?? 0;
  const { cashIn, cashOut } = report.drawerMoves;

  const clientError = !hasCount
    ? "Enter the counted cash in the drawer"
    : openOrders.length > 0 && !carryOpenOrders
      ? "Confirm carrying open bills to the next shift or settle them first"
      : needsReason
        ? "Enter a reason for the cash over/short variance"
        : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (clientError || submitting) return;

    setSubmitting(true);
    try {
      const res = await apiPost<{ shift: ShiftDto; report: ShiftReportDto }>(
        `/api/shifts/${encodeURIComponent(report.shift.id)}/close`,
        {
          countedCash,
          carryOpenOrders,
          notes: notes.trim(),
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CURRENT_SHIFT_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["bills"] }),
        queryClient.invalidateQueries({ queryKey: ["orders", "open"] }),
        queryClient.invalidateQueries({ queryKey: ["reports", "overview"] }),
      ]);
      const finalVar = res.report.variance ?? 0;
      const varText =
        finalVar === 0
          ? "balanced"
          : finalVar > 0
            ? `over ${rs(finalVar)}`
            : `short ${rs(Math.abs(finalVar))}`;
      toast.success(`${shiftKindLabel(res.shift.shiftKind)} shift closed`, {
        description: `Expected ${rs(res.report.expectedCash)} · counted ${rs(countedCash)} (${varText})`,
      });
      setCountedRaw("");
      setNotes("");
      setCarryOpenOrders(false);
      setServerOpenOrders(null);
      setTried(false);
      onClosed?.(res.shift);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "OPEN_ORDERS_EXIST") {
        const details = err.details as { openOrders?: OpenShiftOrderDto[] } | undefined;
        if (Array.isArray(details?.openOrders)) {
          setServerOpenOrders(details.openOrders);
        }
        void queryClient.invalidateQueries({ queryKey: CURRENT_SHIFT_QUERY_KEY });
        setError(err.message);
        return;
      }
      setError(
        err instanceof ApiClientError ? err.message : "Could not close shift. Try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 overflow-hidden rounded-[28px] p-0 sm:max-w-[500px]">
        <form onSubmit={handleSubmit}>
          <div className="border-b px-6 pt-6 pb-5">
            <p className="text-xs font-medium text-muted-foreground">
              {shiftKindLabel(report.shift.shiftKind)} shift · {report.shift.businessDate}
            </p>
            <DialogTitle className="mt-1 text-xl font-semibold tracking-tight">
              Close shift & Z-report
            </DialogTitle>
            <DialogDescription className="mt-1">
              {report.orders.closedCount} paid bill{report.orders.closedCount === 1 ? "" : "s"} ·
              Net sales {rs(report.orders.netSales)}
            </DialogDescription>
          </div>

          <div className="max-h-[65svh] space-y-4 overflow-y-auto p-6">
            <div className="space-y-1.5 rounded-2xl bg-muted/55 p-4">
              <p className="mb-2 text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                Expected drawer cash
              </p>
              <BreakdownRow label="Opening float" value={rs(report.openingFloat)} muted />
              <BreakdownRow label="+ Cash sales" value={rs(cashSales)} muted />
              {creditCash > 0 && (
                <BreakdownRow label="+ Credit collected (cash)" value={rs(creditCash)} muted />
              )}
              <BreakdownRow label="+ Cash in" value={rs(cashIn)} muted />
              <BreakdownRow label="− Cash out" value={rs(cashOut)} muted />
              <BreakdownRow label="− Cash refunds" value={rs(cashRefunds)} muted />
              <BreakdownRow label="Expected cash" value={rs(expectedCash)} strong />
            </div>

            {openOrders.length > 0 && (
              <div className="space-y-2.5 rounded-2xl border border-[#fed7aa] bg-[#fff7ed] p-4 dark:border-[#ea580c]/35 dark:bg-[#ea580c]/12">
                <div className="flex items-start gap-2.5 text-[#9a3412] dark:text-[#fdba74]">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold">
                      {openOrders.length} open unpaid bill{openOrders.length === 1 ? "" : "s"}
                    </p>
                    <p className="text-[12px] opacity-90">
                      Settle these first, or carry them forward to the next shift.
                    </p>
                  </div>
                </div>
                <ul className="max-h-32 space-y-1 overflow-y-auto rounded-xl bg-white/80 p-2.5 text-[12.5px] dark:bg-black/20">
                  {openOrders.map((o) => (
                    <li
                      key={o.id}
                      className="flex items-center justify-between gap-2 py-0.5 tabular-nums"
                    >
                      <span className="truncate font-medium">
                        #{o.billNo} · {serviceLabel(o)}
                      </span>
                      <span className="shrink-0 text-muted-foreground">{rs(o.total)}</span>
                    </li>
                  ))}
                </ul>
                <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-[#9a3412] dark:text-[#fdba74]">
                  <input
                    type="checkbox"
                    checked={carryOpenOrders}
                    onChange={(e) => {
                      setCarryOpenOrders(e.target.checked);
                      if (error) setError(null);
                    }}
                    className="size-4 accent-[#ec5d1e]"
                  />
                  Carry open bills to next shift
                </label>
              </div>
            )}

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="shift-counted-cash">Counted cash in drawer (Rs)</Label>
                {hasCount && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums",
                      variance === 0
                        ? "bg-[#ecfdf3] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#86efac]"
                        : variance > 0
                          ? "bg-[#fef5e7] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fcd34d]"
                          : "bg-[#fef2f2] text-[#b91c1c] dark:bg-[#dc2626]/15 dark:text-[#fca5a5]",
                    )}
                  >
                    {variance === 0 ? (
                      <>
                        <CheckCircle2 className="size-3" /> Balanced
                      </>
                    ) : variance > 0 ? (
                      `Over ${rs(variance)}`
                    ) : (
                      `Short ${rs(Math.abs(variance))}`
                    )}
                  </span>
                )}
              </div>
              <Input
                id="shift-counted-cash"
                inputMode="decimal"
                autoFocus
                value={countedRaw}
                onChange={(e) => {
                  setCountedRaw(cleanMoneyInput(e.target.value));
                  if (error) setError(null);
                }}
                placeholder={String(expectedCash)}
                className="h-12 rounded-2xl text-lg font-semibold tabular-nums"
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="shift-close-notes">
                {hasCount && variance !== 0 ? (
                  <>
                    Over/short reason <span className="text-destructive">*</span>
                  </>
                ) : (
                  "Closing notes (optional)"
                )}
              </Label>
              <textarea
                id="shift-close-notes"
                rows={2}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  if (error) setError(null);
                }}
                maxLength={400}
                placeholder={
                  hasCount && variance !== 0
                    ? "Explain why counted cash differs from expected cash"
                    : "Any handoff note for the next shift"
                }
                aria-invalid={tried && needsReason}
                className="w-full resize-none rounded-2xl border bg-transparent px-3.5 py-2.5 text-[13.5px] outline-none placeholder:text-muted-foreground"
              />
            </div>

            {(error || (tried && clientError)) && (
              <p role="alert" className="text-[13px] font-medium text-destructive">
                {error ?? clientError}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-6 py-4 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="h-10 rounded-full px-5"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className={cn(PRIMARY_BTN, "h-10 gap-1.5 px-5")}
            >
              {submitting ? (
                "Closing…"
              ) : (
                <>
                  <Lock className="size-3.5" /> Close shift
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
