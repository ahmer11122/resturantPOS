"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  apiGet,
  apiPost,
  clearStableIdemKey,
  getStableIdemKey,
} from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import type {
  RiderCodSummaryDto,
  RiderCodSummaryEntryDto,
  SettleRiderCodResult,
} from "@/server/services/delivery";
import {
  STAT_BODY,
  STAT_CARD,
  STAT_FOOT,
  STAT_GRID,
  STAT_LABEL,
  STAT_TONE,
  STAT_VALUE,
} from "@/components/stat-card-style";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function formatTime(epochMs: number | null): string {
  if (!epochMs) return "—";
  return new Date(epochMs).toLocaleTimeString("en-PK", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatVariance(amount: number): string {
  if (amount === 0) return rs(0);
  return `${amount > 0 ? "+" : "-"}${rs(Math.abs(amount))}`;
}

export function CodReconciliation() {
  const queryClient = useQueryClient();
  const [selectedShiftId, setSelectedShiftId] = useState<string>("open");
  const [expandedRiders, setExpandedRiders] = useState<Record<string, boolean>>({});
  const [settlingRider, setSettlingRider] = useState<RiderCodSummaryEntryDto | null>(null);
  const [submittedInput, setSubmittedInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  const queryShiftParam = selectedShiftId === "open" ? "" : `?shiftId=${encodeURIComponent(selectedShiftId)}`;
  const codQuery = useQuery({
    queryKey: ["delivery", "cod", selectedShiftId],
    queryFn: ({ signal }) =>
      apiGet<RiderCodSummaryDto>(`/api/delivery/reconciliation${queryShiftParam}`, {
        signal,
      }),
  });

  const settleMutation = useMutation({
    mutationFn: async (payload: {
      riderId: string;
      submittedCash: number;
      note: string;
    }) => {
      const idempotencyKey = getStableIdemKey("delivery.cod.settle", payload);
      const res = await apiPost<SettleRiderCodResult>(
        "/api/delivery/reconciliation",
        payload,
        { idempotencyKey },
      );
      clearStableIdemKey("delivery.cod.settle", payload);
      return res;
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["delivery"] });
      void queryClient.invalidateQueries({ queryKey: ["shift", "current"] });
      void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
      void queryClient.invalidateQueries({ queryKey: ["bills"] });
      void queryClient.invalidateQueries({ queryKey: ["reports", "overview"] });
      setSettlingRider(null);
      setDialogError(null);
      setNoteInput("");
      const v = res.settlement.variance;
      toast.success(
        `Settled ${res.settlement.orderCount} order${res.settlement.orderCount === 1 ? "" : "s"} for ${res.settlement.riderName ?? "rider"}${v !== 0 ? ` (variance ${formatVariance(v)})` : ""}`,
      );
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Could not settle rider COD cash";
      setDialogError(msg);
      toast.error(msg);
    },
  });

  if (codQuery.isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-11 w-full max-w-md rounded-2xl" />
        <div className={STAT_GRID}>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[140px] rounded-[23px]" />
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-[23px]" />
      </div>
    );
  }

  if (codQuery.isError) {
    return (
      <div className="flex flex-col items-center justify-center rounded-[23px] border border-[#ece8e4] bg-white px-6 py-14 text-center dark:border-white/[0.08] dark:bg-card">
        <AlertCircle className="size-8 text-destructive" />
        <h2 className="mt-3 text-base font-semibold">Could not load rider COD summary</h2>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          {codQuery.error instanceof Error
            ? codQuery.error.message
            : "Check the server connection and try again."}
        </p>
        <Button
          type="button"
          onClick={() => void codQuery.refetch()}
          className="mt-5 min-h-11 rounded-full px-5 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
        >
          <RefreshCw className="size-4" />
          Retry
        </Button>
      </div>
    );
  }

  const data = codQuery.data!;
  const isOpenShiftActive = data.shiftStatus === "open";

  const toggleExpand = (riderId: string) => {
    setExpandedRiders((prev) => ({ ...prev, [riderId]: !prev[riderId] }));
  };

  const openSettleDialog = (rider: RiderCodSummaryEntryDto) => {
    setSettlingRider(rider);
    setSubmittedInput(String(rider.expectedCash));
    setNoteInput("");
    setDialogError(null);
  };

  const submittedCashPreview = parseMoney(submittedInput);
  const variancePreview = settlingRider
    ? submittedCashPreview - settlingRider.expectedCash
    : 0;

  const handleSettleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingRider) return;
    setDialogError(null);
    settleMutation.mutate({
      riderId: settlingRider.riderId,
      submittedCash: submittedCashPreview,
      note: noteInput.trim(),
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ece8e4] bg-[#faf9f7] px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
        <div className="flex flex-wrap items-center gap-3">
          <Label htmlFor="cod-shift-select" className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Shift
          </Label>
          <Select value={selectedShiftId} onValueChange={setSelectedShiftId}>
            <SelectTrigger id="cod-shift-select" className="h-11 min-w-[240px] rounded-xl bg-white dark:bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open" className="min-h-10">
                Active open shift
              </SelectItem>
              {data.recentShifts.map((s) => (
                <SelectItem key={s.id} value={s.id} className="min-h-10">
                  <span className="capitalize">{s.shiftKind}</span> · {s.businessDate}{" "}
                  {s.status === "open" ? "(open)" : "(closed)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-sm">
          {data.shiftId ? (
            <>
              <Badge
                variant={isOpenShiftActive ? "secondary" : "outline"}
                className={cn(
                  isOpenShiftActive &&
                    "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]",
                )}
              >
                {isOpenShiftActive ? "Open shift" : "Closed shift"}
              </Badge>
              <span className="text-muted-foreground">
                Drawer expected:{" "}
                <strong className="font-semibold text-foreground tabular-nums">
                  {rs(data.shiftExpectedCash ?? 0)}
                </strong>
              </span>
            </>
          ) : (
            <Badge variant="outline" className="text-[#b45309] dark:text-[#fcd34d]">
              No open shift
            </Badge>
          )}
        </div>
      </div>

      {!isOpenShiftActive && selectedShiftId === "open" && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-[#f6dccb] bg-[#fff8f3] px-4 py-3 text-sm text-[#7c2d12] dark:border-[#f26b2a]/30 dark:bg-[#f26b2a]/10 dark:text-[#fdba74]">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            Open a shift on the POS terminal before settling rider COD cash into the drawer.
          </span>
        </div>
      )}

      {data.unassignedCodOrdersCount > 0 && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            {data.unassignedCodOrdersCount} delivered COD order
            {data.unassignedCodOrdersCount === 1 ? "" : "s"} have no rider assigned. Assign a
            rider before settling.
          </span>
        </div>
      )}

      <div className={STAT_GRID}>
        <div className={STAT_CARD}>
          <div className={STAT_BODY}>
            <span className={STAT_VALUE}>{data.totalUnsettledOrders}</span>
            <span className={STAT_LABEL}>Unsettled COD orders</span>
            <span
              className={cn(
                STAT_FOOT,
                data.totalUnsettledOrders > 0 ? STAT_TONE.warn : STAT_TONE.good,
              )}
            >
              {data.totalUnsettledOrders > 0
                ? "Delivered, awaiting cash"
                : "All delivered COD settled"}
            </span>
          </div>
        </div>

        <div className={STAT_CARD}>
          <div className={STAT_BODY}>
            <span className={STAT_VALUE}>{rs(data.totalExpectedCash)}</span>
            <span className={STAT_LABEL}>Expected COD cash</span>
            <span className={cn(STAT_FOOT, "text-muted-foreground")}>
              Sum of unsettled order totals
            </span>
          </div>
        </div>

        <div className={STAT_CARD}>
          <div className={STAT_BODY}>
            <span className={STAT_VALUE}>{rs(data.totalSettledCash)}</span>
            <span className={STAT_LABEL}>Settled this shift</span>
            <span className={cn(STAT_FOOT, "text-muted-foreground")}>
              {data.settlements.length} settlement
              {data.settlements.length === 1 ? "" : "s"}
            </span>
          </div>
        </div>

        <div className={STAT_CARD}>
          <div className={STAT_BODY}>
            <span className={STAT_VALUE}>{formatVariance(data.totalVariance)}</span>
            <span className={STAT_LABEL}>Net variance</span>
            <span
              className={cn(
                STAT_FOOT,
                data.totalVariance === 0
                  ? STAT_TONE.good
                  : data.totalVariance < 0
                    ? STAT_TONE.bad
                    : STAT_TONE.warn,
              )}
            >
              {data.totalVariance === 0
                ? "Balanced to the rupee"
                : data.totalVariance < 0
                  ? "Short (posted cash-out)"
                  : "Excess (posted cash-in)"}
            </span>
          </div>
        </div>
      </div>

      {/* Per-rider cards */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Riders
        </h2>

        {data.riders.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[23px] bg-white px-6 py-12 text-center ring-1 ring-[#ece8e4] dark:bg-card dark:ring-white/[0.07]">
            <span className="grid size-12 place-items-center rounded-full bg-[#fff4ec] text-[#e2541b] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
              <Banknote className="size-6" />
            </span>
            <p className="mt-3 text-base font-semibold">No riders with COD activity</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              Delivered cash-on-delivery orders assigned to active riders appear here ready for end-of-run settlement.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {data.riders.map((rider) => {
              const expanded = Boolean(expandedRiders[rider.riderId]);
              const canSettle = isOpenShiftActive && rider.unsettledCount > 0;
              return (
                <div
                  key={rider.riderId}
                  className="overflow-hidden rounded-[23px] bg-white ring-1 ring-[#ece8e4] shadow-[0_1px_2px_rgba(28,25,23,0.03),0_10px_28px_-22px_rgba(28,25,23,0.22)] dark:bg-card dark:shadow-none dark:ring-white/[0.07]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold">{rider.riderName}</h3>
                        <Badge variant="outline" className="tabular-nums">
                          {rider.riderEmpId}
                        </Badge>
                        {rider.unsettledCount > 0 && (
                          <span className="rounded-full bg-[#fff4ec] px-2.5 py-0.5 text-xs font-medium text-[#c2410c] tabular-nums dark:bg-[#f26b2a]/20 dark:text-[#ff8a4c]">
                            {rider.unsettledCount} unsettled
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                        {rider.riderPhone || "No phone"} · Settled this shift:{" "}
                        {rs(rider.settledCash)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="text-right">
                        <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                          Cash due
                        </p>
                        <p className="text-xl font-bold tabular-nums">
                          {rs(rider.expectedCash)}
                        </p>
                      </div>

                      {rider.unsettledCount > 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => toggleExpand(rider.riderId)}
                          className="min-h-11 rounded-full px-3.5 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                        >
                          <span>{expanded ? "Hide" : "Orders"}</span>
                          {expanded ? (
                            <ChevronUp className="size-4" />
                          ) : (
                            <ChevronDown className="size-4" />
                          )}
                        </Button>
                      )}

                      <Button
                        type="button"
                        disabled={!canSettle}
                        onClick={() => openSettleDialog(rider)}
                        className="min-h-11 rounded-full bg-[#e2541b] px-5 text-white hover:bg-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                      >
                        <Banknote className="size-4" />
                        <span>Settle COD</span>
                      </Button>
                    </div>
                  </div>

                  {expanded && rider.unsettledOrders.length > 0 && (
                    <div className="overflow-x-auto border-t border-[#f3f0ed] bg-[#faf9f7]/50 dark:border-white/[0.06] dark:bg-white/[0.02]">
                      <table className="data-table w-full min-w-[640px] border-collapse">
                        <thead>
                          <tr>
                            <th>Bill</th>
                            <th>Customer</th>
                            <th>Zone</th>
                            <th>Delivered</th>
                            <th>Doorstep COD</th>
                            <th>Order total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rider.unsettledOrders.map((o) => (
                            <tr key={o.id}>
                              <td className="font-semibold tabular-nums">#{o.billNo}</td>
                              <td>{o.customerName || "—"}</td>
                              <td className="text-muted-foreground">{o.zoneName ?? "—"}</td>
                              <td className="tabular-nums text-muted-foreground">
                                {formatTime(o.deliveredAt)}
                              </td>
                              <td className="tabular-nums text-muted-foreground">
                                {o.codCollected !== null ? rs(o.codCollected) : "—"}
                              </td>
                              <td className="font-semibold tabular-nums">{rs(o.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Settlement history for selected shift */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-[0.04em] text-muted-foreground uppercase">
          Settlements in this shift
        </h2>

        <div className="overflow-hidden rounded-[23px] bg-white ring-1 ring-[#ece8e4] shadow-[0_1px_2px_rgba(28,25,23,0.03),0_10px_28px_-22px_rgba(28,25,23,0.22)] dark:bg-card dark:shadow-none dark:ring-white/[0.07]">
          {data.settlements.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              No rider COD settlements recorded in this shift yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table w-full min-w-[780px] border-collapse">
                <thead>
                  <tr>
                    <th>Rider</th>
                    <th>Orders</th>
                    <th>Expected</th>
                    <th>Submitted</th>
                    <th>Variance</th>
                    <th>Settled by</th>
                    <th>Time</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {data.settlements.map((s) => (
                    <tr key={s.id}>
                      <td className="font-medium">{s.riderName ?? "Unknown rider"}</td>
                      <td className="tabular-nums">{s.orderCount}</td>
                      <td className="tabular-nums">{rs(s.expectedCash)}</td>
                      <td className="font-semibold tabular-nums">{rs(s.submittedCash)}</td>
                      <td>
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <span
                            className={cn(
                              "font-semibold tabular-nums",
                              s.variance === 0
                                ? "text-[#15803d] dark:text-[#4ade80]"
                                : s.variance < 0
                                  ? "text-destructive"
                                  : "text-[#b45309] dark:text-[#fcd34d]",
                            )}
                          >
                            {formatVariance(s.variance)}
                          </span>
                          {s.cashDrawerMoveId && (
                            <span className="text-[10.5px] text-muted-foreground">
                              {s.variance < 0 ? "Cash-out posted" : "Cash-in posted"}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="text-muted-foreground">{s.settledByName ?? "—"}</td>
                      <td className="tabular-nums text-muted-foreground">
                        {formatTime(s.settledAt)}
                      </td>
                      <td className="max-w-[200px] truncate text-muted-foreground">
                        {s.note || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Settle Rider COD Dialog */}
      <Dialog
        open={Boolean(settlingRider)}
        onOpenChange={(open) => {
          if (!open) setSettlingRider(null);
        }}
      >
        <DialogContent className="sm:max-w-lg rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle>
              Settle COD cash · {settlingRider?.riderName ?? ""}
            </DialogTitle>
            <DialogDescription>
              Closes {settlingRider?.unsettledCount ?? 0} delivered COD order
              {settlingRider?.unsettledCount === 1 ? "" : "s"} as Cash into the open shift.
              Any shortage or excess automatically posts a drawer adjustment so shift cash reconciles rupee-for-rupee.
            </DialogDescription>
          </DialogHeader>

          {settlingRider && (
            <form onSubmit={handleSettleSubmit} className="space-y-4">
              <div className="max-h-40 overflow-y-auto rounded-xl border bg-[#faf9f7] px-3 py-2 text-xs dark:bg-white/[0.03]">
                {settlingRider.unsettledOrders.map((o) => (
                  <div
                    key={o.id}
                    className="flex items-center justify-between gap-2 py-1.5 border-b last:border-b-0 border-[#ece8e4] dark:border-white/[0.06]"
                  >
                    <span>
                      <strong className="tabular-nums">#{o.billNo}</strong>{" "}
                      <span className="text-muted-foreground">
                        {o.customerName || "Customer"}
                        {o.zoneName ? ` · ${o.zoneName}` : ""}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums">{rs(o.total)}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-xl border px-4 py-3">
                <span className="text-sm text-muted-foreground">Expected cash</span>
                <span className="text-lg font-bold tabular-nums">
                  {rs(settlingRider.expectedCash)}
                </span>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cod-submitted-cash">Actual cash handed in (Rs)</Label>
                <Input
                  id="cod-submitted-cash"
                  inputMode="numeric"
                  value={submittedInput}
                  onChange={(e) => setSubmittedInput(cleanMoneyInput(e.target.value, 8))}
                  className="h-11 rounded-xl text-base font-semibold tabular-nums"
                  autoFocus
                />
              </div>

              <div
                className={cn(
                  "rounded-xl px-3.5 py-2.5 text-sm font-medium",
                  variancePreview === 0
                    ? "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]"
                    : variancePreview < 0
                      ? "bg-destructive/10 text-destructive"
                      : "bg-[#fef3c7] text-[#92400e] dark:bg-[#f59e0b]/20 dark:text-[#fcd34d]",
                )}
              >
                {variancePreview === 0
                  ? "Balanced — exact cash matches order totals."
                  : variancePreview < 0
                    ? `Short ${rs(Math.abs(variancePreview))} — records a cash-out drawer move ("Rider COD variance · ${settlingRider.riderName}").`
                    : `Excess ${rs(variancePreview)} — records a cash-in drawer move ("Rider COD variance · ${settlingRider.riderName}").`}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cod-note">Note (optional)</Label>
                <Textarea
                  id="cod-note"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="e.g. Short Rs 100 — rider to clear tomorrow"
                  rows={2}
                  maxLength={240}
                  className="rounded-xl"
                />
              </div>

              {dialogError && (
                <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {dialogError}
                </p>
              )}

              <DialogFooter className="-mx-6 -mb-6 rounded-b-2xl px-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSettlingRider(null)}
                  className="min-h-11 rounded-full px-5"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={settleMutation.isPending}
                  className="min-h-11 rounded-full bg-[#e2541b] px-5 text-white hover:bg-[#c2410c]"
                >
                  {settleMutation.isPending ? "Settling…" : "Confirm settlement"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
