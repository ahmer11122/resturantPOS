"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  Bike,
  CheckCircle2,
  ChefHat,
  Clock,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  UserPlus,
  XCircle,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { apiGet, apiPost } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import type { DispatchStatus } from "@/lib/validators/delivery";
import type {
  DeliveryBoardDto,
  DeliveryBoardOrderDto,
  DeliveryRiderDto,
  KitchenReadinessStatus,
} from "@/server/services/delivery";
import {
  STAT_BODY,
  STAT_CARD,
  STAT_CARD_BUTTON,
  STAT_CARD_ON,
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

type StatusFilter = "all" | "pending" | "active" | "delivered" | "failed";
type SourceFilter = "all" | "delivery" | "foodpanda";

type ActionDialog =
  | { kind: "none" }
  | { kind: "assign"; order: DeliveryBoardOrderDto }
  | { kind: "deliver"; order: DeliveryBoardOrderDto }
  | { kind: "fail"; order: DeliveryBoardOrderDto };

const DISPATCH_META: Record<
  DispatchStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Waiting dispatch",
    className:
      "bg-[#fff4ec] text-[#c2410c] dark:bg-[#f26b2a]/20 dark:text-[#ff8a4c]",
  },
  assigned: {
    label: "Assigned",
    className:
      "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#3b82f6]/20 dark:text-[#93c5fd]",
  },
  out_for_delivery: {
    label: "Out for delivery",
    className:
      "bg-[#fef3c7] text-[#92400e] dark:bg-[#f59e0b]/20 dark:text-[#fcd34d]",
  },
  delivered: {
    label: "Delivered",
    className:
      "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/20 dark:text-[#4ade80]",
  },
  failed: {
    label: "Failed",
    className: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  },
};

const KITCHEN_META: Record<
  KitchenReadinessStatus,
  { label: string; className: string }
> = {
  none: {
    label: "No KOT",
    className: "border-border text-muted-foreground",
  },
  new: {
    label: "Kitchen new",
    className: "bg-[#fef3c7] text-[#92400e] dark:bg-[#f59e0b]/20 dark:text-[#fcd34d]",
  },
  preparing: {
    label: "Preparing",
    className: "bg-[#eff6ff] text-[#1d4ed8] dark:bg-[#3b82f6]/20 dark:text-[#93c5fd]",
  },
  ready: {
    label: "Kitchen ready",
    className: "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/20 dark:text-[#4ade80]",
  },
  handed: {
    label: "Handed",
    className: "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/20 dark:text-[#4ade80]",
  },
  served: {
    label: "Served",
    className: "bg-[#ecfdf5] text-[#15803d] dark:bg-[#16a34a]/20 dark:text-[#4ade80]",
  },
};

