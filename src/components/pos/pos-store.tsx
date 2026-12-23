"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet } from "@/lib/api-client";
import type { BillChange } from "@/lib/bills-data";
import { newId } from "@/lib/id";
import type { MenuItem } from "@/lib/menu-data";
import { listOutboxItems, subscribeOutbox, subscribeOutboxDiscard } from "@/lib/offline/queue";
import { priceOrder, type PayKind, type Priced } from "@/lib/pricing";
import { useSession } from "@/lib/session";
import { getSettings, type Settings } from "@/lib/settings";
import { happyHourNow, KIND_OF, timeText, useSettings } from "@/lib/use-settings";
import { useMenu } from "@/components/menu/menu-store";

export type OrderType = "dine-in" | "takeaway" | "delivery";

export interface CartLine {
  key: string; // item + variant + modifiers, so identical picks stack
  itemId: string;
  name: string;
  emoji: string;
  station: string;
  variant?: string;
  modifiers: string[];
  unitPrice: number;
  qty: number;
  sentQty: number; // already sent to the kitchen
  note?: string;
  /** DB `order_lines.id` once synced to the server */
  serverLineId?: string;
  /** true for open-price manual items (`menu_item_id = null`) */
  isCustom?: boolean;
}

export interface Customer {
  id?: string;
  name: string;
  phone: string;
  address: string;
  loyaltyPoints?: number;
}

export interface DeliveryZoneSelection {
  id: string;
  name: string;
  fee: number;
  minOrder: number;
  freeAbove: number | null;
}

/** when the guest pays: before the food is made, or after they have eaten */
export type PayWhen = "before" | "after";

export interface Order {
  /** DB `orders.id` once persisted to SQLite */
  serverId?: string;
  /** True while an offline create/send-round for this order is queued in IndexedDB */
  pendingSync?: boolean;
  /** Locally edited metadata fields not yet confirmed by the server */
  localEdits?: Partial<
    Record<"type" | "table" | "guests" | "customer" | "deliveryZoneId" | "discountPct" | "payWhen", true>
  >;
  /** Stable client-generated order ID used when creating the order on the server so pre-create approval tokens match `entityId`. */
  draftId?: string;
  /** Last `discountPct` confirmed persisted on the server (`orders.discountPct` in SQLite). */
  serverDiscountPct?: number;
  /** Scoped single-use manager approval token for an unsent draft discount. */
  discountApproval?: { pct: number; token: string; expiresAt: number };
  /** the cashier's choice; unset means the usual one for the order type (see payWhenOf) */
  payWhen?: PayWhen;
  number: number;
  type: OrderType;
  table: string | null;
  guests: number;
  customer: Customer;
  deliveryZoneId?: string | null;
  deliveryZone?: DeliveryZoneSelection | null;
  lines: CartLine[];
  discountPct: number;
  /** how many kitchen tickets (KOTs) this order has produced */
  kots: number;
  /** food taken off after the kitchen had it, with the reason; goes onto the bill's history */
  changes?: BillChange[];
}

export interface HeldOrder extends Order {
  heldAt: string;
}

export interface PosState {
  order: Order;
  held: HeldOrder[];
  nextNumber: number;
}

