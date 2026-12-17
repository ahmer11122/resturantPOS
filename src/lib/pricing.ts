/* The bill arithmetic, in one place for the POS cart, the payment window and the Bills screen. Every rate and
   rule comes from Settings › Taxes & charges, so changing a setting changes the next total everywhere. */

import { getSettings, type OrderKind, type Settings } from "./settings";

export type ServiceKind = "dine-in" | "takeaway" | "delivery" | "foodpanda";
/** How the bill is paid: tax on card and wallet payments can be lower (PRA 5% vs 16% on cash). */
export type PayKind = "cash" | "card" | "wallet";

export const ORDER_PAYMENT_METHODS = [
  "Cash",
  "Card",
  "JazzCash",
  "Easypaisa",
  "Bank",
  "Account",
  "Foodpanda",
  "GiftVoucher",
] as const;

export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number];

/**
 * Exact UI tax rule (matching `payment-modal.tsx`):
 * Card / JazzCash / Easypaisa carry the card/wallet tax rate (default 5%);
 * Cash / Bank / Account / Foodpanda / GiftVoucher carry the cash tax rate (default 16%).
 */
export function payKindForMethod(method: string | null | undefined): PayKind {
  if (method === "Card") return "card";
  if (method === "JazzCash" || method === "Easypaisa") return "wallet";
  return "cash";
}

const KIND: Record<ServiceKind, OrderKind> = {
  "dine-in": "dine",
  takeaway: "take",
  delivery: "del",
  foodpanda: "del",
};

export interface Priced {
  items: number;
  subtotal: number;
  discount: number;
  service: number;
  /** the service rate used, in percent (0 when it does not apply to this order type) */
  servicePct: number;
  packaging: number;
  delivery: number;
  /** delivery would have cost this, but the order is over the free-delivery amount */
  freeDelivery: boolean;
  tax: number;
  taxPct: number;
  /** prices already include tax: the tax is shown, not added */
  inclusive: boolean;
  /** what rounding added (+) or took off (−) */
  roundOff: number;
  total: number;
}

export function priceOrder(lines: { unit: number; qty: number }[], type: ServiceKind, discountPct = 0, opts: { s?: Settings; pay?: PayKind } = {}): Priced {
  const s = opts.s ?? getSettings();
  const subtotal = lines.reduce((a, l) => a + l.unit * l.qty, 0);
  const discount = Math.round((subtotal * discountPct) / 100);
  const afterDiscount = subtotal - discount;
  const servicePct = s.service && s.serviceOn.includes(KIND[type]) ? s.serviceRate : 0;
  const service = Math.round((afterDiscount * servicePct) / 100);
  const packaging = s.packaging && type !== "dine-in" && subtotal > 0 ? s.packagingFee : 0;
  const overFree = s.freeAbove > 0 && afterDiscount >= s.freeAbove;
  const delivery = type === "delivery" && subtotal > 0 && !overFree ? s.deliveryFee : 0;
  const taxPct = opts.pay === "card" || opts.pay === "wallet" ? s.taxCard : s.taxCash;
  const base = afterDiscount + service + packaging;
  const tax = s.inclusive ? Math.round(base - base / (1 + taxPct / 100)) : Math.round((base * taxPct) / 100);
  const raw = base + delivery + (s.inclusive ? 0 : tax);
  const step = s.round === "off" ? 0 : Number(s.round);
  const total = step ? Math.round(raw / step) * step : raw;
  return {
    items: lines.reduce((a, l) => a + l.qty, 0),
    subtotal,
    discount,
    service,
    servicePct,
    packaging,
    delivery,
    freeDelivery: type === "delivery" && subtotal > 0 && overFree && s.deliveryFee > 0,
    tax,
    taxPct,
    inclusive: s.inclusive,
    roundOff: total - raw,
    total,
  };
}