function formatClockTime(epochMs: number | null): string {
  if (!epochMs) return "—";
  return new Date(epochMs).toLocaleTimeString("en-PK", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatElapsed(openedAt: number, nowMs: number | null): string {
  if (nowMs === null) return "—";
  const mins = Math.max(0, Math.floor((nowMs - openedAt) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}

export function DispatchBoard({ canManageOrders }: { canManageOrders: boolean }) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<ActionDialog>({ kind: "none" });
  const [selectedRiderId, setSelectedRiderId] = useState("");
  const [codInput, setCodInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    const initial = setTimeout(() => setNowMs(Date.now()), 0);
    const interval = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, []);

  const boardQuery = useQuery({
    queryKey: ["delivery", "board"],
    queryFn: ({ signal }) => apiGet<DeliveryBoardDto>("/api/delivery/orders", { signal }),
  });

  const dispatchMutation = useMutation({
    mutationFn: ({
      orderId,
      body,
    }: {
      orderId: string;
      body: {
        status: "assigned" | "out_for_delivery" | "delivered" | "failed";
        riderId?: string;
        codCollected?: number | null;
        reason?: string;
        note?: string;
      };
    }) =>
      apiPost<{ order: DeliveryBoardOrderDto }>(
        `/api/delivery/orders/${orderId}/dispatch`,
        body,
      ),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["delivery"] });
      void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
      void queryClient.invalidateQueries({ queryKey: ["bills"] });
      setDialog({ kind: "none" });
      setDialogError(null);
      setNoteInput("");
      const label = DISPATCH_META[res.order.dispatchStatus].label;
      toast.success(`Order #${res.order.billNo} · ${label}`);
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Could not update dispatch status";
      setDialogError(msg);
      toast.error(msg);
    },
  });

  if (boardQuery.isLoading) {
    return (
      <div className="space-y-5">
        <div className={STAT_GRID}>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[140px] rounded-[23px]" />
          ))}
        </div>
        <Skeleton className="h-11 w-full max-w-md rounded-full" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-60 rounded-[23px]" />
          ))}
        </div>
      </div>
    );
  }

  if (boardQuery.isError) {
    return (
      <div className="flex flex-col items-center justify-center rounded-[23px] border border-[#ece8e4] bg-white px-6 py-14 text-center dark:border-white/[0.08] dark:bg-card">
        <AlertCircle className="size-8 text-destructive" />
        <h2 className="mt-3 text-base font-semibold">Could not load delivery board</h2>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          {boardQuery.error instanceof Error
            ? boardQuery.error.message
            : "Check your network connection and retry."}
        </p>
        <Button
          type="button"
          onClick={() => void boardQuery.refetch()}
          className="mt-5 min-h-11 rounded-full px-5 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
        >
          <RefreshCw className="size-4" />
          Retry
        </Button>
      </div>
    );
  }

  const board = boardQuery.data!;
  const liveOrders = board.orders.filter(
    (o) => o.status !== "cancelled" && o.status !== "voided",
  );
  const pendingCount = liveOrders.filter((o) => o.dispatchStatus === "pending").length;
  const activeCount = liveOrders.filter(
    (o) =>
      o.dispatchStatus === "assigned" || o.dispatchStatus === "out_for_delivery",
  ).length;
  const deliveredCount = liveOrders.filter(
    (o) => o.dispatchStatus === "delivered",
  ).length;
  const failedCount = liveOrders.filter((o) => o.dispatchStatus === "failed").length;
  const unsettledCodCount = liveOrders.filter(
    (o) =>
      o.dispatchStatus === "delivered" &&
      o.codExpected > 0 &&
      o.riderSettlementId === null &&
      (o.status === "open" || o.status === "parked"),
  ).length;

  const q = search.trim().toLowerCase();
  const filtered = board.orders.filter((order) => {
    if (sourceFilter !== "all" && order.serviceType !== sourceFilter) return false;
    if (statusFilter === "pending" && order.dispatchStatus !== "pending") return false;
    if (
      statusFilter === "active" &&
      order.dispatchStatus !== "assigned" &&
      order.dispatchStatus !== "out_for_delivery"
    ) {
      return false;
    }
    if (statusFilter === "delivered" && order.dispatchStatus !== "delivered") return false;
    if (statusFilter === "failed" && order.dispatchStatus !== "failed") return false;

    if (!q) return true;
    return (
      String(order.billNo).includes(q) ||
      order.customerName.toLowerCase().includes(q) ||
      order.deliveryPhone.replace(/\s+/g, "").includes(q.replace(/\s+/g, "")) ||
      order.deliveryAddress.toLowerCase().includes(q) ||
      (order.zoneName ?? "").toLowerCase().includes(q) ||
      (order.riderName ?? "").toLowerCase().includes(q)
    );
  });

  const openAssign = (order: DeliveryBoardOrderDto) => {
    setSelectedRiderId(order.riderId ?? board.riders[0]?.id ?? "");
    setNoteInput("");
    setDialogError(null);
    setDialog({ kind: "assign", order });
  };

  const openDeliver = (order: DeliveryBoardOrderDto) => {
    const suggested = order.codCollected ?? (order.codExpected > 0 ? order.codExpected : 0);
    setCodInput(order.codExpected > 0 ? String(suggested) : "");
    setNoteInput("");
    setDialogError(null);
    setDialog({ kind: "deliver", order });
  };

  const openFail = (order: DeliveryBoardOrderDto) => {
    setNoteInput("");
    setDialogError(null);
    setDialog({ kind: "fail", order });
  };

  const submitAssign = (e: React.FormEvent) => {
    e.preventDefault();
    if (dialog.kind !== "assign") return;
    if (!selectedRiderId) {
      setDialogError("Select an active rider to assign this order.");
      return;
    }
    dispatchMutation.mutate({
      orderId: dialog.order.id,
      body: {
        status: "assigned",
        riderId: selectedRiderId,
        note: noteInput.trim() || undefined,
      },
    });
  };

  const submitDeliver = (e: React.FormEvent) => {
    e.preventDefault();
    if (dialog.kind !== "deliver") return;
    const isCod = dialog.order.codExpected > 0;
    const codCollected = isCod
      ? parseMoney(codInput)
      : codInput.trim()
        ? parseMoney(codInput)
        : undefined;
    dispatchMutation.mutate({
      orderId: dialog.order.id,
      body: {
        status: "delivered",
        codCollected,
        note: noteInput.trim() || undefined,
      },
    });
  };

  const submitFail = (e: React.FormEvent) => {
    e.preventDefault();
    if (dialog.kind !== "fail") return;
    const reason = noteInput.trim();
    if (!reason) {
      setDialogError("Enter a reason explaining why the delivery failed.");
      return;
    }
    dispatchMutation.mutate({
      orderId: dialog.order.id,
      body: {
        status: "failed",
        reason,
      },
    });
  };

  const toggleFilter = (next: StatusFilter) => {
    setStatusFilter((prev) => (prev === next ? "all" : next));
  };

  const statCards: Array<{
    id: StatusFilter;
    label: string;
    value: number;
    foot: string;
    tone?: keyof typeof STAT_TONE;
  }> = [
    {
      id: "pending",
      label: "Waiting dispatch",
      value: pendingCount,
      foot: pendingCount > 0 ? "Needs rider assignment" : "All caught up",
      tone: pendingCount > 0 ? "warn" : "good",
    },
    {
      id: "active",
      label: "With riders",
      value: activeCount,
      foot: `${board.riders.length} active rider${board.riders.length === 1 ? "" : "s"}`,
    },
    {
      id: "delivered",
      label: "Delivered today",
      value: deliveredCount,
      foot:
        unsettledCodCount > 0
          ? `${unsettledCodCount} awaiting COD settlement`
          : `Business day ${board.businessDate}`,
      tone: unsettledCodCount > 0 ? "warn" : "good",
    },
    {
      id: "failed",
      label: "Failed / issues",
      value: failedCount,
      foot: failedCount > 0 ? "Review and reassign" : "Zero issues today",
      tone: failedCount > 0 ? "bad" : "good",
    },
  ];

  return (
    <div className="space-y-5">
      <div className={STAT_GRID}>
        {statCards.map((card) => {
          const active = statusFilter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => toggleFilter(card.id)}
              aria-pressed={active}
              className={cn(
                STAT_CARD,
                STAT_CARD_BUTTON,
                "w-full",
                active && STAT_CARD_ON,
              )}
            >
              <div className={STAT_BODY}>
                <span className={STAT_VALUE}>{card.value}</span>
                <span className={STAT_LABEL}>{card.label}</span>
                <span
                  className={cn(
                    STAT_FOOT,
                    card.tone ? STAT_TONE[card.tone] : "text-muted-foreground",
                  )}
                >
                  {card.foot}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {canManageOrders && board.riders.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f6dccb] bg-[#fff8f3] px-4 py-3 text-sm text-[#7c2d12] dark:border-[#f26b2a]/30 dark:bg-[#f26b2a]/10 dark:text-[#fdba74]">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="size-4 shrink-0" />
            <span>
              No active riders are configured yet. Add staff members with the{" "}
              <strong className="font-semibold">Rider</strong> role to dispatch orders.
            </span>
          </div>
          <Link
            href="/staff"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white px-4 font-medium text-[#c2410c] ring-1 ring-[#f2c3a5] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#fff1e8] active:scale-[0.97] dark:bg-card dark:text-[#ff8a4c] dark:ring-[#f26b2a]/30"
          >
            <UserPlus className="size-4" />
            Manage staff
          </Link>
        </div>
      ) : (
        board.riders.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              Active riders
            </span>
            {board.riders.map((rider: DeliveryRiderDto) => (
              <span
                key={rider.id}
                className="inline-flex min-h-9 items-center gap-2 rounded-full border border-[#ece8e4] bg-white px-3.5 text-xs font-medium dark:border-white/[0.08] dark:bg-card"
              >
                <span className="size-2 rounded-full bg-[#16a34a]" aria-hidden />
                <span>{rider.name}</span>
                <span className="rounded-full bg-[#faf9f7] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground dark:bg-white/[0.06]">
                  {rider.activeCount}
                </span>
              </span>
            ))}
          </div>
        )
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className={cn(SEARCH_FIELD, "min-h-11 w-full sm:w-80")}>
          <Search className={SEARCH_FIELD_ICON} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bill #, customer, phone, zone…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>

        <div className="flex flex-wrap items-center gap-2">
          {(["all", "delivery", "foodpanda"] as const).map((src) => {
            const active = sourceFilter === src;
            return (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                aria-pressed={active}
                className={cn(
                  "min-h-11 rounded-full border px-4 text-sm font-medium transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                  active
                    ? "border-[#e2541b] bg-[#fff4ec] text-[#c2410c] dark:border-[#f26b2a] dark:bg-[#f26b2a]/20 dark:text-[#ff8a4c]"
                    : "border-[#ece8e4] bg-white text-muted-foreground hover:text-foreground dark:border-white/[0.08] dark:bg-card",
                )}
              >
                {src === "all" ? "All sources" : src === "delivery" ? "Delivery" : "Foodpanda"}
              </button>
            );
          })}
          {statusFilter !== "all" && (
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className="min-h-11 rounded-full px-3 text-sm font-medium text-muted-foreground transition-[color,transform] duration-150 ease-[var(--ease-out)] hover:text-foreground active:scale-[0.97]"
            >
              Clear filter
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[23px] bg-white px-6 py-16 text-center ring-1 ring-[#ece8e4] shadow-[0_1px_2px_rgba(28,25,23,0.03),0_10px_28px_-22px_rgba(28,25,23,0.22)] dark:bg-card dark:shadow-none dark:ring-white/[0.07]">
          <span className="grid size-12 place-items-center rounded-full bg-[#fff4ec] text-[#e2541b] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
            <Bike className="size-6" />
          </span>
          <h2 className="mt-3 text-base font-semibold">
            {board.orders.length === 0 ? "No delivery orders yet" : "No matching orders"}
          </h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            {board.orders.length === 0
              ? `Delivery and Foodpanda orders for business day ${board.businessDate} appear here as soon as they are created at the POS.`
              : "Adjust your search or status filter to view other delivery orders."}
          </p>
          {board.orders.length === 0 && canManageOrders && (
            <Link
              href="/pos"
              className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-[#e2541b] px-5 text-sm font-medium text-white transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#c2410c] active:scale-[0.97]"
            >
              Open POS terminal
            </Link>
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((order) => {
            const dispatchMeta = DISPATCH_META[order.dispatchStatus];
            const kitchenMeta = KITCHEN_META[order.kitchenStatus];
            const isTerminal = order.status === "cancelled" || order.status === "voided";
            const isSettled = order.riderSettlementId !== null;
            const awaitingCod =
              !isTerminal &&
              order.dispatchStatus === "delivered" &&
              order.codExpected > 0 &&
              !isSettled &&
              (order.status === "open" || order.status === "parked");

            return (
              <article
                key={order.id}
                className={cn(
                  "flex flex-col rounded-[23px] bg-white p-5 ring-1 ring-[#ece8e4] shadow-[0_1px_2px_rgba(28,25,23,0.03),0_10px_28px_-22px_rgba(28,25,23,0.22)] transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] dark:bg-card dark:shadow-none dark:ring-white/[0.07]",
                  order.dispatchStatus === "failed" && "ring-destructive/40",
                  order.kitchenReady &&
                    order.dispatchStatus === "pending" &&
                    "ring-[#16a34a]/40",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-lg font-bold tracking-[-0.02em] tabular-nums">
                        #{order.billNo}
                      </span>
                      <Badge variant="outline" className="capitalize">
                        {order.serviceType}
                      </Badge>
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
                          dispatchMeta.className,
                        )}
                      >
                        {dispatchMeta.label}
                      </span>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                      <Clock className="size-3.5" />
                      <span>{formatElapsed(order.openedAt, nowMs)}</span>
                      <span>·</span>
                      <span>{formatClockTime(order.openedAt)}</span>
                      {order.itemCount > 0 && (
                        <>
                          <span>·</span>
                          <span>
                            {order.itemCount} item{order.itemCount === 1 ? "" : "s"}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-base font-semibold tabular-nums">{rs(order.total)}</p>
                    {order.codExpected > 0 ? (
                      <p className="text-xs font-medium text-[#c2410c] tabular-nums dark:text-[#ff8a4c]">
                        {isSettled ? "COD settled" : `COD ${rs(order.codExpected)}`}
                      </p>
                    ) : order.prepaid || order.status === "closed" ? (
                      <p className="text-xs font-medium text-[#15803d] dark:text-[#4ade80]">
                        Prepaid / Paid
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="mt-3.5 space-y-1.5 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {order.customerName || "Walk-in delivery"}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full border border-transparent px-2 py-0.5 text-[11px] font-medium",
                        kitchenMeta.className,
                      )}
                    >
                      <ChefHat className="size-3" />
                      {kitchenMeta.label}
                      {order.ticketCount > 0 && (
                        <span className="tabular-nums">
                          {order.readyTicketCount}/{order.ticketCount}
                        </span>
                      )}
                    </span>
                  </div>

                  {order.deliveryPhone && (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
                      <Phone className="size-3.5 shrink-0" />
                      <span>{order.deliveryPhone}</span>
                    </p>
                  )}

                  {(order.zoneName || order.deliveryAddress) && (
                    <p className="flex items-start gap-2 text-xs text-muted-foreground">
                      <MapPin className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        {order.zoneName && (
                          <strong className="font-medium text-foreground">
                            {order.zoneName}
                            {order.deliveryAddress ? " · " : ""}
                          </strong>
                        )}
                        {order.deliveryAddress}
                      </span>
                    </p>
                  )}

                  {order.deliveryNotes && (
                    <p className="rounded-xl bg-[#faf9f7] px-3 py-2 text-xs text-[#57534e] dark:bg-white/[0.04] dark:text-white/70">
                      {order.deliveryNotes}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#f3f0ed] pt-3 text-xs text-muted-foreground dark:border-white/[0.06]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <Bike className="size-3.5 text-[#e2541b] dark:text-[#ff8a4c]" />
                    {order.riderName ?? "Unassigned"}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums">
                    {order.assignedAt && <span>Asgn {formatClockTime(order.assignedAt)}</span>}
                    {order.dispatchedAt && <span>Out {formatClockTime(order.dispatchedAt)}</span>}
                    {order.deliveredAt && <span>Del {formatClockTime(order.deliveredAt)}</span>}
                  </div>
                </div>

                {isTerminal ? (
                  <div className="mt-3 rounded-xl bg-muted px-3 py-2 text-center text-xs font-medium capitalize text-muted-foreground">
                    Order {order.status}
                  </div>
                ) : isSettled ? (
                  <div className="mt-3 flex items-center justify-center gap-1.5 rounded-xl bg-[#ecfdf5] px-3 py-2 text-xs font-medium text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#4ade80]">
                    <CheckCircle2 className="size-3.5" />
                    Settled in rider COD
                  </div>
                ) : awaitingCod ? (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[#fff8f3] px-3 py-2 text-xs font-medium text-[#c2410c] dark:bg-[#f26b2a]/15 dark:text-[#ff8a4c]">
                    <span>Awaiting COD settlement</span>
                    <span className="tabular-nums">
                      Collected {rs(order.codCollected ?? order.codExpected)}
                    </span>
                  </div>
                ) : null}

                {!isTerminal && !isSettled && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {canManageOrders &&
                      (order.dispatchStatus === "pending" ||
                        order.dispatchStatus === "failed") && (
                        <Button
                          type="button"
                          onClick={() => openAssign(order)}
                          disabled={dispatchMutation.isPending}
                          className="min-h-11 flex-1 rounded-full bg-[#e2541b] text-white hover:bg-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                        >
                          <UserPlus className="size-4" />
                          <span>
                            {order.dispatchStatus === "failed"
                              ? "Reassign rider"
                              : "Assign rider"}
                          </span>
                        </Button>
                      )}

                    {order.dispatchStatus === "assigned" && (
                      <>
                        <Button
                          type="button"
                          disabled={dispatchMutation.isPending}
                          onClick={() =>
                            dispatchMutation.mutate({
                              orderId: order.id,
                              body: { status: "out_for_delivery" },
                            })
                          }
                          className="min-h-11 flex-1 rounded-full bg-[#e2541b] text-white hover:bg-[#c2410c] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                        >
                          <Navigation className="size-4" />
                          <span>Out for delivery</span>
                        </Button>
                        {canManageOrders && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={dispatchMutation.isPending}
                            onClick={() => openAssign(order)}
                            className="min-h-11 rounded-full px-4 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                          >
                            Change
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={dispatchMutation.isPending}
                          onClick={() => openFail(order)}
                          aria-label={`Mark order #${order.billNo} failed`}
                          className="min-h-11 rounded-full px-3.5 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                        >
                          <XCircle className="size-4" />
                        </Button>
                      </>
                    )}

                    {order.dispatchStatus === "out_for_delivery" && (
                      <>
                        <Button
                          type="button"
                          disabled={dispatchMutation.isPending}
                          onClick={() => openDeliver(order)}
                          className="min-h-11 flex-1 rounded-full bg-[#15803d] text-white hover:bg-[#166534] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                        >
                          <CheckCircle2 className="size-4" />
                          <span>Mark delivered</span>
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={dispatchMutation.isPending}
                          onClick={() => openFail(order)}
                          className="min-h-11 rounded-full px-4 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                        >
                          <XCircle className="size-4" />
                          <span>Failed</span>
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Assign Rider Dialog */}
      <Dialog
        open={dialog.kind === "assign"}
        onOpenChange={(open) => {
          if (!open) setDialog({ kind: "none" });
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle>
              Assign rider {dialog.kind === "assign" ? `· #${dialog.order.billNo}` : ""}
            </DialogTitle>
            <DialogDescription>
              Select an active rider from Staff to hand off this delivery order.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submitAssign} className="space-y-4">
            {board.riders.length === 0 ? (
              <div className="rounded-xl bg-[#fff8f3] p-4 text-sm text-[#7c2d12] dark:bg-[#f26b2a]/10 dark:text-[#fdba74]">
                No active riders found. Add a staff member with role{" "}
                <strong>Rider</strong> in{" "}
                <Link href="/staff" className="font-semibold underline">
                  Staff
                </Link>{" "}
                first.
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="dispatch-rider">Rider</Label>
                <Select value={selectedRiderId} onValueChange={setSelectedRiderId}>
                  <SelectTrigger id="dispatch-rider" className="h-11 w-full rounded-xl">
                    <SelectValue placeholder="Choose rider" />
                  </SelectTrigger>
                  <SelectContent>
                    {board.riders.map((rider) => (
                      <SelectItem key={rider.id} value={rider.id} className="min-h-10">
                        <span className="flex w-full items-center justify-between gap-3">
                          <span>{rider.name}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {rider.activeCount} active
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="dispatch-assign-note">Handoff note (optional)</Label>
              <Textarea
                id="dispatch-assign-note"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="e.g. Gate code, change for Rs 5,000…"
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
                onClick={() => setDialog({ kind: "none" })}
                className="min-h-11 rounded-full px-5"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={dispatchMutation.isPending || board.riders.length === 0}
                className="min-h-11 rounded-full bg-[#e2541b] px-5 text-white hover:bg-[#c2410c]"
              >
                {dispatchMutation.isPending ? "Assigning…" : "Assign rider"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Mark Delivered Dialog */}
      <Dialog
        open={dialog.kind === "deliver"}
        onOpenChange={(open) => {
          if (!open) setDialog({ kind: "none" });
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle>
              Mark delivered {dialog.kind === "deliver" ? `· #${dialog.order.billNo}` : ""}
            </DialogTitle>
            <DialogDescription>
              Confirm doorstep delivery timestamp
              {dialog.kind === "deliver" && dialog.order.codExpected > 0
                ? " and cash collected by the rider."
                : "."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submitDeliver} className="space-y-4">
            {dialog.kind === "deliver" && dialog.order.codExpected > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <Label htmlFor="dispatch-cod-collected">COD cash collected (Rs)</Label>
                  <span className="tabular-nums">
                    Expected {rs(dialog.order.codExpected)}
                  </span>
                </div>
                <Input
                  id="dispatch-cod-collected"
                  inputMode="numeric"
                  value={codInput}
                  onChange={(e) => setCodInput(cleanMoneyInput(e.target.value, 7))}
                  className="h-11 rounded-xl tabular-nums"
                  autoFocus
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="dispatch-deliver-note">Delivery note (optional)</Label>
              <Textarea
                id="dispatch-deliver-note"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="e.g. Left with security guard"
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
                onClick={() => setDialog({ kind: "none" })}
                className="min-h-11 rounded-full px-5"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={dispatchMutation.isPending}
                className="min-h-11 rounded-full bg-[#15803d] px-5 text-white hover:bg-[#166534]"
              >
                {dispatchMutation.isPending ? "Saving…" : "Confirm delivered"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Mark Failed Dialog */}
      <Dialog
        open={dialog.kind === "fail"}
        onOpenChange={(open) => {
          if (!open) setDialog({ kind: "none" });
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle>
              Delivery failed {dialog.kind === "fail" ? `· #${dialog.order.billNo}` : ""}
            </DialogTitle>
            <DialogDescription>
              Record why this delivery could not be completed. The order stays open so you can reassign or cancel it.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submitFail} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="dispatch-fail-reason">Reason</Label>
              <Textarea
                id="dispatch-fail-reason"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="e.g. Customer unreachable, wrong address, refused order…"
                rows={3}
                maxLength={240}
                className="rounded-xl"
                autoFocus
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
                onClick={() => setDialog({ kind: "none" })}
                className="min-h-11 rounded-full px-5"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={dispatchMutation.isPending}
                className="min-h-11 rounded-full px-5"
              >
                {dispatchMutation.isPending ? "Saving…" : "Mark failed"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