export type PosAction =
  | { type: "add"; line: Omit<CartLine, "qty" | "sentQty">; qty?: number }
  | { type: "qty"; key: string; delta: number }
  | { type: "remove"; key: string }
  | { type: "note"; key: string; note: string }
  | { type: "orderType"; value: OrderType }
  | { type: "table"; value: string | null }
  | { type: "guests"; value: number }
  | { type: "customer"; value: Partial<Customer> }
  | { type: "deliveryZone"; value: DeliveryZoneSelection | null }
  | { type: "restoreDraft"; order: Order }
  | { type: "discount"; value: number; serverDiscountPct?: number; approval?: { pct: number; token: string; expiresAt: number } }
  | { type: "payWhen"; value: PayWhen }
  | { type: "markSent" }
  /** take food off that the kitchen already has; `whole` drops the dish, unsent ones too */
  | { type: "cancelSent"; key: string; qty: number; whole: boolean; change: BillChange }
  | { type: "hold"; at: string }
  | { type: "resume"; number: number }
  | { type: "reset" }
  /** the bill was settled or voided elsewhere (Bills screen): drop that order */
  | { type: "close"; number: number }
  /** bring up the order for a table: its current/held order, or a fresh one (holding whatever was open) */
  | { type: "openTable"; table: string; guests: number }
  /** guests moved tables — carry their open orders with them */
  | { type: "retable"; from: string; to: string }
  /**
   * open an existing bill on the terminal to add to it (Bills screen → Edit order). If the bill is
   * already a terminal order it is brought up; otherwise it becomes the current order under its own
   * number, with everything on it marked as already in the kitchen. Whatever was open is held.
   */
  | { type: "loadBill"; order: Order }
  /** a guest order from the QR menu, accepted and already in the kitchen: joins the table's open bill, or opens one */
  | { type: "qrOrder"; table: string; guests: number; lines: Omit<CartLine, "sentQty">[]; at: string; number?: number }
  /** binds authoritative server `id`, `billNo`, and line IDs (and prices) back onto the open draft order */
  | {
      type: "bindServer";
      localNumber: number;
      serverId: string;
      billNo: number;
      serverDiscountPct?: number;
      pendingSync?: boolean;
      lineIds: Array<{ key: string; serverLineId: string; unitPrice?: number; detail?: string }>;
    }
  /** flips offline pending-sync marker on matching current/held order */
  | { type: "markPendingSync"; serverId: string; pending: boolean }
  /** rehydrates open server orders on unlock/refresh without clobbering local unsent drafts or queued offline orders */
  | { type: "hydrateOpen"; orders: HeldOrder[]; outboxOrderIds?: string[] };

interface ServerOpenOrderLineDto {
  id: string;
  menuItemId: string | null;
  variantId: string | null;
  name: string;
  detail: string;
  station: string;
  unitPrice: number;
  qty: number;
  sentQty: number;
  note: string;
}

interface ServerOpenOrderDto {
  id: string;
  billNo: number;
  serviceType: "dine-in" | "takeaway" | "delivery" | "foodpanda";
  payWhen: PayWhen;
  tableNo: string | null;
  customerId?: string | null;
  customerName: string;
  guests: number;
  deliveryPhone: string;
  deliveryAddress: string;
  deliveryZoneId?: string | null;
  discountPct: number;
  openedAt: number;
  lines: ServerOpenOrderLineDto[];
  tickets: Array<{ kind: "kot" | "void_kot" }>;
}

function serverOrderToHeld(o: ServerOpenOrderDto, menu: MenuItem[]): HeldOrder {
  const lines: CartLine[] = o.lines
    .filter((l) => l.qty > 0)
    .map((l) => {
      const catalog = l.menuItemId ? menu.find((m) => m.id === l.menuItemId) : undefined;
      const parts = l.detail ? l.detail.split(" · ").filter(Boolean) : [];
      const variant = l.variantId
        ? catalog?.variants?.find((v) => v.id === l.variantId)?.label
        : undefined;
      const modifiers = variant ? parts.filter((p) => p !== variant) : parts;
      const keyParts = [
        l.menuItemId ?? `custom|${l.station}|${l.name.toLowerCase()}`,
        l.variantId ?? "",
        ...modifiers,
        l.note ? `note:${l.note}` : "",
      ].filter(Boolean);
      return {
        key: keyParts.join("|") || l.id,
        itemId: l.menuItemId ?? "custom",
        name: l.name,
        emoji: catalog?.emoji ?? "🍽️",
        station: l.station,
        variant,
        modifiers,
        unitPrice: l.unitPrice,
        qty: l.qty,
        sentQty: l.sentQty,
        note: l.note || undefined,
        serverLineId: l.id,
        isCustom: l.menuItemId === null,
      };
    });

  const kotCount = o.tickets.filter((t) => t.kind === "kot").length;
  return {
    serverId: o.id,
    payWhen: o.payWhen,
    number: o.billNo,
    type: o.serviceType === "foodpanda" ? "delivery" : o.serviceType,
    table: o.tableNo,
    guests: o.guests || 2,
    customer: {
      id: o.customerId ?? undefined,
      name: o.customerName ?? "",
      phone: o.deliveryPhone ?? "",
      address: o.deliveryAddress ?? "",
    },
    deliveryZoneId: o.deliveryZoneId ?? null,
    lines,
    discountPct: o.discountPct,
    serverDiscountPct: o.discountPct,
    kots: Math.max(kotCount, lines.some((l) => l.sentQty > 0) ? 1 : 0),
    heldAt: timeText(o.openedAt),
  };
}

