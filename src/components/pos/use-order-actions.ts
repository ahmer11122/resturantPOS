"use client";

import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  apiPatch,
  apiPost,
  ApiClientError,
  clearStableIdemKey,
  getStableIdemKey,
} from "@/lib/api-client";
import { newId } from "@/lib/id";
import {
  enqueueOrderCreate,
  enqueueOrderSendRound,
  isLikelyNetworkError,
} from "@/lib/offline/queue";
import { CATEGORY_ADD_ONS } from "@/lib/add-ons";
import { toast } from "@/lib/toast";
import { payWhenOf, usePos, type CartLine, type Order } from "./pos-store";
import { useKitchen } from "@/components/dashboard/kitchen-store";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import type { KitchenItem, Station } from "@/lib/pos-data";
import { useTables } from "@/components/tables/tables-store";
import { askManagerToken } from "@/components/manager-approval";
import { clockTime, closedFromOrder, mergeChanges, useBills } from "@/components/bills/bills-store";
import { useMenu } from "@/components/menu/menu-store";
import { resolveParts } from "@/lib/deals";
import { useSession } from "@/lib/session";
import { getSettings, type Settings } from "@/lib/settings";
import { KIND_LABEL, KIND_OF, orderCode, timeText } from "@/lib/use-settings";
import { computeTotals } from "./pos-store";
import type { PayKind } from "@/lib/pricing";

export type PayMethod = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank" | "Account" | "Coupon";

export function orderLabel(o: Order) {
  if (o.type === "dine-in") return o.table ? `Table ${o.table}` : "Dine-in";
  const who = o.customer.name.trim() || (o.type === "takeaway" ? "Walk-in" : "Customer");
  return o.type === "takeaway" ? `Takeaway · ${who}` : `Delivery · ${who}`;
}

/** Returns a message if the order can't go to the kitchen or be charged yet (rules from Settings › Orders and Tables). */
export function validateOrder(o: Order, s: Settings = getSettings()): string | null {
  if (!o.lines.length) return "Add at least one item first.";
  if (s.orderTypes.length && !s.orderTypes.includes(KIND_OF[o.type])) return `${KIND_LABEL[KIND_OF[o.type]]} orders are switched off in Settings.`;
  if (o.type === "dine-in" && s.tableService && !o.table) return "Choose a table for this dine-in order.";
  if (o.type === "dine-in" && s.guestsRequired && !(o.guests > 0)) return "Enter how many guests are at the table.";
  if (s.phoneRequired.includes(KIND_OF[o.type]) && !o.customer.phone.trim()) return `${KIND_LABEL[KIND_OF[o.type]]} orders need the customer's phone number.`;
  if (o.type === "delivery") {
    if (!o.customer.name.trim()) return "Delivery needs the customer's name.";
    if (!o.customer.address.trim()) return "Delivery needs an address.";
    const sub = o.lines.reduce((a, l) => a + l.unitPrice * l.qty, 0);
    const minDel = o.deliveryZone ? o.deliveryZone.minOrder : s.minDelivery;
    if (minDel > 0 && sub < minDel) {
      return `Delivery orders${o.deliveryZone ? ` for ${o.deliveryZone.name}` : ""} start at Rs ${minDel.toLocaleString("en-PK")}. Add Rs ${(minDel - sub).toLocaleString("en-PK")} more.`;
    }
  }
  return null;
}

