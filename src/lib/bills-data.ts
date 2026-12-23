/* Bills: what a table or order has run up, and the bills closed earlier today.
   Demo seed until the backend exists; totals use the same charges as the POS. */

import { priceOrder, type PayKind, type Priced } from "./pricing";
import type { ServiceType } from "./pos-data";

export type BillMethod = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank" | "Account" | "Foodpanda" | "Coupon";

export interface BillLine {
  /** DB `order_lines.id` when backed by SQLite */
  serverLineId?: string;
  name: string;
  /** size / options, e.g. "Full · Hot" */
  detail?: string;
  qty: number;
  /** price of one, options included */
  unit: number;
  /** which kitchen round it went out in: 1 (or unset) for the first order, 2+ for items added later */
  round?: number;
}

/** One change made to an open bill after it was first ordered: items added, taken off, or both. */
export interface BillChange {
  at: string;
  by: string;
  /** the kitchen round the added items went out in */
  round?: number;
  added: { name: string; qty: number }[];
  removed: { name: string; qty: number }[];
  /** why items were taken off; required whenever something already ordered is reduced */
  reason?: string;
}

export const REMOVE_REASONS = ["Guest changed mind", "Ordered by mistake", "Item unavailable", "Took too long", "Wrong item"];

export interface BillPayment {
  method: BillMethod;
  amount: number;
  /** cash handed over, when it was more than the amount */
  tendered?: number;
}

export interface BillRefund {
  amount: number;
  reason: string;
  at: string;
  by: string;
}

/** A bill that has been settled or voided. Open bills are worked out live from the floor and the POS. */
export interface ClosedBill {
  no: number;
  type: ServiceType;
  table?: string;
  customer?: string;
  guests?: number;
  server?: string;
  cashier: string;
  openedAt: string;
  closedAt: string;
  /** minutes after midnight the bill closed, for ordering */
  sortAt: number;
  lines: BillLine[];
  discountPct: number;
  payments: BillPayment[];
  refunds: BillRefund[];
  voided?: { reason: string; by: string };
  /** items added or taken off while the bill was open */
  changes?: BillChange[];
  /** paid before the food was served */
  prepaid?: boolean;
}

export type BillTotals = Priced;

/** Same arithmetic as the POS cart (lib/pricing), with the rates from Settings. */
export function billTotals(lines: BillLine[], type: ServiceType, discountPct = 0, pay?: PayKind): BillTotals {
  return priceOrder(lines, type, discountPct, { pay });
}

/** How a bill was paid, for the tax rate: card and wallet payments carry the lower rate only when every non-voucher leg is card/wallet. */
export function payKindOf(b: Pick<ClosedBill, "payments">): PayKind {
  const nonVoucher = b.payments.filter((p) => p.method !== "Coupon");
  if (!nonVoucher.length) return "cash";
  const allReduced = nonVoucher.every(
    (p) => p.method === "Card" || p.method === "JazzCash" || p.method === "Easypaisa",
  );
  if (!allReduced) return "cash";
  return nonVoucher[0].method === "Card" ? "card" : "wallet";
}

export const paidAmount = (b: Pick<ClosedBill, "payments">) => b.payments.reduce((a, p) => a + p.amount, 0);
export const refundedAmount = (b: Pick<ClosedBill, "refunds">) => b.refunds.reduce((a, r) => a + r.amount, 0);

export const REFUND_REASONS = ["Wrong item", "Quality issue", "Long wait", "Order arrived cold", "Customer changed mind", "Charged twice"];
export const VOID_REASONS = ["Opened by mistake", "Guests left before ordering", "Duplicate bill", "Test order"];
