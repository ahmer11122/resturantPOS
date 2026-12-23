"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePos, type CartLine, type Order } from "@/components/pos/pos-store";
import { useTables } from "@/components/tables/tables-store";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useMenu } from "@/components/menu/menu-store";
import { approveIf, askManagerToken } from "@/components/manager-approval";
import {
  apiGet,
  apiPatch,
  apiPost,
  ApiClientError,
  clearStableIdemKey,
  getStableIdemKey,
} from "@/lib/api-client";
import { isLikelyNetworkError } from "@/lib/offline/queue";
import { useSession } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { type PrintOutcomeEntry } from "@/lib/use-settings";
import { toast } from "@/lib/toast";
import {
  billTotals,
  paidAmount,
  refundedAmount,
  type BillChange,
  type BillLine,
  type BillMethod,
  type BillPayment,
  type BillTotals,
  type ClosedBill,
  payKindOf,
} from "@/lib/bills-data";
import type { ServiceType } from "@/lib/pos-data";

/* ------------------------------------------------------------ server DTO adapter */

interface ServerBillLineDto {
  id: string;
  name: string;
  detail: string;
  unitPrice: number;
  qty: number;
  voidedQty?: number;
  voidReason?: string | null;
  roundNo: number;
}

export interface BillChangeLogDto {
  id: string;
  kind: string;
  summary: string;
  reason: string | null;
  amount: number | null;
  actorId: string | null;
  actorName: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  createdAt: number;
}

export interface RemovedBillLine {
  name: string;
  detail?: string;
  qty: number;
  reason?: string;
}

export interface SettleResult {
  no: number;
  printWarnings?: string[];
  printResults?: PrintOutcomeEntry[];
}

interface ServerPaymentDto {
  id: string;
  method: "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank" | "Account" | "Foodpanda" | "GiftVoucher";
  amount: number;
  tendered: number | null;
}

interface ServerRefundDto {
  id: string;
  amount: number;
  reason: string;
  actorName: string | null;
  createdAt: number;
}

interface ServerBillDto {
  id: string;
  billNo: number;
  serviceType: "dine-in" | "takeaway" | "delivery" | "foodpanda";
  status: "open" | "parked" | "closed" | "cancelled" | "voided";
  tableNo: string | null;
  customerName: string;
  guests: number;
  serverName: string | null;
  cashierName: string | null;
  voidedByName: string | null;
  voidReason: string | null;
  subtotal: number;
  discountPct: number;
  discountAmount: number;
  serviceCharge: number;
  packagingFee: number;
  deliveryFee: number;
  taxBps: number;
  taxAmount: number;
  roundOff: number;
  total: number;
  tipAmount?: number;
  prepaid: boolean;
  openedAt: number;
  closedAt: number | null;
  lines: ServerBillLineDto[];
  payments: ServerPaymentDto[];
  refunds: ServerRefundDto[];
  changes?: BillChangeLogDto[];
}