export function toApiLinePayload(line: CartLine, qty: number, menu: ReturnType<typeof useMenu>["items"]) {
  const catalog = !line.isCustom && line.itemId !== "custom" ? menu.find((m) => m.id === line.itemId) : undefined;
  if (!catalog) {
    return {
      customName: line.name,
      customPrice: Math.round(line.unitPrice),
      station: (line.station as Station) || "Kitchen",
      qty,
      note: line.note ?? "",
    };
  }

  const variantId = line.variant
    ? catalog.variants?.find((v) => v.label === line.variant)?.id
    : undefined;

  const modifierIds: string[] = [];
  const addOnIds: string[] = [];
  const sectionAddOns = CATEGORY_ADD_ONS[catalog.category as keyof typeof CATEGORY_ADD_ONS] ?? [];

  for (const label of line.modifiers) {
    const modOpt = catalog.modifiers
      ?.flatMap((g) => g.options)
      .find((opt) => opt.label === label);
    if (modOpt) {
      modifierIds.push(modOpt.id);
      continue;
    }
    const addOn = sectionAddOns.find((a) => a.label === label);
    if (addOn) addOnIds.push(addOn.id);
  }

  return {
    menuItemId: catalog.id,
    variantId,
    modifierIds,
    addOnIds,
    qty,
    note: line.note ?? "",
  };
}