/** Dine-in guests usually pay after eating; takeaway and delivery pay up front. */
export const payWhenOf = (o: Pick<Order, "payWhen" | "type">): PayWhen => o.payWhen ?? (o.type === "dine-in" ? "after" : "before");

export const emptyOrder = (number: number): Order => ({
  draftId: newId(),
  number,
  type: "dine-in",
  table: null,
  guests: 2,
  customer: { name: "", phone: "", address: "" },
  lines: [],
  discountPct: 0,
  kots: 0,
});

const FIRST_ORDER_NO = 1053;
const initial: PosState = { order: emptyOrder(FIRST_ORDER_NO), held: [], nextNumber: FIRST_ORDER_NO + 1 };

/** The next order number: in sequence, or from Settings › Orders when it has been set higher. */
const nextNo = (state: PosState) => Math.max(state.nextNumber, getSettings().nextOrderNo);

/** The type a new order starts as: dine-in, unless Settings › Orders has switched it off. */
const firstType = (): OrderType => {
  const on = getSettings().orderTypes;
  return on.includes("dine") || !on.length ? "dine-in" : on.includes("take") ? "takeaway" : "delivery";
};

type EditableField = keyof NonNullable<Order["localEdits"]>;

function withLocalEdits(o: Order, ...keys: EditableField[]): Order["localEdits"] {
  const next: NonNullable<Order["localEdits"]> = { ...(o.localEdits ?? {}) };
  for (const k of keys) next[k] = true;
  return next;
}

function withoutLocalEdit(edits: Order["localEdits"], key: EditableField): Order["localEdits"] {
  if (!edits || !edits[key]) return edits;
  const next = { ...edits };
  delete next[key];
  return Object.keys(next).length ? next : undefined;
}

function syncHappyHourModifier(modifiers: string[], serverDetail?: string): string[] {
  if (serverDetail === undefined) return modifiers;
  const hhTag = serverDetail
    .split(" · ")
    .map((p) => p.trim())
    .find((p) => p.startsWith("Happy hour"));
  const stripped = modifiers.filter((m) => !m.startsWith("Happy hour"));
  return hhTag ? [...stripped, hhTag] : stripped;
}

function mergeWithLocalEdits(local: Order, fresh: HeldOrder): Order {
  const merged: Order = { ...fresh };
  delete (merged as Partial<HeldOrder>).heldAt;
  merged.draftId = local.draftId;
  merged.changes = local.changes;
  merged.pendingSync = false;

  const edits: NonNullable<Order["localEdits"]> = { ...(local.localEdits ?? {}) };
  if (edits.type) {
    if (fresh.type === local.type) delete edits.type;
    else merged.type = local.type;
  }
  if (edits.table) {
    if (fresh.table === local.table) delete edits.table;
    else merged.table = local.table;
  }
  if (edits.guests) {
    if (fresh.guests === local.guests) delete edits.guests;
    else merged.guests = local.guests;
  }
  if (edits.customer) {
    const sameCustomer =
      fresh.customer.id === local.customer.id &&
      fresh.customer.name === local.customer.name &&
      fresh.customer.phone === local.customer.phone &&
      fresh.customer.address === local.customer.address;
    if (sameCustomer) delete edits.customer;
    else merged.customer = local.customer;
  }
  if (edits.deliveryZoneId) {
    if ((fresh.deliveryZoneId ?? null) === (local.deliveryZoneId ?? null)) {
      delete edits.deliveryZoneId;
    } else {
      merged.deliveryZoneId = local.deliveryZoneId ?? null;
      merged.deliveryZone = local.deliveryZone ?? null;
    }
  }
  if (edits.payWhen) {
    if (fresh.payWhen === local.payWhen) delete edits.payWhen;
    else merged.payWhen = local.payWhen;
  }
  if (edits.discountPct) {
    if (fresh.discountPct === local.discountPct) {
      delete edits.discountPct;
    } else {
      merged.discountPct = local.discountPct;
      merged.discountApproval = local.discountApproval;
    }
  }
  merged.localEdits = Object.keys(edits).length ? edits : undefined;
  return merged;
}

