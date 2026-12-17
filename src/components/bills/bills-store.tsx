"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { usePos, type CartLine, type Order } from "@/components/pos/pos-store";
import { useTables } from "@/components/tables/tables-store";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useMenu } from "@/components/menu/menu-store";
import {
  billTotals,
  CLOSED_TODAY,
  OPEN_TABS,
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

/* ------------------------------------------------------------ closed bills (shared state) */

interface BillsState {
  closed: ClosedBill[];
  /** tables whose seeded tab has been settled, so a new party there starts a fresh bill */
  usedTabs: Set<string>;
  addClosed: (b: ClosedBill, fromTab?: string) => void;
  refund: (no: number, amount: number, reason: string) => void;
  /** discounts given to open bills from the Bills screen, by bill key (null clears it) */
  discounts: Record<string, number>;
  setDiscount: (key: string, pct: number | null) => void;
  /** items changed on open bills from the Bills screen, by bill key: the new lines and what changed */
  edits: Record<string, { lines?: BillLine[]; changes: BillChange[] }>;
  saveEdit: (key: string, lines: BillLine[], change: BillChange) => void;
  clearEdit: (key: string) => void;
  /** the bill moved to the terminal: its lines now come from the POS order, only the change history stays here */
  keepHistoryOnly: (key: string) => void;
}

const Ctx = createContext<BillsState | null>(null);

export const CASHIER = "Ali";

export const clockTime = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

export function BillsProvider({ children }: { children: ReactNode }) {
  const [closed, setClosed] = useState<ClosedBill[]>(CLOSED_TODAY);
  const [usedTabs, setUsedTabs] = useState<Set<string>>(new Set());
  const [discounts, setDiscounts] = useState<Record<string, number>>({});
  const [edits, setEdits] = useState<BillsState["edits"]>({});

  const addClosed = useCallback((b: ClosedBill, fromTab?: string) => {
    setClosed((l) => [b, ...l.filter((x) => x.no !== b.no)]);
    if (fromTab) setUsedTabs((s) => new Set(s).add(fromTab));
  }, []);

  const refund = useCallback((no: number, amount: number, reason: string) => {
    setClosed((l) => l.map((b) => (b.no === no ? { ...b, refunds: [...b.refunds, { amount, reason, at: clockTime(), by: CASHIER }] } : b)));
  }, []);

  const setDiscount = useCallback((key: string, pct: number | null) => {
    setDiscounts((d) => {
      const next = { ...d };
      if (pct === null) delete next[key];
      else next[key] = pct;
      return next;
    });
  }, []);

  const saveEdit = useCallback((key: string, lines: BillLine[], change: BillChange) => {
    setEdits((e) => ({ ...e, [key]: { lines, changes: [...(e[key]?.changes ?? []), change] } }));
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
    () => ({ closed, usedTabs, addClosed, refund, discounts, setDiscount, edits, saveEdit, clearEdit, keepHistoryOnly }),
    [closed, usedTabs, addClosed, refund, discounts, setDiscount, edits, saveEdit, clearEdit, keepHistoryOnly],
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
  /** closed bills only: paid before the meal */
  prepaid?: boolean;
  /** open bills only */
  billRequested?: boolean;
  minutesOpen?: number;
  /** open bills only: the POS order behind it, if it was rung up on the terminal */
  posNumber?: number;
}

export const posLines = (lines: CartLine[]): BillLine[] =>
  lines.map((l) => ({ name: l.name, detail: [l.variant, ...l.modifiers].filter(Boolean).join(" · ") || undefined, qty: l.qty, unit: l.unitPrice }));

/** A bill's history from the Bills screen and from the terminal together; undefined when there is none. */
export const mergeChanges = (a?: BillChange[], b?: BillChange[]) => (a?.length || b?.length ? [...(a ?? []), ...(b ?? [])] : undefined);

export function stateOf(b: ClosedBill): BillState {
  if (b.voided) return "voided";
  const refunded = refundedAmount(b);
  if (!refunded) return "paid";
  return refunded >= paidAmount(b) ? "refunded" : "part-refunded";
}

function fromClosed(b: ClosedBill): BillView {
  return {
    key: `c-${b.no}`,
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
    totals: billTotals(b.lines, b.type, b.discountPct, payKindOf(b)),
    payments: b.payments,
    refunds: b.refunds,
    voided: b.voided,
    changes: b.changes,
    prepaid: b.prepaid,
  };
}

function openFromOrder(o: Order, extra: Partial<BillView> = {}): BillView {
  const lines = posLines(o.lines);
  return {
    key: `pos-${o.number}`,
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

/** Every bill of the day: open ones from the floor and the terminal, then the closed ones. */
export function useAllBills(): BillView[] {
  const { closed, usedTabs, discounts, edits } = useBills();
  const { tables } = useTables();
  const { state } = usePos();

  return useMemo(() => {
    const orders = [state.order, ...state.held].filter((o) => o.lines.length);
    const open: BillView[] = [];

    // seated tables: their POS order if they have one, else the tab they ran up before the shift
    for (const t of tables) {
      if (t.status !== "occupied" && t.status !== "billing") continue;
      const order = orders.find((o) => o.type === "dine-in" && o.table === t.no);
      // already paid before the meal: nothing open unless they have ordered again
      if (t.prepaid && !order) continue;
      const tab = !usedTabs.has(t.no) ? OPEN_TABS[t.no] : undefined;
      const common = { table: t.no, guests: t.guests, server: t.server, billRequested: t.status === "billing", minutesOpen: t.mins, sortAt: -t.mins, opened: "" };
      if (order) {
        open.push(openFromOrder(order, { ...common, key: `t-${t.no}` }));
      } else {
        const lines = tab?.lines ?? [];
        open.push({
          key: `t-${t.no}`,
          no: tab?.no,
          state: "open",
          type: "dine-in",
          lines,
          discountPct: 0,
          totals: billTotals(lines, "dine-in"),
          payments: [],
          refunds: [],
          ...common,
        });
      }
    }
    // takeaway and delivery orders waiting on the terminal
    for (const o of orders) {
      if (o.type === "dine-in") continue;
      open.push(openFromOrder(o, { sortAt: 0, minutesOpen: 0 }));
    }

    // items changed and discounts given on the Bills screen win over what the order was rung up with
    for (const [i, b] of open.entries()) {
      const edit = edits[b.key];
      const pct = discounts[b.key] ?? b.discountPct;
      if (!edit && discounts[b.key] === undefined) continue;
      const lines = edit?.lines ?? b.lines;
      open[i] = { ...b, lines, changes: mergeChanges(edit?.changes, b.changes), discountPct: pct, totals: billTotals(lines, b.type, pct) };
    }

    const done = closed.map(fromClosed).sort((a, b) => b.sortAt - a.sortAt || (b.no ?? 0) - (a.no ?? 0));
    open.sort((a, b) => Number(b.billRequested) - Number(a.billRequested) || a.sortAt - b.sortAt);
    return [...open, ...done];
  }, [closed, usedTabs, discounts, edits, tables, state.order, state.held]);
}

/* ------------------------------------------------------------ actions that touch several stores */

export function useBillActions() {
  const { addClosed, refund, setDiscount, clearEdit, keepHistoryOnly } = useBills();
  const { state, dispatch } = usePos();
  const { items } = useMenu();
  const tables = useTables();
  const { recordSale } = useDashboard();

  /** Take payment for an open bill: it closes, the table goes to cleaning and the sale counts. */
  const settle = (b: BillView, payments: BillPayment[]) => {
    const no = b.no ?? b.posNumber ?? Math.floor(Date.now() / 1000) % 100000;
    const at = clockTime();
    addClosed(
      {
        no,
        type: b.type,
        table: b.table,
        customer: b.customer,
        guests: b.guests,
        server: b.server,
        cashier: CASHIER,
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
    if (b.table) tables.settle(b.table);
    setDiscount(b.key, null);
    clearEdit(b.key);
    const main = payments[0]?.method ?? "Cash";
    recordSale({ cashier: CASHIER, where: b.table ? `Table ${b.table}` : b.type === "takeaway" ? "Takeaway" : "Delivery", amount: b.totals.total, pay: main === "Foodpanda" ? "Online" : main, branch: "gulberg" });
    return no;
  };

  /** Cancel an open bill before any payment. It is kept on record as voided. */
  const voidOpen = (b: BillView, reason: string) => {
    const at = clockTime();
    const no = b.no ?? b.posNumber ?? Math.floor(Date.now() / 1000) % 100000;
    addClosed(
      {
        no,
        type: b.type,
        table: b.table,
        customer: b.customer,
        guests: b.guests,
        server: b.server,
        cashier: CASHIER,
        openedAt: b.opened || (b.minutesOpen ? timeAgo(b.minutesOpen) : at),
        closedAt: at,
        sortAt: nowMinutes(),
        lines: b.lines,
        discountPct: b.discountPct,
        payments: [],
        refunds: [],
        voided: { reason, by: CASHIER },
        changes: b.changes,
      },
      b.table,
    );
    if (b.posNumber) dispatch({ type: "close", number: b.posNumber });
    if (b.table) tables.settle(b.table);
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
      });
    }
    const rounds = b.lines.length ? Math.max(...b.lines.map((l) => l.round ?? 1)) : 0;
    dispatch({
      type: "loadBill",
      order: {
        number: b.no,
        type: b.type,
        table: b.table ?? null,
        guests: b.guests ?? 2,
        customer: { name: b.customer ?? "", phone: "", address: "" },
        lines,
        discountPct: b.discountPct,
        kots: rounds,
        payWhen: "after",
      },
    });
    // the terminal order is the bill from now on; keep only the history of what was changed here
    keepHistoryOnly(b.key);
    setDiscount(b.key, null);
    return true;
  };

  return { settle, voidOpen, refund, setDiscount, openOnTerminal };
}

/** "7:42 PM" for a bill opened this many minutes ago. */
export function timeAgo(mins: number) {
  return new Date(Date.now() - mins * 60_000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** A paid order from the POS terminal, written into today's bills. */
export function closedFromOrder(o: Order, payments: BillPayment[]): ClosedBill {
  const at = clockTime();
  return {
    no: o.number,
    type: o.type,
    table: o.table ?? undefined,
    customer: o.customer.name.trim() || undefined,
    guests: o.type === "dine-in" ? o.guests : undefined,
    cashier: CASHIER,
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
