/* QR menu: what travels between a guest's phone, the little order server (app/api/qr) and the POS.
   The guest sends dish ids only; the server prices every line from the menu the POS last published,
   so a phone can never set its own prices or order a dish that has sold out. */

import type { MenuItem } from "@/lib/menu-data";

export type QrMode = "check" | "auto";

/** What the POS publishes for guests: the live menu, the tables and the waiters on shift. */
export interface QrConfig {
  name: string;
  branch: string;
  /** guests can order; when false the menu is view only */
  open: boolean;
  /** "check": a waiter accepts each order first; "auto": orders go straight to the kitchen */
  mode: QrMode;
  sections: { id: string; label: string }[];
  menu: MenuItem[];
  /** optional uploaded or custom photo URLs keyed by menu item id */
  photos?: Record<string, string>;
  tables: { no: string; area: string; seats: number }[];
  waiters: string[];
  /** the till's order-number prefix, e.g. "SR-", so a guest's order reads like the bill the staff see */
  prefix?: string;
  /** the next number the till would give a bill; guest orders are numbered from here so no two orders share one */
  nextOrderNo?: number;
  updatedAt: number;
}

/** The order's ID as guests and staff read it: the till's prefix and number, e.g. SR-1056. */
export const orderId = (no: number, prefix = "") => `${prefix}${no}`;

/** One dish as the guest picked it. */
export interface QrPick {
  itemId: string;
  variantId?: string;
  modifierIds: string[];
  qty: number;
  note?: string;
}

/** One dish on a received order, priced by the server. */
export interface QrLine {
  itemId: string;
  name: string;
  emoji: string;
  station: MenuItem["station"];
  variant?: string;
  modifiers: string[];
  unitPrice: number;
  qty: number;
  note?: string;
}

export type QrStatus = "waiting" | "accepted" | "declined";

export interface QrOrder {
  id: string;
  /** short number the guest and staff read out, e.g. 214 */
  no: number;
  table: string;
  guests: number;
  /** the waiter the guest picked; null for "any waiter" */
  waiter: string | null;
  name?: string;
  note?: string;
  lines: QrLine[];
  total: number;
  status: QrStatus;
  reason?: string;
  /** kitchen ticket id once accepted, e.g. #1057-2 */
  ticket?: string;
  /** where the kitchen has got to with it, kept here so every screen (kitchen, waiter, till) agrees */
  kitchen?: "new" | "preparing" | "ready" | "handed" | "served";
  by?: string;
  createdAt: number;
  decidedAt?: number;
}

export type QrRequestKind = "waiter" | "bill";

export interface QrRequest {
  id: string;
  table: string;
  kind: QrRequestKind;
  waiter: string | null;
  createdAt: number;
  done: boolean;
}

export interface QrSnapshot {
  orders: QrOrder[];
  requests: QrRequest[];
  /** address phones on the same Wi-Fi use to reach this POS, e.g. http://192.168.1.20:3000 */
  lan: string | null;
  config: QrConfig | null;
}

export const qrLineTotal = (l: Pick<QrLine, "unitPrice" | "qty">) => l.unitPrice * l.qty;
export const qrItemCount = (lines: Pick<QrLine, "qty">[]) => lines.reduce((a, l) => a + l.qty, 0);

/** Price one pick against the menu: null if the dish is gone, sold out or the size no longer exists. */
export function priceOf(menu: MenuItem[], p: QrPick): QrLine | null {
  const item = menu.find((m) => m.id === p.itemId);
  if (!item || item.soldOut || !(p.qty > 0)) return null;
  const variant = item.variants?.length ? item.variants.find((v) => v.id === p.variantId) ?? item.variants[0] : undefined;
  const options = (item.modifiers ?? []).flatMap((g) => g.options.filter((o) => p.modifierIds.includes(o.id)));
  return {
    itemId: item.id,
    name: item.name,
    emoji: item.emoji,
    station: item.station,
    variant: variant?.label,
    modifiers: options.map((o) => o.label),
    unitPrice: (variant?.price ?? item.price) + options.reduce((a, o) => a + o.price, 0),
    qty: Math.min(50, Math.round(p.qty)),
    note: p.note?.trim().slice(0, 140) || undefined,
  };
}

/** "just now", "4 min ago", "1 h 5 min ago" */
export function agoText(ms: number, now = Date.now()) {
  const m = Math.floor((now - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

export const clockOf = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