function fmtClock(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

function minutesOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

function mapServerMethod(m: ServerPaymentDto["method"]): BillMethod {
  return m === "GiftVoucher" ? "Coupon" : m;
}

function mapServiceType(t: ServerBillDto["serviceType"]): ServiceType {
  return t === "foodpanda" ? "delivery" : t;
}

function buildFrozenTotals(b: ServerBillDto): BillTotals {
  const items = b.lines.reduce((acc, l) => acc + l.qty, 0);
  const serviceBase = Math.max(0, b.subtotal - b.discountAmount);
  const servicePct =
    b.serviceCharge > 0 && serviceBase > 0
      ? Math.round((b.serviceCharge / serviceBase) * 1000) / 10
      : 0;
  return {
    items,
    subtotal: b.subtotal,
    discount: b.discountAmount,
    service: b.serviceCharge,
    servicePct,
    packaging: b.packagingFee,
    delivery: b.deliveryFee,
    freeDelivery: false,
    tax: b.taxAmount,
    taxPct: b.taxBps / 100,
    inclusive: false,
    roundOff: b.roundOff,
    total: b.total,
  };
}

function extractRemovedLines(lines: ServerBillLineDto[]): RemovedBillLine[] {
  return lines
    .filter((l) => (l.voidedQty ?? 0) > 0)
    .map((l) => ({
      name: l.name,
      detail: l.detail || undefined,
      qty: l.voidedQty!,
      reason: l.voidReason ?? undefined,
    }));
}

interface ExtendedClosedBill extends ClosedBill {
  frozenTotals?: BillTotals;
  removedLines?: RemovedBillLine[];
  auditChanges?: BillChangeLogDto[];
}

function serverToClosedBill(b: ServerBillDto): ExtendedClosedBill {
  const closedMs = b.closedAt ?? b.openedAt;
  const activeLines = b.lines
    .filter((l) => l.qty > 0)
    .map((l) => ({
      serverLineId: l.id,
      name: l.name,
      detail: l.detail || undefined,
      qty: l.qty,
      unit: l.unitPrice,
      round: l.roundNo,
    }));
  const removedLines = extractRemovedLines(b.lines);
  return {
    no: b.billNo,
    type: mapServiceType(b.serviceType),
    table: b.tableNo ?? undefined,
    customer: b.customerName.trim() || undefined,
    guests: b.serviceType === "dine-in" ? b.guests : undefined,
    server: b.serverName ?? undefined,
    cashier: b.cashierName ?? "",
    openedAt: fmtClock(b.openedAt),
    closedAt: fmtClock(closedMs),
    sortAt: minutesOfDay(closedMs),
    lines: activeLines,
    discountPct: b.discountPct,
    frozenTotals: buildFrozenTotals(b),
    removedLines: removedLines.length > 0 ? removedLines : undefined,
    auditChanges: b.changes?.length ? b.changes : undefined,
    payments: b.payments.map((p) => ({
      method: mapServerMethod(p.method),
      amount: p.amount,
      tendered: p.tendered ?? undefined,
    })),
    refunds: b.refunds.map((r) => ({
      amount: r.amount,
      reason: r.reason,
      at: fmtClock(r.createdAt),
      by: r.actorName ?? "",
    })),
    voided:
      b.status === "voided" || b.status === "cancelled"
        ? { reason: b.voidReason ?? "Voided", by: b.voidedByName ?? "" }
        : undefined,
    prepaid: b.prepaid || undefined,
  };
}

/* ------------------------------------------------------------ closed bills (shared state) */

interface BillsState {
  closed: ExtendedClosedBill[];
  /** Live open/parked server bills from `GET /api/bills` */
  openBills: BillView[];
  /** True once `GET /api/bills` has answered with authoritative server data */
  isServerBacked: boolean;
  /** Whether the current signed-in session has permission to read bills */
  canReadBills: boolean;
  /** Loading state for the server bills query */
  isLoading: boolean;
  /** Error state for the server bills query */
  isError: boolean;
  /** Retry fetching bills from the server */
  refetch: () => void;
  /** DB `orders.id` indexed by `billNo` for live SQLite bills */
  serverIdByBillNo: Record<number, string>;
  addClosed: (b: ClosedBill, fromTab?: string) => void;
  refund: (no: number, amount: number, reason: string) => Promise<boolean>;
  /** discounts given to open bills from the Bills screen, by bill key (null clears it) */
  discounts: Record<string, number>;
  setDiscount: (key: string, pct: number | null) => void;
  /** items changed on open bills from the Bills screen, by bill key: the new lines and what changed */
  edits: Record<string, { lines?: BillLine[]; changes: BillChange[] }>;
  saveEdit: (key: string, lines: BillLine[] | undefined, change: BillChange) => void;
  clearEdit: (key: string) => void;
  /** the bill moved to the terminal: its lines now come from the POS order, only the change history stays here */
  keepHistoryOnly: (key: string) => void;
}

const Ctx = createContext<BillsState | null>(null);

/** @deprecated Kept temporarily for external `use-order-actions.ts` until Wave 2 merge removes it. */
export const CASHIER = "";

export const clockTime = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

function serverToOpenBillView(b: ServerBillDto): BillView {
  const lines: BillLine[] = b.lines
    .filter((l) => l.qty > 0)
    .map((l) => ({
      serverLineId: l.id,
      name: l.name,
      detail: l.detail || undefined,
      qty: l.qty,
      unit: l.unitPrice,
      round: l.roundNo,
    }));
  const removedLines = extractRemovedLines(b.lines);
  const type = mapServiceType(b.serviceType);
  const minutesOpen = Math.max(0, Math.floor((Date.now() - b.openedAt) / 60_000));
  return {
    key: b.tableNo ? `t-${b.tableNo}` : `srv-${b.billNo}`,
    serverId: b.id,
    no: b.billNo,
    state: "open",
    type,
    table: b.tableNo ?? undefined,
    customer: b.customerName.trim() || undefined,
    guests: b.serviceType === "dine-in" ? b.guests : undefined,
    server: b.serverName ?? undefined,
    cashier: b.cashierName ?? undefined,
    opened: fmtClock(b.openedAt),
    sortAt: -minutesOpen,
    lines,
    removedLines: removedLines.length > 0 ? removedLines : undefined,
    auditChanges: b.changes?.length ? b.changes : undefined,
    discountPct: b.discountPct,
    totals: buildFrozenTotals(b),
    payments: [],
    refunds: [],
    minutesOpen,
  };
}

export function BillsProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const isAuthed = Boolean(session && !session.locked);
  const canReadBills = Boolean(
    isAuthed &&
      (session?.perms?.includes("orders") || session?.perms?.includes("reports")),
  );

  const billsQuery = useQuery({
    queryKey: ["bills"],
    queryFn: () => apiGet<{ bills: ServerBillDto[] }>("/api/bills"),
    enabled: canReadBills,
    staleTime: 10_000,
  });
  const { refetch: billsRefetch } = billsQuery;

  const [localClosed, setLocalClosed] = useState<ClosedBill[]>([]);
  const [discounts, setDiscounts] = useState<Record<string, number>>({});
  const [edits, setEdits] = useState<BillsState["edits"]>({});

  const serverIdByBillNo = useMemo(() => {
    const map: Record<number, string> = {};
    for (const b of billsQuery.data?.bills ?? []) {
      map[b.billNo] = b.id;
    }
    return map;
  }, [billsQuery.data]);

  const isServerBacked = billsQuery.isSuccess;
  const isLoading = canReadBills && billsQuery.isLoading;
  const isError = canReadBills && billsQuery.isError;
  const refetch = useCallback(() => {
    void billsRefetch();
  }, [billsRefetch]);

  const closed = useMemo(() => {
    if (isAuthed) {
      if (!billsQuery.isSuccess) return [];
      return billsQuery.data.bills
        .filter((b) => b.status === "closed" || b.status === "voided" || b.status === "cancelled")
        .map(serverToClosedBill);
    }
    return localClosed;
  }, [isAuthed, billsQuery.isSuccess, billsQuery.data, localClosed]);

  const openBills = useMemo(() => {
    if (!billsQuery.isSuccess) return [];
    return billsQuery.data.bills
      .filter((b) => b.status === "open" || b.status === "parked")
      .map(serverToOpenBillView);
  }, [billsQuery.isSuccess, billsQuery.data]);

  const addClosed = useCallback((b: ClosedBill) => {
    setLocalClosed((l) => [b, ...l.filter((x) => x.no !== b.no)]);
  }, []);

  const refund = useCallback(
    async (no: number, amount: number, reason: string): Promise<boolean> => {
      const cfg = getSettings();
      const serverId = serverIdByBillNo[no];
      const actor = session?.member?.name ?? "";

      if (!serverId) {
        const needsLocalPin = cfg.refundsNeedManager && session?.member?.role !== "manager";
        if (
          !(await approveIf(
            needsLocalPin,
            `Approve a Rs ${amount.toLocaleString("en-PK")} refund`,
            `Bill #${no} · ${reason}`,
            "refund",
          ))
        ) {
          return false;
        }
        setLocalClosed((l) =>
          l.map((b) =>
            b.no === no
              ? { ...b, refunds: [...b.refunds, { amount, reason, at: clockTime(), by: actor }] }
              : b,
          ),
        );
        return true;
      }

      const refundPayload = { amount, reason };
      const refundScope = `bills_refund:${serverId}`;
      const refundIdemKey = getStableIdemKey(refundScope, refundPayload);
      try {
        let approvalToken: string | undefined;
        const needsToken =
          session?.member?.role !== "manager" &&
          (!session?.perms?.includes("refunds") || cfg.refundsNeedManager);
        if (needsToken) {
          const approved = await askManagerToken({
            title: `Approve a Rs ${amount.toLocaleString("en-PK")} refund`,
            detail: `Bill #${no} · ${reason}`,
            action: "refund",
            entityId: serverId,
            maxAmount: amount,
          });
          if (!approved) return false;
          approvalToken = approved.approvalToken;
        }

        await apiPost(
          `/api/bills/${encodeURIComponent(serverId)}/refund`,
          refundPayload,
          { idempotencyKey: refundIdemKey, approvalToken },
        );
        clearStableIdemKey(refundScope, refundPayload);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["bills"] }),
          queryClient.invalidateQueries({ queryKey: ["shift", "current"] }),
          queryClient.invalidateQueries({ queryKey: ["reports", "overview"] }),
        ]);
        return true;
      } catch (err) {
        if (!isLikelyNetworkError(err)) {
          clearStableIdemKey(refundScope, refundPayload);
        }
        const message = err instanceof ApiClientError ? err.message : "Could not record refund";
        toast.error(message);
        return false;
      }
    },
    [serverIdByBillNo, session, queryClient],
  );

  const setDiscount = useCallback((key: string, pct: number | null) => {
    setDiscounts((d) => {
      const next = { ...d };
      if (pct === null) delete next[key];
      else next[key] = pct;
      return next;
    });
  }, []);

  const saveEdit = useCallback((key: string, lines: BillLine[] | undefined, change: BillChange) => {
    setEdits((e) => ({
      ...e,
      [key]: {
        ...(lines ? { lines } : {}),
        changes: [...(e[key]?.changes ?? []), change],
      },
    }));
  }, []);

  const clearEdit = useCallback((key: string) => {
    setEdits((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  }, []);

  const keepHistoryOnly = useCallback((key: string) => {
    setEdits((e) => (e[key]?.lines ? { ...e, [key]: { changes: e[key].changes } } : e));
  }, []);

  const value = useMemo(
    () => ({
      closed,
      openBills,
      isServerBacked,
      canReadBills,
      isLoading,
      isError,
      refetch,
      serverIdByBillNo,
      addClosed,
      refund,
      discounts,
      setDiscount,
      edits,
      saveEdit,
      clearEdit,
      keepHistoryOnly,
    }),
    [
      closed,
      openBills,
      isServerBacked,
      canReadBills,
      isLoading,
      isError,
      refetch,
      serverIdByBillNo,
      addClosed,
      refund,
      discounts,
      setDiscount,
      edits,
      saveEdit,
      clearEdit,
      keepHistoryOnly,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBills() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useBills must be used inside <BillsProvider>");
  return ctx;
}

/* ------------------------------------------------------------ one row on the Bills screen */

export type BillState = "open" | "paid" | "part-refunded" | "refunded" | "voided";

export interface BillView {
  /** stable list key */
  key: string;
  /** DB `orders.id` when backed by SQLite */
  serverId?: string;
  no?: number;
  state: BillState;
  type: ServiceType;
  table?: string;
  customer?: string;
  guests?: number;
  server?: string;
  cashier?: string;
  opened: string;
  closed?: string;
  /** for ordering: minutes after midnight the bill closed; open bills use minus how long they have been open */
  sortAt: number;
  lines: BillLine[];
  discountPct: number;
  totals: BillTotals;
  payments: BillPayment[];
  refunds: ClosedBill["refunds"];
  voided?: ClosedBill["voided"];
  /** items added or taken off after the first order */
  changes?: BillChange[];
  /** persisted server voided lines (qty removed + reason) so they remain visible after reload */
  removedLines?: RemovedBillLine[];
  /** persisted server audit trail for this bill */
  auditChanges?: BillChangeLogDto[];
  /** closed bills only: paid before the meal */
  prepaid?: boolean;
  /** open bills only */
  billRequested?: boolean;
  minutesOpen?: number;
  /** open bills only: the POS order behind it, if it was rung up on the terminal */
  posNumber?: number;
}

export const posLines = (lines: CartLine[]): BillLine[] =>
  lines.map((l) => ({ serverLineId: l.serverLineId, name: l.name, detail: [l.variant, ...l.modifiers].filter(Boolean).join(" · ") || undefined, qty: l.qty, unit: l.unitPrice }));

/** A bill's history from the Bills screen and from the terminal together; undefined when there is none. */
export const mergeChanges = (a?: BillChange[], b?: BillChange[]) => (a?.length || b?.length ? [...(a ?? []), ...(b ?? [])] : undefined);

export function stateOf(b: ClosedBill): BillState {
  if (b.voided) return "voided";
  const refunded = refundedAmount(b);
  if (!refunded) return "paid";
  return refunded >= paidAmount(b) ? "refunded" : "part-refunded";
}

function fromClosed(b: ExtendedClosedBill, serverId?: string): BillView {
  return {
    key: `c-${b.no}`,
    serverId,
    no: b.no,
    state: stateOf(b),
    type: b.type,
    table: b.table,
    customer: b.customer,
    guests: b.guests,
    server: b.server,
    cashier: b.cashier,
    opened: b.openedAt,
    closed: b.closedAt,
    sortAt: b.sortAt,
    lines: b.lines,
    discountPct: b.discountPct,
    totals: b.frozenTotals ?? billTotals(b.lines, b.type, b.discountPct, payKindOf(b)),
    payments: b.payments,
    refunds: b.refunds,
    voided: b.voided,
    changes: b.changes,
    removedLines: b.removedLines,
    auditChanges: b.auditChanges,
    prepaid: b.prepaid,
  };
}

function openFromOrder(o: Order, extra: Partial<BillView> = {}): BillView {
  const lines = posLines(o.lines);
  return {
    key: `pos-${o.number}`,
    serverId: o.serverId,
    no: o.number,
    state: "open",
    type: o.type,
    table: o.table ?? undefined,
    customer: o.customer.name.trim() || undefined,
    guests: o.type === "dine-in" ? o.guests : undefined,
    opened: "",
    sortAt: 0,
    lines,
    discountPct: o.discountPct,
    totals: billTotals(lines, o.type, o.discountPct),
    payments: [],
    refunds: [],
    posNumber: o.number,
    changes: o.changes,
    ...extra,
  };
}

/** Every bill of the day: open ones from the server/floor/terminal, then the closed ones. */
export function useAllBills(): BillView[] {
  const session = useSession();
  const isAuthed = Boolean(session && !session.locked);
  const { closed, openBills, isServerBacked, serverIdByBillNo, discounts, edits } = useBills();
  const { tables } = useTables();
  const { state } = usePos();

  return useMemo(() => {
    const orders = [state.order, ...state.held].filter((o) => o.lines.length);
    const open: BillView[] = [];

    if (isServerBacked) {
      const seenOrderNos = new Set<number>();
      const seenServerIds = new Set<string>();
      for (const sb of openBills) {
        if (sb.serverId) seenServerIds.add(sb.serverId);
        if (sb.no) seenOrderNos.add(sb.no);
        const matchingOrder = orders.find(
          (o) =>
            (sb.serverId && o.serverId === sb.serverId) ||
            (sb.no && o.number === sb.no),
        );
        const tableRow = sb.table ? tables.find((t) => t.no === sb.table) : undefined;
        const merged = matchingOrder
          ? openFromOrder(matchingOrder, {
              ...sb,
              key: sb.key,
              posNumber: matchingOrder.number,
              billRequested: tableRow?.status === "billing",
              minutesOpen: tableRow?.mins ?? sb.minutesOpen,
              sortAt: -(tableRow?.mins ?? sb.minutesOpen ?? 0),
            })
          : {
              ...sb,
              billRequested: tableRow?.status === "billing",
            };
        open.push(merged);
      }
      // Also surface local unsent POS orders not yet persisted on the server
      for (const o of orders) {
        if (o.serverId && seenServerIds.has(o.serverId)) continue;
        if (!o.serverId && seenOrderNos.has(o.number)) continue;
        open.push(
          openFromOrder(o, {
            key: o.type === "dine-in" && o.table ? `t-${o.table}` : `pos-${o.number}`,
            sortAt: 0,
            minutesOpen: 0,
          }),
        );
      }
    } else if (isAuthed) {
      // Never render fabricated fallback bills when authenticated query is disabled, loading, or failed
      return [];
    } else {
      // Unauthenticated local preview: surface only actual local POS orders
      for (const o of orders) {
        open.push(
          openFromOrder(o, {
            key: o.type === "dine-in" && o.table ? `t-${o.table}` : `pos-${o.number}`,
            sortAt: 0,
            minutesOpen: 0,
          }),
        );
      }
    }

    // items changed and discounts given on the Bills screen win over what the order was rung up with
    for (const [i, b] of open.entries()) {
      const edit = edits[b.key];
      const pct = discounts[b.key] ?? b.discountPct;
      if (!edit && discounts[b.key] === undefined) continue;
      const lines = edit?.lines ?? b.lines;
      open[i] = { ...b, lines, changes: mergeChanges(edit?.changes, b.changes), discountPct: pct, totals: billTotals(lines, b.type, pct) };
    }

    const done = closed
      .map((b) => fromClosed(b, serverIdByBillNo[b.no]))
      .sort((a, b) => b.sortAt - a.sortAt || (b.no ?? 0) - (a.no ?? 0));
    open.sort((a, b) => Number(b.billRequested) - Number(a.billRequested) || a.sortAt - b.sortAt);
    return [...open, ...done];
  }, [isAuthed, closed, openBills, isServerBacked, serverIdByBillNo, discounts, edits, tables, state.order, state.held]);
}

/* ------------------------------------------------------------ actions that touch several stores */

export function useBillActions() {
  const queryClient = useQueryClient();
  const session = useSession();
  const { addClosed, openBills, refund, setDiscount, clearEdit, keepHistoryOnly, serverIdByBillNo } = useBills();
  const { state, dispatch } = usePos();
  const { items } = useMenu();
  const tables = useTables();
  const { branch, recordSale } = useDashboard();
  const actorName = session?.member?.name ?? "";

  /** Apply or remove a discount on an open bill, persisting to SQLite with scoped manager approval when needed. */
  const applyDiscount = async (b: BillView, value: number): Promise<boolean> => {
    const cfg = getSettings();
    const serverId = b.serverId ?? (b.no ? serverIdByBillNo[b.no] : undefined);
    const isAuthed = Boolean(session && !session.locked);

    if (isAuthed && serverId) {
      let approvalToken: string | undefined;
      const needsToken =
        value > 0 &&
        session?.member?.role !== "manager" &&
        (!session?.perms?.includes("discounts") || value > cfg.discountMax);
      if (needsToken) {
        const approved = await askManagerToken({
          title: `Approve a ${value}% discount`,
          detail: `Bill #${b.no ?? ""} · above allowed limit`,
          action: "discount",
          entityId: serverId,
          params: { discountPct: value },
        });
        if (!approved) return false;
        approvalToken = approved.approvalToken;
      }
      try {
        await apiPatch(
          `/api/orders/${encodeURIComponent(serverId)}/discount`,
          { discountPct: value },
          { approvalToken },
        );
        setDiscount(b.key, null);
        if (state.order.serverId === serverId) {
          dispatch({ type: "discount", value, serverDiscountPct: value });
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["bills"] }),
          queryClient.invalidateQueries({ queryKey: ["orders", "open"] }),
        ]);
        return true;
      } catch (err) {
        const msg = err instanceof ApiClientError ? err.message : "Could not apply discount";
        toast.error(msg);
        return false;
      }
    }

    if (
      !(await approveIf(
        value > cfg.discountMax,
        `Approve a ${value}% discount`,
        `Above the ${cfg.discountMax}% cashiers can give`,
        "discount",
      ))
    ) {
      return false;
    }
    setDiscount(b.key, value);
    if (b.posNumber && state.order.number === b.posNumber) {
      dispatch({ type: "discount", value });
    }
    return true;
  };

  /** Take payment for an open bill (supports multi-tender split payments). Awaits server before updating local state. */
  const settle = async (b: BillView, payments: BillPayment[]): Promise<SettleResult | null> => {
    const no = b.no ?? b.posNumber ?? Math.floor(Date.now() / 1000) % 100000;
    const at = clockTime();
    const serverId = b.serverId ?? (b.no ? serverIdByBillNo[b.no] : undefined);
    let printWarnings: string[] | undefined;
    let printResults: PrintOutcomeEntry[] | undefined;

    if (serverId && payments.length > 0) {
      if (payments.some((p) => p.method === "Coupon")) {
        toast.error("Redeem gift vouchers and promo codes from the POS payment screen.");
        return null;
      }

      const cfg = getSettings();
      const serverBill = openBills.find((x) => x.serverId === serverId);
      const unpersistedDiscount = b.discountPct > 0 && b.discountPct !== (serverBill?.discountPct ?? 0);
      const needsToken =
        unpersistedDiscount &&
        session?.member?.role !== "manager" &&
        (!session?.perms?.includes("discounts") || b.discountPct > cfg.discountMax);
      let approvalToken: string | undefined;
      if (needsToken) {
        const approved = await askManagerToken({
          title: `Approve a ${b.discountPct}% discount`,
          detail: `Bill #${no}`,
          action: "discount",
          entityId: serverId,
          params: { discountPct: b.discountPct },
        });
        if (!approved) return null;
        approvalToken = approved.approvalToken;
      }

      const apiPayments = payments.map((p) => ({
        method: p.method,
        amount: Math.round(p.amount),
        ...(p.tendered !== undefined ? { tendered: Math.round(p.tendered) } : {}),
      }));
      const payBody =
        apiPayments.length === 1
          ? {
              method: apiPayments[0].method,
              ...(apiPayments[0].tendered !== undefined ? { tendered: apiPayments[0].tendered } : {}),
              discountPct: b.discountPct,
            }
          : {
              payments: apiPayments,
              discountPct: b.discountPct,
            };
      const payScope = `bills_pay:${serverId}`;
      const payIdemKey = getStableIdemKey(payScope, payBody);
      try {
        const res = await apiPost<{
          printWarnings?: string[];
          printResults?: PrintOutcomeEntry[];
        }>(
          `/api/orders/${encodeURIComponent(serverId)}/pay`,
          payBody,
          { idempotencyKey: payIdemKey, approvalToken },
        );
        printWarnings = res.printWarnings;
        printResults = res.printResults;
        clearStableIdemKey(payScope, payBody);
        void queryClient.invalidateQueries({ queryKey: ["bills"] });
        void queryClient.invalidateQueries({ queryKey: ["tables"] });
        void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
        void queryClient.invalidateQueries({ queryKey: ["shift", "current"] });
        void queryClient.invalidateQueries({ queryKey: ["reports", "overview"] });
      } catch (err) {
        if (!isLikelyNetworkError(err)) {
          clearStableIdemKey(payScope, payBody);
        }
        if (err instanceof ApiClientError && err.code === "ORDER_NOT_OPEN") {
          void queryClient.invalidateQueries({ queryKey: ["bills"] });
          void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
          void queryClient.invalidateQueries({ queryKey: ["tables"] });
        }
        const msg = err instanceof ApiClientError ? err.message : "Server payment failed";
        toast.error(msg);
        return null;
      }
    }

    addClosed(
      {
        no,
        type: b.type,
        table: b.table,
        customer: b.customer,
        guests: b.guests,
        server: b.server,
        cashier: actorName,
        openedAt: b.opened || (b.minutesOpen ? timeAgo(b.minutesOpen) : at),
        closedAt: at,
        sortAt: nowMinutes(),
        lines: b.lines,
        discountPct: b.discountPct,
        payments,
        refunds: [],
        changes: b.changes,
      },
      b.table,
    );
    if (b.posNumber) dispatch({ type: "close", number: b.posNumber });
    // Server `/pay` already transitions the dining table per `autoFreeTable`; avoid overwriting it to "cleaning".
    if (b.table && !serverId) tables.settle(b.table);
    setDiscount(b.key, null);
    clearEdit(b.key);
    const main = payments[0]?.method ?? "Cash";
    const collected = payments.length ? payments.reduce((a, p) => a + p.amount, 0) : b.totals.total;
    recordSale({
      cashier: actorName,
      where: b.table ? `Table ${b.table}` : b.type === "takeaway" ? "Takeaway" : "Delivery",
      amount: collected,
      pay: main === "Foodpanda" ? "Online" : main,
      branch: branch.id,
    });
    return { no, printWarnings, printResults };
  };

  /** Cancel an open bill before any payment. Awaits server confirmation before clearing local state. */
  const voidOpen = async (
    b: BillView,
    reason: string,
    opts?: { skipServer?: boolean },
  ): Promise<number | null> => {
    const cfg = getSettings();
    const at = clockTime();
    const no = b.no ?? b.posNumber ?? Math.floor(Date.now() / 1000) % 100000;
    const serverId = b.serverId ?? (b.no ? serverIdByBillNo[b.no] : undefined);

    if (serverId && !opts?.skipServer) {
      try {
        let approvalToken: string | undefined;
        const needsToken =
          session?.member?.role !== "manager" &&
          (!session?.perms?.includes("voids") || (cfg.pinVoids && b.totals.total > cfg.voidLimit));
        if (needsToken) {
          const maxAmount = Math.max(b.totals.total, billTotals(b.lines, b.type, 0).total);
          const approved = await askManagerToken({
            title: `Void bill #${no}`,
            detail: reason,
            action: "void",
            entityId: serverId,
            maxAmount,
          });
          if (!approved) return null;
          approvalToken = approved.approvalToken;
        }
        await apiPost(
          `/api/bills/${encodeURIComponent(serverId)}/void`,
          { reason },
          { approvalToken },
        );
        await queryClient.invalidateQueries({ queryKey: ["bills"] });
        await queryClient.invalidateQueries({ queryKey: ["tables"] });
        await queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
      } catch (err) {
        const msg = err instanceof ApiClientError ? err.message : "Could not void bill";
        toast.error(msg);
        return null;
      }
    } else if (!serverId && !opts?.skipServer) {
      const needsPin =
        cfg.pinVoids && b.totals.total > cfg.voidLimit && session?.member?.role !== "manager";
      if (!(await approveIf(needsPin, `Approve voiding bill #${no}`, reason, "void"))) {
        return null;
      }
    }

    addClosed(
      {
        no,
        type: b.type,
        table: b.table,
        customer: b.customer,
        guests: b.guests,
        server: b.server,
        cashier: actorName,
        openedAt: b.opened || (b.minutesOpen ? timeAgo(b.minutesOpen) : at),
        closedAt: at,
        sortAt: nowMinutes(),
        lines: b.lines,
        discountPct: b.discountPct,
        payments: [],
        refunds: [],
        voided: { reason, by: actorName },
        changes: b.changes,
      },
      b.table,
    );
    if (b.posNumber) dispatch({ type: "close", number: b.posNumber });
    // Server `/void` already updates table status ("cleaning" if sent items else "available").
    if (b.table && !serverId) tables.settle(b.table);
    setDiscount(b.key, null);
    clearEdit(b.key);
    return no;
  };

  /**
   * Put an open bill on the order terminal so more can be added to it: same bill number, same table,
   * everything already on it counted as sent to the kitchen, so only new items make the next KOT.
   * Returns false when the bill cannot go there (nothing to identify it by).
   */
  const openOnTerminal = (b: BillView) => {
    if (b.posNumber) {
      if (state.order.number !== b.posNumber) dispatch({ type: "resume", number: b.posNumber });
      return true;
    }
    if (!b.no) {
      if (b.table) dispatch({ type: "openTable", table: b.table, guests: b.guests ?? 2 });
      return Boolean(b.table);
    }
    const lines: CartLine[] = [];
    for (const l of b.lines) {
      const item = items.find((i) => i.name === l.name);
      const parts = l.detail ? l.detail.split(" · ") : [];
      const variant = item?.variants?.find((v) => v.label === parts[0]);
      const mods = variant ? parts.slice(1) : parts;
      const modIds = mods.map((m) => item?.modifiers?.flatMap((g) => g.options).find((o) => o.label === m)?.id ?? m);
      const key = [item?.id ?? l.name, variant?.id, ...modIds].filter(Boolean).join("|");
      const same = lines.find((x) => x.key === key);
      if (same) {
        same.qty += l.qty;
        same.sentQty += l.qty;
        continue;
      }
      lines.push({
        key,
        itemId: item?.id ?? l.name,
        name: l.name,
        emoji: item?.emoji ?? "🍽️",
        station: item?.station ?? "Kitchen",
        variant: variant?.label,
        modifiers: mods,
        unitPrice: l.unit,
        qty: l.qty,
        sentQty: l.qty,
        serverLineId: l.serverLineId,
        isCustom: !item,
      });
    }
    const rounds = b.lines.length ? Math.max(...b.lines.map((l) => l.round ?? 1)) : 0;
    dispatch({
      type: "loadBill",
      order: {
        serverId: b.serverId,
        number: b.no,
        type: b.type,
        table: b.table ?? null,
        guests: b.guests ?? 2,
        customer: { name: b.customer ?? "", phone: "", address: "" },
        lines,
        discountPct: b.discountPct,
        serverDiscountPct: b.discountPct,
        kots: rounds,
        payWhen: "after",
      },
    });
    // the terminal order is the bill from now on; keep only the history of what was changed here
    keepHistoryOnly(b.key);
    setDiscount(b.key, null);
    return true;
  };

  return { settle, voidOpen, refund, setDiscount, applyDiscount, openOnTerminal };
}

/** "7:42 PM" for a bill opened this many minutes ago. */
export function timeAgo(mins: number) {
  return new Date(Date.now() - mins * 60_000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** A paid order from the POS terminal, written into today's bills. */
export function closedFromOrder(o: Order, payments: BillPayment[], cashierName = ""): ClosedBill {
  const at = clockTime();
  return {
    no: o.number,
    type: o.type,
    table: o.table ?? undefined,
    customer: o.customer.name.trim() || undefined,
    guests: o.type === "dine-in" ? o.guests : undefined,
    cashier: cashierName,
    openedAt: at,
    closedAt: at,
    sortAt: nowMinutes(),
    lines: posLines(o.lines),
    discountPct: o.discountPct,
    payments,
    refunds: [],
  };
}

export type { BillMethod };