export function useOrderActions() {
  const queryClient = useQueryClient();
  const session = useSession();
  const { state, dispatch, totals, registerSync } = usePos();
  const { addTicket, removeLocalTicket } = useKitchen();
  const { recordSale } = useDashboard();
  const tables = useTables();
  const { addClosed, edits, clearEdit } = useBills();
  const { items: menu } = useMenu();
  const cancellingKeysRef = useRef<Set<string>>(new Set());
  const sendingRef = useRef(false);
  const order = state.order;
  const cashierName = session?.member?.name ?? "Staff";
  const activeBranchId = session?.branchId ?? "";

  const isBranchPaused = () => {
    const s = getSettings();
    const branchCfg = activeBranchId ? s.branches[activeBranchId] : undefined;
    return branchCfg ? branchCfg.open === false : false;
  };

  /** Sends only the items not yet in the kitchen. Returns false if nothing was sent. */
  const sendToKitchen = (opts: { silent?: boolean; skipServerSync?: boolean; onCommitted?: (billNo: number) => void } = {}) => {
    const problem = validateOrder(order);
    if (problem) {
      toast.error(problem);
      return false;
    }
    if (!opts.skipServerSync && session && !session.locked && isBranchPaused()) {
      toast.error("Branch is paused", {
        description: "Reopen the branch in Settings before sending orders to the kitchen.",
      });
      return false;
    }
    const unsentLines = order.lines.filter((l) => l.qty > l.sentQty);
    const items: KitchenItem[] = unsentLines
      .flatMap((l): KitchenItem[] => {
        const qty = l.qty - l.sentQty;
        // a deal goes to the kitchen as the dishes inside it, each at its own station
        const deal = menu.find((m) => m.id === l.itemId)?.deal;
        if (deal?.length) {
          return resolveParts(deal, menu).map((r) => ({
            qty: qty * r.part.qty,
            name: r.item.name,
            station: r.item.station,
            detail: [r.size, l.name].filter(Boolean).join(" · "),
            note: l.note,
          }));
        }
        return [{ qty, name: l.name, station: l.station as Station, detail: [l.variant, ...l.modifiers].filter(Boolean).join(" · ") || undefined, note: l.note }];
      });
    if (!items.length) {
      if (!opts.silent) toast.info("Everything on this order is already in the kitchen.");
      return true;
    }
    const source = order.type === "dine-in" ? `Dine-in · ${order.table}` : orderLabel(order);
    const itemCount = items.reduce((a, i) => a + i.qty, 0);
    const localNumber = order.number;
    const localTicketId = `#${order.number}${order.kots ? `-${order.kots + 1}` : ""}`;
    const localKey = newId();
    const clientOrderId = order.serverId ?? order.draftId ?? newId();

    const commitLocalOnly = (optsLocal: { offline?: boolean } = {}) => {
      addTicket({ id: localTicketId, localKey, orderId: clientOrderId, source, type: order.type, items });
      dispatch({ type: "markSent" });
      if (order.type === "dine-in" && order.table) tables.occupyFromOrder(order.table, order.guests);
      if (opts.onCommitted) {
        opts.onCommitted(order.number);
      } else if (!opts.silent && !optsLocal.offline) {
        toast.success(`Kitchen ticket ${localTicketId} sent`, { description: `${itemCount} items · ${source}` });
      }
    };

    if (opts.skipServerSync) {
      dispatch({ type: "markSent" });
      return true;
    }

    if (!session || session.locked) {
      commitLocalOnly();
      return true;
    }

    if (sendingRef.current) {
      toast.info("Sending order to kitchen…");
      return false;
    }

    const handlePrintWarnings = (
      tickets: Array<{ id: string; ticketNo: string }>,
      printWarnings?: string[],
    ) => {
      if (!printWarnings?.length) return;
      const retryAll = async () => {
        const failures: string[] = [];
        for (const tk of tickets) {
          try {
            const r = await apiPost<{ ok: boolean; error?: string }>(
              `/api/kitchen/tickets/${encodeURIComponent(tk.id)}/print`,
              {},
            );
            if (!r.ok) failures.push(r.error ?? `KOT ${tk.ticketNo} failed`);
          } catch {
            failures.push(`KOT ${tk.ticketNo} failed`);
          }
        }
        if (failures.length) {
          toast.error("Kitchen reprint failed", {
            description: failures.join(" · "),
            action: { label: "Retry", onClick: () => void retryAll() },
          });
        } else {
          toast.success("Kitchen tickets reprinted");
        }
      };

      toast.error("Kitchen print failed (order saved)", {
        description: printWarnings.join(" · "),
        action: tickets.length
          ? {
              label: "Retry",
              onClick: () => {
                void retryAll();
              },
            }
          : undefined,
      });
    };

    if (!order.serverId) {
      const payloadLines = unsentLines.map((l) => toApiLinePayload(l, l.qty - l.sentQty, menu));
      const createPayload = {
        id: clientOrderId,
        serviceType: order.type,
        payWhen: payWhenOf(order),
        tableNo: order.type === "dine-in" ? (order.table ?? undefined) : undefined,
        customerId: order.customer.id || undefined,
        customerName: order.customer.name,
        guests: order.guests,
        deliveryPhone: order.customer.phone,
        deliveryAddress: order.customer.address,
        deliveryZoneId: order.type === "delivery" ? (order.deliveryZoneId ?? undefined) : undefined,
        sendNow: true,
        lines: payloadLines,
      };
      const createIdemKey = getStableIdemKey("create_order", createPayload);
      const queueLabel = `${orderLabel(order)} · ${itemCount} items`;
      const pendingDiscountPct = order.discountPct;
      const pendingApproval = order.discountApproval;

      const queueCreateOffline = () => {
        commitLocalOnly({ offline: true });
        dispatch({
          type: "bindServer",
          localNumber,
          serverId: clientOrderId,
          billNo: localNumber,
          pendingSync: true,
          lineIds: [],
        });
        void enqueueOrderCreate({
          orderId: clientOrderId,
          payload: createPayload,
          idempotencyKey: createIdemKey,
          label: queueLabel,
        })
          .then(() => {
            toast.warning("Saved offline — Pending Sync", {
              description: `${queueLabel} will sync automatically when connection returns.`,
            });
          })
          .catch(() => {
            dispatch({ type: "markPendingSync", serverId: clientOrderId, pending: false });
            toast.error("Could not queue order offline");
          });
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        queueCreateOffline();
      } else {
        sendingRef.current = true;
        const createReq = apiPost<{
          order: {
            id: string;
            billNo: number;
            lines: Array<{ id: string; unitPrice?: number; detail?: string }>;
          };
          tickets: Array<{ id: string; ticketNo: string }>;
          printWarnings?: string[];
        }>("/api/orders", createPayload, { idempotencyKey: createIdemKey })
          .then(async (res) => {
            clearStableIdemKey("create_order", createPayload);
            let persistedDiscountPct = 0;
            if (pendingDiscountPct > 0) {
              const maxCap = getSettings().discountMax;
              const needsApproval = Boolean(
                session.member?.role !== "manager" &&
                  (!session.perms?.includes("discounts") || pendingDiscountPct > maxCap),
              );
              let approvalToken: string | undefined;
              if (needsApproval) {
                if (
                  pendingApproval &&
                  pendingApproval.pct === pendingDiscountPct &&
                  pendingApproval.expiresAt > Date.now() + 2_000
                ) {
                  approvalToken = pendingApproval.token;
                } else {
                  const approved = await askManagerToken({
                    title: `Approve ${pendingDiscountPct}% discount`,
                    detail: `Order #${res.order.billNo}`,
                    action: "discount",
                    entityId: res.order.id,
                    params: { discountPct: pendingDiscountPct },
                  });
                  approvalToken = approved?.approvalToken;
                }
              }
              if (!needsApproval || approvalToken) {
                try {
                  await apiPatch(
                    `/api/orders/${encodeURIComponent(res.order.id)}/discount`,
                    { discountPct: pendingDiscountPct },
                    { approvalToken },
                  );
                  persistedDiscountPct = pendingDiscountPct;
                } catch (err) {
                  const msg = err instanceof ApiClientError ? err.message : "Could not save discount";
                  toast.error("Discount not saved on server", { description: msg });
                  dispatch({ type: "discount", value: 0, serverDiscountPct: 0 });
                }
              } else {
                toast.error("Discount not saved on server", {
                  description: "Manager approval is required for this discount.",
                });
                dispatch({ type: "discount", value: 0, serverDiscountPct: 0 });
              }
            }
            dispatch({ type: "markSent" });
            dispatch({
              type: "bindServer",
              localNumber,
              serverId: res.order.id,
              billNo: res.order.billNo,
              pendingSync: false,
              serverDiscountPct: persistedDiscountPct,
              lineIds: unsentLines
                .map((l, idx) => ({
                  key: l.key,
                  serverLineId: res.order.lines[idx]?.id ?? "",
                  unitPrice: res.order.lines[idx]?.unitPrice,
                  detail: res.order.lines[idx]?.detail,
                }))
                .filter((x) => x.serverLineId),
            });
            if (opts.onCommitted) {
              opts.onCommitted(res.order.billNo);
            } else if (!opts.silent) {
              toast.success(`Kitchen ticket #${res.order.billNo} sent`, {
                description: `${itemCount} items · ${source}`,
              });
            }
            handlePrintWarnings(res.tickets ?? [], res.printWarnings);
            void queryClient.invalidateQueries({ queryKey: ["tables"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
            void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
            return res.order.id;
          })
          .catch((err) => {
            if (isLikelyNetworkError(err)) {
              queueCreateOffline();
            } else {
              clearStableIdemKey("create_order", createPayload);
              removeLocalTicket(localKey);
              if (err instanceof ApiClientError && err.code === "ORDER_ALREADY_EXISTS") {
                void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
                void queryClient.invalidateQueries({ queryKey: ["tables"] });
                void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
                toast.info("Order was already saved on the server", {
                  description: "Refreshing open orders so you can continue.",
                });
                return null;
              }
              const msg = err instanceof ApiClientError ? err.message : "Could not send order to server";
              toast.error("Order not saved on server", { description: msg });
            }
            return null;
          })
          .finally(() => {
            sendingRef.current = false;
          });
        registerSync(localNumber, createReq);
      }
    } else {
      const serverOrderId = order.serverId;
      const lineIncrements = unsentLines
        .filter((l) => l.serverLineId)
        .map((l) => ({ lineId: l.serverLineId!, addQty: l.qty - l.sentQty }));
      const newUnsentLines = unsentLines.filter((l) => !l.serverLineId);
      const newLines = newUnsentLines.map((l) => toApiLinePayload(l, l.qty - l.sentQty, menu));
      const roundPayload = { lines: newLines, lineIncrements };
      const roundScope = `send_round:${serverOrderId}`;
      const roundIdemKey = getStableIdemKey(roundScope, roundPayload);
      const queueLabel = `Add round · ${orderLabel(order)} (${itemCount} items)`;

      const queueRoundOffline = () => {
        commitLocalOnly({ offline: true });
        dispatch({ type: "markPendingSync", serverId: serverOrderId, pending: true });
        void enqueueOrderSendRound({
          orderId: serverOrderId,
          payload: roundPayload,
          idempotencyKey: roundIdemKey,
          label: queueLabel,
        })
          .then(() => {
            toast.warning("Round queued offline — Pending Sync", {
              description: `${queueLabel} will sync in order when connection returns.`,
            });
          })
          .catch(() => {
            toast.error("Could not queue round offline");
          });
      };

      if (order.pendingSync || (typeof navigator !== "undefined" && !navigator.onLine)) {
        queueRoundOffline();
      } else {
        sendingRef.current = true;
        const roundReq = apiPost<{
          order?: {
            id: string;
            billNo: number;
            lines: Array<{ id: string; unitPrice?: number; detail?: string }>;
          };
          tickets: Array<{ id: string; ticketNo: string }>;
          printWarnings?: string[];
        }>(`/api/orders/${encodeURIComponent(serverOrderId)}/send-round`, roundPayload, {
          idempotencyKey: roundIdemKey,
        })
          .then((res) => {
            clearStableIdemKey(roundScope, roundPayload);
            dispatch({ type: "markSent" });
            if (res.order?.lines && newUnsentLines.length > 0) {
              const tail = res.order.lines.slice(-newUnsentLines.length);
              dispatch({
                type: "bindServer",
                localNumber,
                serverId: res.order.id,
                billNo: res.order.billNo,
                pendingSync: false,
                lineIds: newUnsentLines
                  .map((l, idx) => ({
                    key: l.key,
                    serverLineId: tail[idx]?.id ?? "",
                    unitPrice: tail[idx]?.unitPrice,
                    detail: tail[idx]?.detail,
                  }))
                  .filter((x) => x.serverLineId),
              });
            }
            const ticketLabel = res.tickets?.[0]?.ticketNo ?? `#${res.order?.billNo ?? order.number}`;
            if (opts.onCommitted) {
              opts.onCommitted(res.order?.billNo ?? order.number);
            } else if (!opts.silent) {
              toast.success(`Kitchen ticket ${ticketLabel} sent`, {
                description: `${itemCount} items · ${source}`,
              });
            }
            handlePrintWarnings(res.tickets ?? [], res.printWarnings);
            void queryClient.invalidateQueries({ queryKey: ["tables"] });
            void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
            void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
            return serverOrderId;
          })
          .catch((err) => {
            if (isLikelyNetworkError(err)) {
              queueRoundOffline();
            } else {
              clearStableIdemKey(roundScope, roundPayload);
              removeLocalTicket(localKey);
              const msg = err instanceof ApiClientError ? err.message : "Could not send round to server";
              toast.error("Kitchen round not saved on server", { description: msg });
            }
            return null;
          })
          .finally(() => {
            sendingRef.current = false;
          });
        registerSync(localNumber, roundReq);
      }
    }
    return true;
  };

  /** Take food off after it has gone to the kitchen (one portion, or the whole dish): they get a cancel ticket and the bill keeps a record. */
  const cancelSent = async (key: string, whole: boolean): Promise<boolean> => {
    const line = order.lines.find((l) => l.key === key);
    if (!line?.sentQty) return false;
    if (cancellingKeysRef.current.has(key)) return false;
    const n = whole ? line.sentQty : 1;
    const left = whole ? 0 : line.qty - n;
    // an order with nothing left on it is not an edit any more, it is a void
    if (!left && order.lines.length === 1) {
      toast.error("This is the last item on the bill", { description: "To call off the whole order, use Cancel order in the ⋯ menu." });
      return false;
    }
    if (order.pendingSync) {
      toast.error("Order is still syncing offline", {
        description: "Wait until it syncs before cancelling sent items.",
      });
      return false;
    }
    const detail = [line.variant, ...line.modifiers].filter(Boolean).join(" · ") || undefined;
    const label = detail ? `${line.name} (${detail})` : line.name;
    const no = (order.changes?.length ?? 0) + 1;
    const source = order.type === "dine-in" ? `Dine-in · ${order.table}` : orderLabel(order);

    if (order.serverId && line.serverLineId) {
      cancellingKeysRef.current.add(key);
      try {
        const cfg = getSettings();
        const needsApproval =
          session?.member?.role !== "manager" &&
          (!session?.perms?.includes("voids") || (cfg.pinVoids && n * line.unitPrice > cfg.voidLimit));
        let approvalToken: string | undefined;
        if (needsApproval) {
          const approved = await askManagerToken({
            title: `Approve removing ${n}× ${line.name}`,
            detail: `${orderLabel(order)} · Removed on order screen`,
            action: "void",
            entityId: order.serverId,
            maxAmount: n * line.unitPrice,
            params: { lineId: line.serverLineId, voidQty: n },
          });
          if (!approved) return false;
          approvalToken = approved.approvalToken;
        }
        await apiPatch(
          `/api/orders/${encodeURIComponent(order.serverId)}/lines/${encodeURIComponent(line.serverLineId)}`,
          { qty: left, reason: "Removed on order screen" },
          { approvalToken },
        );
        dispatch({
          type: "cancelSent",
          key,
          qty: n,
          whole,
          change: {
            at: clockTime(),
            by: cashierName,
            added: [],
            removed: [{ name: label, qty: n }],
            reason: "Removed on order screen",
          },
        });
        void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        void queryClient.invalidateQueries({ queryKey: ["bills"] });
        void queryClient.invalidateQueries({ queryKey: ["kitchen", "tickets"] });
        toast.success(`${n} × ${line.name} taken off`, { id: `cancel-${key}`, description: "Kitchen told to cancel" });
        return true;
      } catch (err) {
        const msg = err instanceof ApiClientError ? err.message : "Could not cancel item on server";
        toast.error(msg);
        void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        return false;
      } finally {
        cancellingKeysRef.current.delete(key);
      }
    }

    addTicket({ id: `#${order.number}-x${no}`, source, type: order.type, items: [{ qty: n, name: line.name, station: line.station as Station, detail, note: "Cancel" }] });
    dispatch({ type: "cancelSent", key, qty: n, whole, change: { at: clockTime(), by: cashierName, added: [], removed: [{ name: label, qty: n }], reason: "Removed on order screen" } });

    // one toast per dish, so tapping minus a few times doesn't stack them up
    toast.success(`${n} × ${line.name} taken off`, { id: `cancel-${key}`, description: "Kitchen told to cancel" });
    return true;
  };

  /** `amount` is what was charged (the card rate of tax and any tip can change it); defaults to the cash total. */
  const completePayment = (
    method: PayMethod,
    amount?: number,
    opts: { skipServerSync?: boolean } = {},
  ) => {
    // food not yet in the kitchen means this was paid before the meal
    const early = payWhenOf(order) === "before";
    sendToKitchen({ silent: true, skipServerSync: opts.skipServerSync });
    const key = order.type === "dine-in" ? `t-${order.table}` : `pos-${order.number}`;
    const pay: PayKind = method === "Card" ? "card" : method === "JazzCash" || method === "Easypaisa" ? "wallet" : "cash";
    const charged = amount ?? computeTotals(order, { pay }).total;
    addClosed(
      { ...closedFromOrder(order, [{ method, amount: charged }], cashierName), prepaid: early, changes: mergeChanges(edits[key]?.changes, order.changes) },
      order.type === "dine-in" ? (order.table ?? undefined) : undefined,
    );
    clearEdit(key);
    recordSale({
      cashier: cashierName,
      where: order.type === "dine-in" ? `Table ${order.table}` : order.type === "takeaway" ? "Takeaway" : "Delivery",
      amount: charged,
      pay: method === "Easypaisa" ? "JazzCash" : method,
    });
    // When skipServerSync is true, payAndCloseOrderTx already transitioned the table atomically on SQLite.
    if (!opts.skipServerSync && order.type === "dine-in" && order.table) {
      if (early) tables.markPrepaid(order.table);
      else if (getSettings().autoFreeTable) tables.free(order.table);
      else tables.settle(order.table);
    }
  };

  /** Pay-after-meal: send what is new to the kitchen and leave the bill open for later. */
  const sendAndKeepOpen = () => {
    return sendToKitchen({
      silent: true,
      onCommitted: (billNo) => {
        dispatch({ type: "hold", at: timeText(new Date()) });
        toast.success(`Bill ${orderCode(billNo)} sent to the kitchen`, {
          description: `${orderLabel(order)} · payment after the meal, from Bills`,
        });
      },
    });
  };

  const hold = () => {
    if (!order.lines.length) return;
    if (!getSettings().holdOrders) return toast.error("Holding orders is switched off", { description: "Turn it on in Settings › Orders." });
    const localNumber = order.number;
    const isAuthed = Boolean(session && !session.locked);
    if (isAuthed && order.serverId && !order.pendingSync) {
      void apiPatch(`/api/orders/${encodeURIComponent(order.serverId)}/park`, { parked: true })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        })
        .catch((err) => {
          toast.error("Order held locally, but server park failed", {
            description: err instanceof ApiClientError ? err.message : undefined,
          });
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        });
    } else if (isAuthed && !order.serverId) {
      const clientOrderId = order.draftId ?? newId();
      const parkPayload = {
        id: clientOrderId,
        serviceType: order.type,
        payWhen: payWhenOf(order),
        tableNo: order.type === "dine-in" ? (order.table ?? undefined) : undefined,
        customerId: order.customer.id || undefined,
        customerName: order.customer.name,
        guests: order.guests,
        deliveryPhone: order.customer.phone,
        deliveryAddress: order.customer.address,
        deliveryZoneId: order.type === "delivery" ? (order.deliveryZoneId ?? undefined) : undefined,
        park: true,
        sendNow: false,
        lines: order.lines.map((l) => toApiLinePayload(l, l.qty, menu)),
      };
      const parkKey = getStableIdemKey("park_create_order", parkPayload);
      void apiPost<{
        order: {
          id: string;
          billNo: number;
          lines: Array<{ id: string; unitPrice?: number; detail?: string }>;
        };
      }>("/api/orders", parkPayload, { idempotencyKey: parkKey })
        .then((res) => {
          clearStableIdemKey("park_create_order", parkPayload);
          dispatch({
            type: "bindServer",
            localNumber,
            serverId: res.order.id,
            billNo: res.order.billNo,
            pendingSync: false,
            lineIds: order.lines
              .map((l, idx) => ({
                key: l.key,
                serverLineId: res.order.lines[idx]?.id ?? "",
                unitPrice: res.order.lines[idx]?.unitPrice,
                detail: res.order.lines[idx]?.detail,
              }))
              .filter((x) => x.serverLineId),
          });
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
        })
        .catch((err) => {
          if (!isLikelyNetworkError(err)) {
            clearStableIdemKey("park_create_order", parkPayload);
          }
          toast.error("Order held locally, but server park failed", {
            description: err instanceof ApiClientError ? err.message : "Will stay on this device.",
          });
        });
    }
    dispatch({ type: "hold", at: timeText(new Date()) });
    toast(`Order ${orderCode(order.number)} put on hold`, { description: orderLabel(order) });
  };

  const resumeOrder = (number: number) => {
    const target = state.held.find((h) => h.number === number);
    if (!target) return;
    if (session && !session.locked && target.serverId && !target.pendingSync) {
      void apiPatch(`/api/orders/${encodeURIComponent(target.serverId)}/park`, { parked: false })
        .then(() => {
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        })
        .catch((err) => {
          toast.error("Could not unpark order on server", {
            description: err instanceof ApiClientError ? err.message : undefined,
          });
        });
    }
    dispatch({ type: "resume", number });
  };

  return { order, totals, sendToKitchen, cancelSent, completePayment, sendAndKeepOpen, hold, resumeOrder };
}