export function posReducer(state: PosState, a: PosAction): PosState {
  const o = state.order;
  const setOrder = (order: Order): PosState => ({ ...state, order });

  switch (a.type) {
    case "add": {
      const qty = a.qty ?? 1;
      // happy hour (Settings › Discounts): drinks, or everything, at a lower price while it runs
      const st = getSettings();
      let line = a.line;
      if (happyHourNow(st) && (st.happyOn === "all" || line.station === "Bar") && !line.modifiers.some((m) => m.startsWith("Happy hour"))) {
        line = { ...line, key: `${line.key}|hh`, unitPrice: Math.round(line.unitPrice * (1 - st.happyPct / 100)), modifiers: [...line.modifiers, `Happy hour −${st.happyPct}%`] };
      }
      const existing = o.lines.find((l) => l.key === line.key);
      const lines = existing ? o.lines.map((l) => (l === existing ? { ...l, qty: l.qty + qty } : l)) : [...o.lines, { ...line, qty, sentQty: 0 }];
      return setOrder({ ...o, lines });
    }
    case "qty":
      return setOrder({
        ...o,
        lines: o.lines
          .map((l) => (l.key === a.key ? { ...l, qty: Math.max(l.sentQty, l.qty + a.delta) } : l))
          .filter((l) => l.qty > 0),
      });
    case "remove":
      // lines already in the kitchen can't be silently deleted — they need a void, so keep the sent qty
      return setOrder({
        ...o,
        lines: o.lines.map((l) => (l.key === a.key ? { ...l, qty: l.sentQty } : l)).filter((l) => l.qty > 0),
      });
    case "note":
      return setOrder({
        ...o,
        lines: o.lines.map((l) => {
          if (l.key !== a.key) return l;
          const note = a.note.trim();
          // keep the key in step with the note so later taps don't merge into a noted line
          return { ...l, note: note || undefined, key: l.key.split("|note:")[0] + (note ? `|note:${note}` : "") };
        }),
      });
    case "orderType":
      return setOrder({
        ...o,
        type: a.value,
        table: a.value === "dine-in" ? o.table : null,
        localEdits: a.value === "dine-in" ? withLocalEdits(o, "type") : withLocalEdits(o, "type", "table"),
      });
    case "table":
      return setOrder({ ...o, table: a.value, localEdits: withLocalEdits(o, "table") });
    case "guests":
      return setOrder({
        ...o,
        guests: Math.max(1, Math.min(30, a.value)),
        localEdits: withLocalEdits(o, "guests"),
      });
    case "customer":
      return setOrder({
        ...o,
        customer: { ...o.customer, ...a.value },
        localEdits: withLocalEdits(o, "customer"),
      });
    case "deliveryZone":
      return setOrder({
        ...o,
        deliveryZoneId: a.value?.id ?? null,
        deliveryZone: a.value ?? null,
        localEdits: withLocalEdits(o, "deliveryZoneId"),
      });
    case "restoreDraft":
      if (o.lines.length || o.serverId) return state;
      return {
        ...state,
        order: {
          ...emptyOrder(a.order.number || nextNo(state)),
          ...a.order,
          serverId: undefined,
          pendingSync: false,
        },
        nextNumber: Math.max(state.nextNumber, (a.order.number || 0) + 1),
      };
    case "discount":
      return setOrder({
        ...o,
        discountPct: a.value,
        serverDiscountPct: a.serverDiscountPct ?? o.serverDiscountPct,
        discountApproval: a.approval,
        localEdits:
          a.serverDiscountPct !== undefined && a.serverDiscountPct === a.value
            ? withoutLocalEdit(o.localEdits, "discountPct")
            : withLocalEdits(o, "discountPct"),
      });
    case "payWhen":
      return setOrder({ ...o, payWhen: a.value, localEdits: withLocalEdits(o, "payWhen") });
    case "markSent":
      return setOrder({ ...o, kots: o.kots + 1, lines: o.lines.map((l) => ({ ...l, sentQty: l.qty })) });
    case "cancelSent":
      return setOrder({
        ...o,
        changes: [...(o.changes ?? []), a.change],
        lines: o.lines
          .map((l) => {
            if (l.key !== a.key) return l;
            const n = Math.min(a.qty, l.sentQty);
            return { ...l, sentQty: l.sentQty - n, qty: a.whole ? l.sentQty - n : l.qty - n };
          })
          .filter((l) => l.qty > 0),
      });
    case "hold":
      if (!o.lines.length) return state;
      return {
        held: [...state.held, { ...o, heldAt: a.at }],
        order: emptyOrder(nextNo(state)),
        nextNumber: nextNo(state) + 1,
      };
    case "resume": {
      const h = state.held.find((x) => x.number === a.number);
      if (!h) return state;
      const resumed: Order = { ...h };
      delete (resumed as Partial<HeldOrder>).heldAt;
      const held = state.held.filter((x) => x.number !== a.number);
      // park the current order if it has items, so nothing is lost
      if (o.lines.length) held.push({ ...o, heldAt: "just now" });
      return { ...state, held, order: resumed };
    }
    case "openTable": {
      if (o.table === a.table && o.type === "dine-in") return state;
      const existing = state.held.find((x) => x.type === "dine-in" && x.table === a.table);
      if (existing) return posReducer(state, { type: "resume", number: existing.number });
      const held = o.lines.length ? [...state.held, { ...o, heldAt: "just now" }] : state.held;
      const fresh: Order = { ...emptyOrder(o.lines.length ? nextNo(state) : o.number), table: a.table, guests: a.guests };
      return { held, order: fresh, nextNumber: o.lines.length ? nextNo(state) + 1 : state.nextNumber };
    }
    case "retable": {
      const fix = <T extends Order>(x: T): T => (x.type === "dine-in" && x.table === a.from ? { ...x, table: a.to } : x);
      return { ...state, order: fix(o), held: state.held.map(fix) };
    }
    case "loadBill": {
      if (o.number === a.order.number) return state;
      if (state.held.some((x) => x.number === a.order.number)) return posReducer(state, { type: "resume", number: a.order.number });
      const held = o.lines.length ? [...state.held, { ...o, heldAt: "just now" }] : state.held;
      return { ...state, held, order: a.order };
    }
    case "qrOrder": {
      const join = (x: Order): Order => {
        const lines = [...x.lines];
        for (const l of a.lines) {
          const i = lines.findIndex((y) => y.key === l.key);
          if (i >= 0) lines[i] = { ...lines[i], qty: lines[i].qty + l.qty, sentQty: lines[i].sentQty + l.qty };
          else lines.push({ ...l, sentQty: l.qty });
        }
        return { ...x, lines, kots: x.kots + 1, guests: Math.max(x.guests, a.guests) };
      };
      const isTable = (x: Order) => x.type === "dine-in" && x.table === a.table && x.lines.length > 0;
      if (isTable(o)) return setOrder(join(o));
      if (state.held.some(isTable)) return { ...state, held: state.held.map((h) => (isTable(h) ? { ...join(h), heldAt: h.heldAt } : h)) };
      // a guest's order keeps the number the guest was given; the till's count moves past it
      const n = a.number ?? nextNo(state);
      const fresh = join({ ...emptyOrder(n), table: a.table, guests: a.guests });
      return { ...state, held: [...state.held, { ...fresh, heldAt: a.at }], nextNumber: Math.max(nextNo(state), n) + 1 };
    }
    case "reset":
      return { ...state, order: { ...emptyOrder(nextNo(state)), type: firstType() }, nextNumber: nextNo(state) + 1 };
    case "close":
      if (o.number === a.number) return { ...state, order: { ...emptyOrder(nextNo(state)), type: firstType() }, nextNumber: nextNo(state) + 1 };
      return { ...state, held: state.held.filter((h) => h.number !== a.number) };
    case "bindServer": {
      const entryByKey = new Map(a.lineIds.map((x) => [x.key, x]));
      const patch = <T extends Order>(x: T): T => {
        if (x.number !== a.localNumber) return x;
        const nextLocalEdits =
          a.serverDiscountPct !== undefined && a.serverDiscountPct === x.discountPct
            ? withoutLocalEdit(x.localEdits, "discountPct")
            : x.localEdits;
        return {
          ...x,
          serverId: a.serverId,
          number: a.billNo,
          pendingSync: a.pendingSync ?? false,
          serverDiscountPct: a.serverDiscountPct ?? x.serverDiscountPct,
          localEdits: nextLocalEdits,
          lines: x.lines.map((l) => {
            const entry = entryByKey.get(l.key);
            if (!entry) return l;
            return {
              ...l,
              serverLineId: entry.serverLineId || l.serverLineId,
              unitPrice: entry.unitPrice !== undefined ? entry.unitPrice : l.unitPrice,
              modifiers:
                entry.detail !== undefined
                  ? syncHappyHourModifier(l.modifiers, entry.detail)
                  : l.modifiers,
            };
          }),
        };
      };
      return {
        ...state,
        order: patch(o),
        held: state.held.map(patch),
        nextNumber: Math.max(state.nextNumber, a.billNo + 1),
      };
    }
    case "markPendingSync": {
      const patch = <T extends Order>(x: T): T =>
        x.serverId === a.serverId ? { ...x, pendingSync: a.pending } : x;
      return {
        ...state,
        order: patch(o),
        held: state.held.map(patch),
      };
    }
    case "hydrateOpen": {
      const serverOrders = a.orders;
      const serverById = new Map(serverOrders.map((x) => [x.serverId!, x]));
      const pendingOutboxSet = new Set(a.outboxOrderIds ?? []);
      const isQueued = (ord: Order) =>
        Boolean(ord.serverId && (ord.pendingSync || pendingOutboxSet.has(ord.serverId)));
      const hasUnsentCurrent = o.lines.some((l) => l.qty > l.sentQty);
      let nextOrder = o;

      if (o.serverId && !hasUnsentCurrent) {
        const fresh = serverById.get(o.serverId);
        if (fresh) {
          if (pendingOutboxSet.has(o.serverId)) {
            nextOrder = { ...o, pendingSync: true };
          } else {
            nextOrder = mergeWithLocalEdits(o, fresh);
          }
        } else if (isQueued(o)) {
          // Offline-queued create hasn't arrived on server yet — never wipe it from the screen
          nextOrder = o;
        } else {
          nextOrder = { ...emptyOrder(nextNo(state)), type: firstType() };
        }
      }

      const localProtectedHeld = state.held.filter(
        (h) =>
          !h.serverId ||
          (isQueued(h) && !serverById.has(h.serverId)) ||
          pendingOutboxSet.has(h.serverId),
      );
      const protectedServerIds = new Set(
        localProtectedHeld.map((h) => h.serverId).filter((id): id is string => Boolean(id)),
      );
      const prevHeldByServerId = new Map(
        state.held.filter((h) => h.serverId).map((h) => [h.serverId!, h]),
      );
      const syncedHeld = serverOrders
        .filter(
          (h) =>
            (!nextOrder.serverId || h.serverId !== nextOrder.serverId) &&
            !protectedServerIds.has(h.serverId!),
        )
        .map((h) => {
          const prev = prevHeldByServerId.get(h.serverId!);
          return prev?.localEdits ? { ...mergeWithLocalEdits(prev, h), heldAt: h.heldAt } : h;
        });
      const maxNo = serverOrders.reduce(
        (max, x) => Math.max(max, x.number),
        state.nextNumber - 1,
      );
      return {
        order: nextOrder,
        held: [...localProtectedHeld, ...syncedHeld],
        nextNumber: Math.max(state.nextNumber, maxNo + 1),
      };
    }
  }
}

