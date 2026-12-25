"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import {
  Bike,
  Check,
  ChefHat,
  ChevronDown,
  Ellipsis,
  Lock,
  Minus,
  Pause,
  Percent,
  Play,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  UsersRound,
  UtensilsCrossed,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePos, computeTotals, payWhenOf, type OrderType } from "@/components/pos/pos-store";
import { orderLabel, useOrderActions, validateOrder } from "@/components/pos/use-order-actions";
import { CustomerPicker, type CustomerPickerItem } from "@/components/customers/customer-picker";
import { PaymentModal } from "./payment-modal";
import { useTables } from "@/components/tables/tables-store";
import { useMenu } from "@/components/menu/menu-store";
import { KIND_OF, orderCode, useSettings } from "@/lib/use-settings";
import { approveIf, askManagerToken } from "@/components/manager-approval";
import { apiGet, apiPatch, ApiClientError } from "@/lib/api-client";
import { useSession } from "@/lib/session";
import { rs2 } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DishImage } from "./dish-image";
import { CancelOrderDialog, useCancelTarget } from "./cancel-order-dialog";

/* Flat warm neutrals: ink, two greys, one hairline, one tray. Orange only on the main button. */
const INK = "text-[#231d19] dark:text-foreground";
const SOFT = "text-[#76695f] dark:text-muted-foreground";
const FAINT = "text-[#a89c92] dark:text-muted-foreground/80";
const LINE = "border-[#ebe5df] dark:border-white/[0.08]";
const TRAY = "bg-[#f3efeb] dark:bg-white/[0.05]";

const TYPES: { id: OrderType; label: string; icon: typeof Bike }[] = [
  { id: "dine-in", label: "Dine in", icon: UtensilsCrossed },
  { id: "takeaway", label: "Takeaway", icon: ShoppingBag },
  { id: "delivery", label: "Delivery", icon: Bike },
];

const STATUS_DOT = { available: "bg-green-500", occupied: "bg-[#f26b2a]", billing: "bg-amber-500", reserved: "bg-sky-500", cleaning: "bg-stone-400" } as const;

const field = cn(
  "h-11 w-full rounded-lg border bg-white px-3 text-[13px] outline-none transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)] placeholder:text-[#a89c92] focus:border-[#e8590c]/50 focus:ring-3 focus:ring-[#e8590c]/10 dark:bg-white/[0.03]",
  INK,
  LINE,
);

const iconBtn = cn("grid size-9 place-items-center rounded-lg border transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#f6f2ee] hover:text-foreground active:scale-[0.97] dark:hover:bg-white/5", LINE, SOFT);

function Step({ onClick, disabled, label, children }: { onClick: () => void; disabled?: boolean; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn("grid size-8 place-items-center rounded-md border bg-white transition-[color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#d9cfc6] hover:text-foreground active:scale-[0.95] disabled:opacity-35 dark:bg-transparent dark:hover:border-white/25", LINE, SOFT)}
    >
      {children}
    </button>
  );
}

const PAY_WHEN = [
  { id: "after", label: "After meal" },
  { id: "before", label: "Before meal" },
] as const;

export function CartPanel({ className, onClose, flash = 0 }: { className?: string; onClose?: () => void; flash?: number }) {
  const payRef = useRef<HTMLButtonElement>(null);
  // after an item is added from the menu, bring the main button into view and give it a short pulse
  useEffect(() => {
    const btn = payRef.current;
    if (!flash || !btn) return;
    btn.scrollIntoView({ block: "nearest", behavior: "smooth" });
    btn.animate([{ boxShadow: "0 0 0 0 rgba(232,89,12,0.45)" }, { boxShadow: "0 0 0 8px rgba(232,89,12,0)" }], { duration: 900, iterations: 2, easing: "ease-out" });
  }, [flash]);
  const { state, dispatch, totals, awaitSync } = usePos();
  const { sendToKitchen, sendAndKeepOpen, hold, resumeOrder, cancelSent } = useOrderActions();
  const { tables, areas } = useTables();
  const { items: menu } = useMenu();
  const s = useSettings();
  const session = useSession();
  const queryClient = useQueryClient();
  const order = state.order;
  const isAuthed = Boolean(session && !session.locked);
  const code = orderCode(order.number, s);
  const metaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMetaRef = useRef<Record<string, unknown>>({});

  const zonesQuery = useQuery({
    queryKey: ["delivery", "zones", "active"],
    queryFn: ({ signal }) =>
      apiGet<{
        zones: Array<{
          id: string;
          name: string;
          fee: number;
          minOrder: number;
          freeAbove: number | null;
          etaMins: number;
          active: boolean;
        }>;
      }>("/api/delivery/zones?active=1", { signal }),
    enabled: isAuthed && order.type === "delivery",
    staleTime: 30_000,
  });
  const activeZones = useMemo(() => zonesQuery.data?.zones ?? [], [zonesQuery.data]);

  // Hydrate full deliveryZone pricing object when an open server order carries only `deliveryZoneId`
  useEffect(() => {
    if (order.type !== "delivery" || !order.deliveryZoneId) return;
    if (order.deliveryZone && order.deliveryZone.id === order.deliveryZoneId) return;
    const match = activeZones.find((z) => z.id === order.deliveryZoneId);
    if (match) {
      dispatch({
        type: "deliveryZone",
        value: {
          id: match.id,
          name: match.name,
          fee: match.fee,
          minOrder: match.minOrder,
          freeAbove: match.freeAbove,
        },
      });
    }
  }, [order.type, order.deliveryZoneId, order.deliveryZone, activeZones, dispatch]);

  useEffect(() => {
    return () => {
      if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
    };
  }, []);

  const syncOrderMeta = (
    patch: Record<string, unknown>,
    opts: { debounce?: boolean } = {},
  ) => {
    if (!isAuthed || !order.serverId || order.pendingSync) return;
    const serverId = order.serverId;
    const flush = (payload: Record<string, unknown>) => {
      if (Object.keys(payload).length === 0) return;
      void apiPatch(`/api/orders/${encodeURIComponent(serverId)}`, payload)
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
        })
        .catch((err) => {
          toast.error(err instanceof ApiClientError ? err.message : "Could not sync order update");
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        });
    };
    if (opts.debounce) {
      pendingMetaRef.current = { ...pendingMetaRef.current, ...patch };
      if (metaTimerRef.current) clearTimeout(metaTimerRef.current);
      metaTimerRef.current = setTimeout(() => {
        const merged = pendingMetaRef.current;
        pendingMetaRef.current = {};
        metaTimerRef.current = null;
        flush(merged);
      }, 450);
    } else {
      if (metaTimerRef.current) {
        clearTimeout(metaTimerRef.current);
        metaTimerRef.current = null;
      }
      const merged = { ...pendingMetaRef.current, ...patch };
      pendingMetaRef.current = {};
      flush(merged);
    }
  };

  const selectedCustomer: CustomerPickerItem | null = order.customer.id
    ? {
        id: order.customer.id,
        homeBranchId: session?.branchId ?? "",
        name: order.customer.name,
        phone: order.customer.phone,
        area: order.customer.address,
        address: order.customer.address,
        creditLimit: 0,
        creditBalance: 0,
        availableCredit: 0,
        loyaltyPoints: order.customer.loyaltyPoints ?? 0,
      }
    : null;

  const handleCustomerPick = (c: CustomerPickerItem | null) => {
    if (!c) {
      dispatch({
        type: "customer",
        value: { id: undefined, name: "", phone: "", address: "", loyaltyPoints: undefined },
      });
      syncOrderMeta({ customerId: null, customerName: "", deliveryPhone: "", deliveryAddress: "" });
      return;
    }
    const nextAddress = c.address?.trim() || c.area?.trim() || order.customer.address;
    dispatch({
      type: "customer",
      value: {
        id: c.id,
        name: c.name,
        phone: c.phone,
        address: nextAddress,
        loyaltyPoints: c.loyaltyPoints,
      },
    });
    syncOrderMeta({
      customerId: c.id,
      customerName: c.name,
      deliveryPhone: c.phone,
      deliveryAddress: nextAddress,
    });
  };
  // Settings › Orders: only the order types that are switched on
  const types = TYPES.filter((t) => !s.orderTypes.length || s.orderTypes.includes(KIND_OF[t.id]));
  const phoneNeeded = s.phoneRequired.includes(KIND_OF[order.type]);
  const presets = [0, ...[...s.discountPresets].sort((a, b) => a - b)];
  // Settings › Staff & permissions: above the cashier's limit a manager approves the discount
  const giveDiscount = async (d: number) => {
    const isAuthed = Boolean(session && !session.locked);
    if (!isAuthed) {
      if (await approveIf(d > s.discountMax, `${d}% discount on ${code}`, `Cashiers can give up to ${s.discountMax}% on their own.`)) {
        dispatch({ type: "discount", value: d });
      }
      return;
    }

    const needsApproval =
      d > 0 &&
      session?.member?.role !== "manager" &&
      (!session?.perms?.includes("discounts") || d > s.discountMax);
    const detail = !session?.perms?.includes("discounts")
      ? "Your role needs a manager's PIN to apply discounts."
      : `Cashiers can give up to ${s.discountMax}% on their own.`;

    const serverId = order.serverId ?? (await awaitSync(order.number)) ?? undefined;
    if (serverId) {
      let approvalToken: string | undefined;
      if (needsApproval) {
        const approved = await askManagerToken({
          title: `${d}% discount on ${code}`,
          detail,
          action: "discount",
          entityId: serverId,
          params: { discountPct: d },
        });
        if (!approved) return;
        approvalToken = approved.approvalToken;
      }
      try {
        await apiPatch(
          `/api/orders/${encodeURIComponent(serverId)}/discount`,
          { discountPct: d },
          { approvalToken },
        );
        dispatch({ type: "discount", value: d, serverDiscountPct: d });
        void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        void queryClient.invalidateQueries({ queryKey: ["bills"] });
      } catch (err) {
        toast.error(err instanceof ApiClientError ? err.message : "Could not apply discount");
      }
      return;
    }

    // Unsent local draft: bind approval token to `order.draftId` so `/api/orders` + `/pay` match `entityId`
    let approval: { pct: number; token: string; expiresAt: number } | undefined;
    if (needsApproval) {
      const approved = await askManagerToken({
        title: `${d}% discount on ${code}`,
        detail,
        action: "discount",
        entityId: order.draftId,
        params: { discountPct: d },
      });
      if (!approved) return;
      approval = { pct: d, token: approved.approvalToken, expiresAt: approved.expiresAt };
    }
    dispatch({ type: "discount", value: d, approval });
  };
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelTarget = useCancelTarget(order);
  // once anything is with the kitchen the order is cancelled with a reason and kept on record; before that it is just discarded
  const inKitchen = order.lines.some((l) => l.sentQty > 0);
  const describe = (itemId: string) => menu.find((m) => m.id === itemId)?.description;

  const clearAll = () => {
    const sent = order.lines.some((l) => l.sentQty > 0);
    order.lines.forEach((l) => dispatch({ type: "remove", key: l.key }));
    toast.success(sent ? "Unsent items cleared" : "Cart cleared", sent ? { description: "Remove dishes already in the kitchen one by one." } : undefined);
  };

  const payWhen = payWhenOf(order);
  // pay after: new items just go to the kitchen; once everything is there, the next step is collecting the money
  const sendLater = payWhen === "after" && (totals.unsent > 0 || !order.lines.length);

  const proceed = () => {
    const problem = validateOrder(order);
    if (problem) {
      toast.error(problem);
      return;
    }
    if (sendLater) sendAndKeepOpen();
    else setPaying(true);
  };

  // Wire global POS keyboard shortcuts dispatched from TerminalScreen (F2 Pay, F4 Hold, F8 Send)
  useEffect(() => {
    const onShortcut = (ev: Event) => {
      const action = (ev as CustomEvent<string>).detail;
      if (!order.lines.length) {
        if (action === "pay" || action === "send" || action === "hold") {
          toast.error("Add an item to the cart first");
        }
        return;
      }
      if (action === "pay") {
        const problem = validateOrder(order);
        if (problem) return void toast.error(problem);
        setPaying(true);
      } else if (action === "hold") {
        hold();
      } else if (action === "send") {
        const problem = validateOrder(order);
        if (problem) return void toast.error(problem);
        if (totals.unsent > 0) sendAndKeepOpen();
        else sendToKitchen();
      }
    };
    window.addEventListener("pos:shortcut", onShortcut);
    return () => window.removeEventListener("pos:shortcut", onShortcut);
  }, [order, totals.unsent, hold, sendAndKeepOpen, sendToKitchen]);

  // only free tables can take a new party; keep the order's own table listed so the picker still shows it
  const open = tables.filter((t) => t.status === "available" || t.no === order.table);
  const freeCount = tables.filter((t) => t.status === "available").length;
  const byArea = areas.map((a) => ({ ...a, tables: open.filter((t) => t.area === a.id) })).filter((a) => a.tables.length);
  const tableNow = tables.find((t) => t.no === order.table);

  // one line under the title: where this order is going
  const where =
    order.type === "dine-in"
      ? [s.tableService ? (order.table ? `Table ${order.table}` : "No table yet") : "Served at the counter", `${order.guests} ${order.guests === 1 ? "guest" : "guests"}`].join(" · ")
      : order.type === "takeaway"
        ? `Takeaway · ready in about ${s.prepEstimate} min`
        : `Delivery · within ${s.deliveryRadius} km`;
  const sentLine = order.kots ? `${order.kots} KOT${order.kots > 1 ? "s" : ""} sent` : null;

  const btnLabel = sendLater ? `Send ${totals.unsent || ""} ${totals.unsent === 1 ? "item" : "items"} to kitchen`.replace("  ", " ") : payWhen === "before" ? "Pay now" : "Take payment";

  const rows: [string, string][] = [
    ["Subtotal", rs2(totals.subtotal)],
    ...(totals.discount ? [[`Discount ${order.discountPct}%`, `− ${rs2(totals.discount)}`] as [string, string]] : []),
    ...(totals.service ? [[`Service charge ${totals.servicePct}%`, rs2(totals.service)] as [string, string]] : []),
    ...(totals.packaging ? [["Packaging", rs2(totals.packaging)] as [string, string]] : []),
    ...(totals.delivery || totals.freeDelivery ? [["Delivery", totals.freeDelivery ? "Free" : rs2(totals.delivery)] as [string, string]] : []),
    ...(totals.tax ? [[`Sales tax ${totals.taxPct}%${totals.inclusive ? " (incl.)" : ""}`, rs2(totals.tax)] as [string, string]] : []),
    ...(totals.roundOff ? [["Round off", `${totals.roundOff > 0 ? "+" : "−"} ${rs2(Math.abs(totals.roundOff))}`] as [string, string]] : []),
  ];

  return (
    <aside className={cn("flex min-h-0 flex-col bg-white dark:bg-card", className)} aria-label="Current order">
      {/* header: title, the order number, where it is going */}
      <div className="px-4 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className={cn("text-[16px] font-semibold tracking-[-0.01em]", INK)}>Current order</h2>
              <span
                title="Order number, given automatically in sequence"
                aria-label={`Order number ${code}`}
                className={cn("inline-flex h-6 items-center rounded-md border bg-[#faf8f6] px-1.5 text-[12.5px] font-semibold tracking-[0.01em] tabular-nums dark:bg-white/[0.04]", LINE, INK)}
              >
                <span className={cn("mr-px font-medium", FAINT)}>#</span>
                {code}
              </span>
            </div>
            <p className={cn("mt-0.5 truncate text-[12.5px]", SOFT)}>
              {where}
              {sentLine && <span className={FAINT}> · {sentLine}</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Order actions" className={iconBtn}>
                  <Ellipsis className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60 rounded-2xl p-1.5">
                <DropdownMenuLabel className="text-[11px] tracking-wide text-muted-foreground uppercase">Order {code}</DropdownMenuLabel>
                <DropdownMenuItem className="rounded-xl" disabled={!totals.unsent} onSelect={() => sendToKitchen()}>
                  <ChefHat /> Send to kitchen
                  {totals.unsent > 0 && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{totals.unsent} new</span>}
                </DropdownMenuItem>
                {s.holdOrders && (
                  <DropdownMenuItem className="rounded-xl" disabled={!order.lines.length} onSelect={hold}>
                    <Pause /> Hold order
                  </DropdownMenuItem>
                )}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="rounded-xl" disabled={!state.held.length}>
                    <Play /> Held orders
                    <span className="ml-auto text-xs text-muted-foreground tabular-nums">{state.held.length}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-64 rounded-2xl p-1.5">
                    {state.held.map((h) => (
                      <DropdownMenuItem key={h.number} className="rounded-xl" onSelect={() => resumeOrder(h.number)}>
                        <span className="grid leading-tight">
                          <span className="text-[13px] font-medium">
                            {orderCode(h.number, s)} · {orderLabel(h)}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            held {h.heldAt} · {rs2(computeTotals(h).total)}
                          </span>
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                {order.type === "dine-in" && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className="rounded-xl">
                      <UsersRound /> Guests
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums">{order.guests}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-72 w-36 overflow-y-auto rounded-2xl p-1.5">
                      <DropdownMenuRadioGroup
                        value={String(order.guests)}
                        onValueChange={(v) => {
                          const nextGuests = Number(v);
                          dispatch({ type: "guests", value: nextGuests });
                          syncOrderMeta({ guests: nextGuests });
                        }}
                      >
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                          <DropdownMenuRadioItem key={n} value={String(n)} className="rounded-xl">
                            {n} {n === 1 ? "guest" : "guests"}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="rounded-xl">
                    <Percent /> Manager discount
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-40 rounded-2xl p-1.5">
                    {presets.map((d) => (
                      <DropdownMenuItem key={d} className="rounded-xl" onSelect={() => void giveDiscount(d)}>
                        {d ? `${d}% off` : "No discount"}
                        {d > s.discountMax && <Lock className="size-3 text-muted-foreground" />}
                        {order.discountPct === d && <Check className="ml-auto size-3.5" />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                {inKitchen ? (
                  <DropdownMenuItem variant="destructive" className="rounded-xl" onSelect={() => setCancelling(true)}>
                    <XCircle /> Cancel order
                    <span className="ml-auto text-xs opacity-70">with a reason</span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem variant="destructive" className="rounded-xl" onSelect={() => dispatch({ type: "reset" })} disabled={!order.lines.length}>
                    <Trash2 /> Discard order
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {onClose && (
              <button type="button" onClick={onClose} aria-label="Close cart" className={iconBtn}>
                <X className="size-4" />
              </button>
            )}
          </div>
        </div>

        {/* order type */}
        <div role="tablist" aria-label="Order type" className={cn("mt-3.5 grid rounded-[10px] p-1", TRAY)} style={{ gridTemplateColumns: `repeat(${types.length}, minmax(0, 1fr))` }}>
          {types.map((t) => {
            const on = order.type === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => {
                  dispatch({ type: "orderType", value: t.id });
                  syncOrderMeta({
                    serviceType: t.id,
                    ...(t.id !== "dine-in" ? { tableNo: null } : {}),
                    ...(t.id !== "delivery" ? { deliveryZoneId: null } : {}),
                  });
                }}
                className={cn("relative flex h-9 items-center justify-center gap-1.5 rounded-[7px] text-[12.5px] transition-[color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]", on ? cn("font-semibold", INK) : cn(SOFT, "hover:text-foreground"))}
              >
                {on && (
                  <motion.span
                    layoutId="type-pill"
                    className="absolute inset-0 rounded-[7px] bg-white shadow-[0_1px_2px_rgba(35,29,25,0.08)] dark:bg-white/10"
                    transition={{ type: "spring", bounce: 0.15, duration: 0.35 }}
                  />
                )}
                <t.icon className="relative size-3.5" />
                <span className="relative">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* who and where */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="col-span-2 grid gap-1">
            <span className={cn("text-[11.5px]", SOFT)}>Customer</span>
            {isAuthed ? (
              <CustomerPicker
                value={selectedCustomer}
                onChange={handleCustomerPick}
                placeholder="Walk-in or search customer…"
              />
            ) : (
              <input
                className={field}
                placeholder="Walk-in"
                value={order.customer.name}
                onChange={(e) => dispatch({ type: "customer", value: { name: e.target.value } })}
              />
            )}
          </div>
          {order.type === "dine-in" ? (
            s.tableService ? (
              <div className="col-span-2 grid gap-1">
                <span className={cn("text-[11.5px]", SOFT)}>Table</span>
                <Select
                  value={order.table ?? ""}
                  onValueChange={(v) => {
                    dispatch({ type: "table", value: v });
                    syncOrderMeta({ tableNo: v });
                  }}
                >
                  <SelectTrigger className={cn("h-11! w-full rounded-lg bg-white px-3 text-[13px] shadow-none data-placeholder:text-[#a89c92] dark:bg-white/[0.03] [&>svg]:hidden", LINE, INK)}>
                    <SelectValue placeholder={freeCount ? `${freeCount} free` : "None free"}>
                      {order.table && (
                        <span>
                          T-{order.table}
                          {tableNow && <span className={FAINT}> · {tableNow.seats} seats</span>}
                        </span>
                      )}
                    </SelectValue>
                    <ChevronDown className={cn("ml-auto size-4", SOFT)} />
                  </SelectTrigger>
                  <SelectContent className="max-h-80 rounded-xl">
                    {byArea.length ? (
                      byArea.map((a) => (
                        <SelectGroup key={a.id}>
                          <SelectLabel className="text-[11px] tracking-wide uppercase">{a.name}</SelectLabel>
                          {a.tables.map((t) => (
                            <SelectItem key={t.no} value={t.no} className="rounded-lg">
                              <span className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[t.status])} />
                              <span className="font-medium">Table {t.no}</span>
                              <span className="text-xs text-muted-foreground">{t.seats} seats</span>
                              {t.status !== "available" && <span className="text-[10.5px] text-muted-foreground">(this order)</span>}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      ))
                    ) : (
                      <p className="px-3 py-6 text-center text-xs text-muted-foreground">No free tables right now. Clear or settle a table on the floor plan.</p>
                    )}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="col-span-2 grid gap-1">
                <span className={cn("text-[11.5px]", SOFT)}>Table</span>
                <span className={cn("flex h-11 items-center rounded-lg border border-dashed px-3 text-[12px]", LINE, FAINT)}>Counter service</span>
              </div>
            )
          ) : (
            <label className="col-span-2 grid gap-1">
              <span className={cn("text-[11.5px]", SOFT)}>Phone{!phoneNeeded && <span className={FAINT}> (optional)</span>}</span>
              <input
                className={field}
                inputMode="tel"
                placeholder="03xx xxxxxxx"
                value={order.customer.phone}
                onChange={(e) => {
                  dispatch({ type: "customer", value: { phone: e.target.value } });
                  syncOrderMeta({ deliveryPhone: e.target.value }, { debounce: true });
                }}
              />
            </label>
          )}
          {order.type === "dine-in" && phoneNeeded && (
            <label className="col-span-2 grid gap-1">
              <span className={cn("text-[11.5px]", SOFT)}>Phone</span>
              <input
                className={field}
                inputMode="tel"
                placeholder="03xx xxxxxxx"
                value={order.customer.phone}
                onChange={(e) => {
                  dispatch({ type: "customer", value: { phone: e.target.value } });
                  syncOrderMeta({ deliveryPhone: e.target.value }, { debounce: true });
                }}
              />
            </label>
          )}
          {order.type === "delivery" && (
            <>
              <label className="col-span-2 grid gap-1">
                <span className={cn("text-[11.5px]", SOFT)}>Delivery address</span>
                <input
                  className={field}
                  placeholder="House, street, area"
                  value={order.customer.address}
                  onChange={(e) => {
                    dispatch({ type: "customer", value: { address: e.target.value } });
                    syncOrderMeta({ deliveryAddress: e.target.value }, { debounce: true });
                  }}
                />
              </label>
              {isAuthed && activeZones.length > 0 && (
                <label className="col-span-2 grid gap-1">
                  <span className={cn("text-[11.5px]", SOFT)}>Delivery zone</span>
                  <select
                    value={order.deliveryZoneId ?? ""}
                    onChange={(e) => {
                      const nextId = e.target.value || null;
                      const picked = nextId ? activeZones.find((z) => z.id === nextId) : undefined;
                      dispatch({
                        type: "deliveryZone",
                        value: picked
                          ? {
                              id: picked.id,
                              name: picked.name,
                              fee: picked.fee,
                              minOrder: picked.minOrder,
                              freeAbove: picked.freeAbove,
                            }
                          : null,
                      });
                      syncOrderMeta({ deliveryZoneId: nextId });
                    }}
                    className={field}
                  >
                    <option value="">Standard flat fee ({rs2(s.deliveryFee)})</option>
                    {activeZones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} · {rs2(z.fee)}
                        {z.minOrder > 0 ? ` · min ${rs2(z.minOrder)}` : ""}
                        {z.freeAbove ? ` · free above ${rs2(z.freeAbove)}` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <span className={cn("col-span-2 text-[11px] tabular-nums", FAINT)}>
                {[
                  (order.deliveryZone?.minOrder ?? s.minDelivery) > 0 &&
                    `Minimum Rs ${(order.deliveryZone?.minOrder ?? s.minDelivery).toLocaleString("en-PK")}`,
                  (order.deliveryZone ? (order.deliveryZone.freeAbove ?? 0) : s.freeAbove) > 0 &&
                    `free above Rs ${(order.deliveryZone ? (order.deliveryZone.freeAbove ?? 0) : s.freeAbove).toLocaleString("en-PK")}`,
                  `about ${s.prepEstimate} min to cook`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </>
          )}
        </div>
      </div>

      {/* items */}
      <div className={cn("mx-4 mt-3.5 flex items-center justify-between border-t pt-3", LINE)}>
        <h3 className={cn("text-[13.5px] font-semibold", INK)}>
          Items <span className={cn("font-normal tabular-nums", FAINT)}>({order.lines.length})</span>
        </h3>
        {order.lines.length > 0 && (
          <button type="button" onClick={clearAll} className="text-[12.5px] font-medium text-[#b4441c] hover:underline dark:text-[#fdba74]">
            Clear all
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 [scrollbar-width:thin]">
        {order.lines.length === 0 ? (
          <div className="grid place-items-center gap-1.5 py-12 text-center">
            <ShoppingCart className={cn("size-5", FAINT)} />
            <p className={cn("text-[13px] font-medium", INK)}>No items yet</p>
            <p className={cn("max-w-52 text-[12px]", FAINT)}>Tap a dish on the left to start order {code}.</p>
          </div>
        ) : (
          <ul className="divide-y divide-[#f0ebe6] dark:divide-white/[0.06]">
            <AnimatePresence initial={false}>
              {order.lines.map((l) => {
                const extras = [l.variant, ...l.modifiers].filter(Boolean).join(" · ");
                const allSent = l.sentQty > 0 && l.sentQty >= l.qty;
                return (
                  <motion.li
                    key={l.key}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
                    className="flex gap-3 overflow-hidden py-2.5"
                  >
                    <DishImage id={l.itemId} emoji={l.emoji} alt={l.name} className="size-12 shrink-0 rounded-lg" emojiClass="text-2xl" />
                    <div className="min-w-0 flex-1">
                      <p className={cn("truncate text-[13.5px] font-semibold", INK)}>{l.name}</p>
                      <p className={cn("truncate text-[12px]", FAINT)}>
                        {l.sentQty > 0 ? (
                          <span className="inline-flex items-center gap-1 text-[#4d7c5a] dark:text-green-400">
                            <Check className="size-3" strokeWidth={2.5} />
                            {allSent ? "In kitchen" : `${l.sentQty} of ${l.qty} in kitchen`}
                          </span>
                        ) : (
                          extras || describe(l.itemId) || "Not sent yet"
                        )}
                        {l.sentQty > 0 && extras && <span> · {extras}</span>}
                        {l.note && <span className="text-[#b4441c] dark:text-[#fdba74]"> · {l.note}</span>}
                      </p>
                      <p className={cn("mt-1 text-[13px] font-semibold tabular-nums", INK)}>{rs2(l.unitPrice * l.qty)}</p>
                    </div>
                    <div className="flex flex-col items-end justify-between">
                      <button
                        type="button"
                        aria-label={`Remove ${l.name}`}
                        title="Remove dish"
                        onClick={() => (l.sentQty ? void cancelSent(l.key, true) : dispatch({ type: "remove", key: l.key }))}
                        className={cn("-mt-0.5 -mr-1 grid size-6 place-items-center rounded-md transition-colors hover:bg-[#fbeee8] hover:text-[#b4441c] dark:hover:bg-white/10 dark:hover:text-[#fdba74]", FAINT)}
                      >
                        <Trash2 className="size-4" />
                      </button>
                      <span className="flex items-center gap-1.5">
                        <Step
                          label={`Decrease ${l.name}`}
                          disabled={l.qty <= 1 && !l.sentQty}
                          onClick={() => (l.qty > l.sentQty ? dispatch({ type: "qty", key: l.key, delta: -1 }) : void cancelSent(l.key, false))}
                        >
                          <Minus className="size-3.5" />
                        </Step>
                        <span className={cn("w-5 text-center text-[13px] font-semibold tabular-nums", INK)}>{l.qty}</span>
                        <Step label={`Increase ${l.name}`} onClick={() => dispatch({ type: "qty", key: l.key, delta: 1 })}>
                          <Plus className="size-3.5" />
                        </Step>
                      </span>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </div>

      {/* bill and the next step */}
      <div className={cn("border-t bg-[#faf8f6] px-4 pt-3 pb-4 dark:bg-white/[0.02]", LINE)}>
        {order.lines.length > 0 && (
          <>
            <div className="space-y-1 text-[12.5px]">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <span className={SOFT}>{k}</span>
                  <span className={cn("tabular-nums", INK)}>{v}</span>
                </div>
              ))}
            </div>
            <div className={cn("mt-2.5 flex items-baseline justify-between border-t border-dashed border-[#ddd5cd] pt-2.5 dark:border-white/10", INK)}>
              <span className="text-[14px] font-semibold">Total</span>
              <span className="text-[18px] font-semibold tracking-[-0.01em] tabular-nums">{rs2(totals.total)}</span>
            </div>
          </>
        )}
        <div className={cn("flex items-center justify-between", order.lines.length > 0 && "mt-3")}>
          <span className={cn("text-[12.5px]", SOFT)}>Payment</span>
          <div role="radiogroup" aria-label="When is payment taken" className="grid grid-cols-2 rounded-lg bg-[#efe9e3] p-0.5 text-[12.5px] dark:bg-white/[0.06]">
            {PAY_WHEN.map((p) => {
              const on = payWhen === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    dispatch({ type: "payWhen", value: p.id });
                    syncOrderMeta({ payWhen: p.id });
                  }}
                  className={cn("rounded-md px-3 py-1.5 transition-[color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]", on ? cn("bg-white font-medium shadow-[0_1px_2px_rgba(35,29,25,0.08)] dark:bg-white/10", INK) : cn(SOFT, "hover:text-foreground"))}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
        <motion.button
          ref={payRef}
          type="button"
          whileTap={{ scale: 0.985 }}
          onClick={proceed}
          disabled={!order.lines.length}
          className="mt-3 flex h-12 w-full items-center justify-between gap-2 rounded-xl bg-[#e8590c] px-4 text-[14px] font-semibold text-white transition-colors hover:bg-[#d9510a] disabled:opacity-50"
        >
          <span className="flex items-center gap-2">
            {sendLater ? <ChefHat className="size-4" /> : <Wallet className="size-4" />}
            {btnLabel}
          </span>
          <span className="tabular-nums">{rs2(totals.total)}</span>
        </motion.button>
      </div>

      <PaymentModal open={paying} onOpenChange={setPaying} />
      {cancelling && <CancelOrderDialog order={cancelTarget} onClose={() => setCancelling(false)} />}
    </aside>
  );
}