export interface Totals extends Priced {
  unsent: number;
}

/** The order's bill, with every rate and rule from Settings (see lib/pricing). */
export function computeTotals(order: Order, opts: { s?: Settings; pay?: PayKind } = {}): Totals {
  const baseSettings = opts.s ?? getSettings();
  const effectiveSettings =
    order.type === "delivery" && order.deliveryZone
      ? {
          ...baseSettings,
          deliveryFee: order.deliveryZone.fee,
          freeAbove: order.deliveryZone.freeAbove ?? 0,
        }
      : baseSettings;
  return {
    ...priceOrder(
      order.lines.map((l) => ({ unit: l.unitPrice, qty: l.qty })),
      order.type,
      order.discountPct,
      { ...opts, s: effectiveSettings },
    ),
    unsent: order.lines.reduce((a, l) => a + (l.qty - l.sentQty), 0),
  };
}

interface PosCtx {
  state: PosState;
  dispatch: React.Dispatch<PosAction>;
  totals: Totals;
  registerSync: (orderNo: number, promise: Promise<string | null>) => void;
  awaitSync: (orderNo: number) => Promise<string | null>;
}

const Ctx = createContext<PosCtx | null>(null);

export function PosProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(posReducer, initial);
  const queryClient = useQueryClient();
  const session = useSession();
  const { items: menu } = useMenu();
  const settings = useSettings();
  const syncMapRef = useRef<Map<number, Promise<string | null>>>(new Map());
  const outboxOrderIdsRef = useRef<string[]>([]);
  const restoredBranchRef = useRef<string | null>(null);
  const draftBranchId = session && !session.locked ? session.branchId : null;
  const orderRef = useRef(state.order);
  useEffect(() => {
    orderRef.current = state.order;
  }, [state.order]);

  // Restore unsent local cart draft on mount / unlock (per branch)
  useEffect(() => {
    if (!draftBranchId || typeof window === "undefined") return;
    if (restoredBranchRef.current === draftBranchId) return;
    restoredBranchRef.current = draftBranchId;
    try {
      const raw = window.localStorage.getItem(`pos-draft:${draftBranchId}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<Order>;
      if (
        parsed &&
        !parsed.serverId &&
        Array.isArray(parsed.lines) &&
        (parsed.lines.length > 0 ||
          parsed.customer?.id ||
          parsed.customer?.name?.trim() ||
          parsed.table ||
          parsed.deliveryZoneId)
      ) {
        if (!orderRef.current.lines.length && !orderRef.current.serverId) {
          dispatch({ type: "restoreDraft", order: parsed as Order });
        }
      }
    } catch {
      try {
        window.localStorage.removeItem(`pos-draft:${draftBranchId}`);
      } catch {}
    }
  }, [draftBranchId]);

  // Persist unsent local cart draft or clear it when empty / sent / paid
  useEffect(() => {
    if (!draftBranchId || typeof window === "undefined") return;
    if (restoredBranchRef.current !== draftBranchId) return;
    const key = `pos-draft:${draftBranchId}`;
    const o = state.order;
    const hasDraftContent =
      !o.serverId &&
      (o.lines.length > 0 ||
        Boolean(o.customer.id) ||
        Boolean(o.customer.name.trim()) ||
        Boolean(o.table) ||
        Boolean(o.deliveryZoneId));
    try {
      if (hasDraftContent) {
        window.localStorage.setItem(key, JSON.stringify(o));
      } else {
        window.localStorage.removeItem(key);
      }
    } catch {}
  }, [draftBranchId, state.order]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void listOutboxItems().then((items) => {
        if (active) {
          outboxOrderIdsRef.current = [...new Set(items.map((i) => i.orderId))];
        }
      });
    };
    refresh();
    const unsubOutbox = subscribeOutbox(refresh);
    const unsubDiscard = subscribeOutboxDiscard((orderId) => {
      dispatch({ type: "markPendingSync", serverId: orderId, pending: false });
      void queryClient.invalidateQueries({ queryKey: ["orders", "open"] });
    });
    return () => {
      active = false;
      unsubOutbox();
      unsubDiscard();
    };
  }, [queryClient]);

  const canReadOpen = Boolean(session && !session.locked);
  const openOrdersQuery = useQuery({
    queryKey: ["orders", "open", session?.branchId ?? "default"],
    queryFn: () => apiGet<{ orders: ServerOpenOrderDto[] }>("/api/orders/open"),
    enabled: canReadOpen,
    staleTime: 10_000,
  });

  useEffect(() => {
    if (!openOrdersQuery.data) return;
    const mapped = openOrdersQuery.data.orders.map((o) => serverOrderToHeld(o, menu));
    dispatch({
      type: "hydrateOpen",
      orders: mapped,
      outboxOrderIds: outboxOrderIdsRef.current,
    });
  }, [openOrdersQuery.data, menu]);

  const registerSync = useCallback((orderNo: number, promise: Promise<string | null>) => {
    const tracked = promise.finally(() => {
      if (syncMapRef.current.get(orderNo) === tracked) {
        syncMapRef.current.delete(orderNo);
      }
    });
    syncMapRef.current.set(orderNo, tracked);
  }, []);

  const awaitSync = useCallback(async (orderNo: number): Promise<string | null> => {
    const inflight = syncMapRef.current.get(orderNo);
    if (!inflight) return null;
    return await inflight;
  }, []);

  // a setting changed: the total follows at once
  const totals = useMemo(() => computeTotals(state.order, { s: settings }), [state.order, settings]);
  // an order type switched off in Settings › Orders: an empty order moves to one that is on
  const off = settings.orderTypes.length > 0 && !settings.orderTypes.includes(KIND_OF[state.order.type]);
  useEffect(() => {
    if (off && !state.order.lines.length) dispatch({ type: "orderType", value: firstType() });
  }, [off, state.order.lines.length]);
  return (
    <Ctx.Provider value={{ state, dispatch, totals, registerSync, awaitSync }}>
      {children}
    </Ctx.Provider>
  );
}

export function usePos() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePos must be used inside <PosProvider>");
  return ctx;
}
