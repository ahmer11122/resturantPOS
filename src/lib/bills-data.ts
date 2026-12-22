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

const L = (qty: number, name: string, unit: number, detail?: string): BillLine => ({ qty, name, unit, detail });

/* ------------------------------------------------------------ open tabs on the floor */

/** What each seated table has ordered so far, with the bill number it was opened under. */
export const OPEN_TABS: Record<string, { no: number; lines: BillLine[] }> = {
  T1: { no: 1045, lines: [L(2, "Chicken Tikka", 650, "Leg · Medium"), L(2, "Garlic Naan", 150), L(2, "Mint Margarita", 380)] },
  T3: { no: 1039, lines: [L(1, "Chicken Karahi", 1950, "Full · Hot"), L(4, "Garlic Naan", 150), L(2, "Raita", 120), L(4, "Mint Margarita", 380), L(2, "Gulab Jamun (2 pcs)", 250)] },
  T4: { no: 1050, lines: [L(2, "Mutton Biryani", 1250, "Full"), L(1, "Seekh Kebab (4 pcs)", 900, "Beef"), L(2, "Raita", 120), L(5, "Lassi", 300, "Sweet")] },
  T6: { no: 1043, lines: [L(1, "Beef Nihari", 1300, "Nalli"), L(1, "Beef Nihari", 950), L(6, "Khameeri Roti", 70), L(3, "Doodh Patti Chai", 180)] },
  T7: { no: 1048, lines: [L(2, "Chicken Karahi", 1950, "Full · Hot"), L(8, "Garlic Naan", 150), L(1, "Raita", 120), L(1, "Mutton Biryani", 1250, "Full"), L(2, "Malai Boti", 950), L(8, "Mint Margarita", 380)] },
  T10: { no: 1041, lines: [L(1, "Chicken White Handi", 1150, "Half · Mild"), L(3, "Roghni Naan", 120), L(2, "Kheer", 300)] },
  T12: { no: 1052, lines: [L(2, "Chicken Tikka", 650, "Leg · Medium"), L(1, "Mutton Biryani", 1250, "Full")] },
  F1: { no: 1053, lines: [L(1, "Beef Nihari", 1400, "Nalli · Extra tarka"), L(1, "Mutton Karahi", 3300, "Full"), L(1, "Chicken Karahi", 1950, "Full · Medium"), L(12, "Khameeri Roti", 70), L(9, "Lassi", 300, "Sweet"), L(4, "Kulfi", 280)] },
  R3: { no: 1047, lines: [L(2, "Chicken Shawarma", 450), L(1, "Loaded Fries", 650), L(2, "Mint Margarita", 380)] },
};

/** The running total of a seeded tab, so the floor plan and Bills show the same figure. */
export const tabTotal = (table: string) => {
  const tab = OPEN_TABS[table];
  return tab ? billTotals(tab.lines, "dine-in").total : undefined;
};

/* ------------------------------------------------------------ closed earlier today */

const minutes = (t: string) => {
  const m = /^(\d+):(\d+) (AM|PM)$/.exec(t);
  if (!m) return 0;
  const h = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0);
  return h * 60 + Number(m[2]);
};

type Seed = Omit<ClosedBill, "sortAt" | "payments" | "refunds"> & { pay: BillMethod | BillPayment[]; tendered?: number; refunds?: BillRefund[] };

function close(s: Seed): ClosedBill {
  const { pay, tendered, refunds = [], ...rest } = s;
  const total = billTotals(s.lines, s.type, s.discountPct).total;
  const payments: BillPayment[] = s.voided ? [] : Array.isArray(pay) ? pay : [{ method: pay, amount: total, tendered }];
  return { ...rest, sortAt: minutes(s.closedAt), payments, refunds };
}

export const CLOSED_TODAY: ClosedBill[] = [
  close({ no: 1022, type: "dine-in", table: "T2", guests: 2, server: "Ayesha", cashier: "Usman", openedAt: "12:10 PM", closedAt: "12:58 PM", discountPct: 0, pay: "Cash", tendered: 2500,
    lines: [L(1, "Chicken Biryani", 850, "Full"), L(1, "Raita", 120), L(2, "Doodh Patti Chai", 180), L(1, "Fresh Salad", 200)] }),
  close({ no: 1023, type: "takeaway", customer: "Bilal", cashier: "Usman", openedAt: "12:24 PM", closedAt: "12:31 PM", discountPct: 0, pay: "JazzCash",
    lines: [L(2, "Zinger Burger", 1050, "Fries + drink"), L(1, "Loaded Fries", 650)] }),
  close({ no: 1024, type: "dine-in", table: "T5", guests: 4, server: "Saad", cashier: "Usman", openedAt: "12:40 PM", closedAt: "1:46 PM", discountPct: 10, pay: "Card",
    lines: [L(1, "Mutton Karahi", 3300, "Full · Medium"), L(6, "Plain Naan", 60), L(2, "Raita", 120), L(4, "Pepsi", 120, "300 ml")] }),
  close({ no: 1025, type: "delivery", customer: "Foodpanda · Hira", cashier: "Nida", openedAt: "1:05 PM", closedAt: "1:52 PM", discountPct: 0, pay: "Foodpanda",
    lines: [L(2, "Chicken Biryani", 450, "Single"), L(2, "Raita", 120), L(2, "Pepsi", 120, "300 ml")] }),
  close({ no: 1026, type: "dine-in", table: "F2", guests: 6, server: "Saad", cashier: "Nida", openedAt: "1:15 PM", closedAt: "2:30 PM", discountPct: 0, pay: [{ method: "Card", amount: 5000 }, { method: "Cash", amount: 4538, tendered: 5000 }],
    lines: [L(1, "Chicken Karahi", 1950, "Full · Hot"), L(1, "Chicken White Handi", 2100, "Full"), L(10, "Garlic Naan", 150), L(6, "Mint Margarita", 380)] }),
  close({ no: 1027, type: "takeaway", customer: "Walk-in", cashier: "Usman", openedAt: "1:48 PM", closedAt: "1:55 PM", discountPct: 0, pay: "Cash", tendered: 1000,
    lines: [L(2, "Chicken Shawarma", 450)] }),
  close({ no: 1028, type: "dine-in", table: "T9", guests: 2, server: "Ayesha", cashier: "Usman", openedAt: "2:20 PM", closedAt: "3:05 PM", discountPct: 0, pay: "Easypaisa",
    lines: [L(1, "Club Sandwich", 750), L(1, "Finger Fish", 1200), L(2, "Mint Margarita", 380)],
    refunds: [{ amount: 463, reason: "Long wait", at: "3:12 PM", by: "Usman" }] }),
  close({ no: 1029, type: "delivery", customer: "Ahmed · DHA", cashier: "Nida", openedAt: "3:10 PM", closedAt: "3:58 PM", discountPct: 0, pay: "Cash", tendered: 3000,
    lines: [L(1, "Chicken Karahi", 1050, "Half · Medium"), L(4, "Roghni Naan", 120), L(1, "Kheer", 300)] }),
  close({ no: 1030, type: "dine-in", table: "R1", guests: 3, server: "Usman", cashier: "Nida", openedAt: "3:30 PM", closedAt: "3:42 PM", discountPct: 0, pay: "Cash",
    lines: [L(1, "Chicken Corn Soup", 950, "Family")], voided: { reason: "Guests left before ordering", by: "Nida" } }),
  close({ no: 1031, type: "takeaway", customer: "Sana", cashier: "Usman", openedAt: "4:02 PM", closedAt: "4:15 PM", discountPct: 0, pay: "Card",
    lines: [L(1, "Chicken White Handi", 1150, "Half · Mild"), L(3, "Roghni Naan", 120)] }),
  close({ no: 1032, type: "dine-in", table: "T8", guests: 4, server: "Saad", cashier: "Usman", openedAt: "4:20 PM", closedAt: "5:34 PM", discountPct: 5, pay: "Card",
    lines: [L(2, "Seekh Kebab (4 pcs)", 900, "Beef"), L(1, "Malai Boti", 950), L(1, "Reshmi Kebab", 850), L(6, "Garlic Naan", 150), L(4, "Lassi", 300, "Sweet")] }),
  close({ no: 1033, type: "delivery", customer: "Foodpanda · Omar", cashier: "Nida", openedAt: "5:10 PM", closedAt: "5:49 PM", discountPct: 0, pay: "Foodpanda",
    lines: [L(1, "Mutton Pulao", 1100), L(1, "Raita", 120), L(1, "Coca-Cola", 120, "300 ml")] }),
  close({ no: 1034, type: "takeaway", customer: "Walk-in", cashier: "Usman", openedAt: "5:52 PM", closedAt: "5:58 PM", discountPct: 0, pay: "Cash", tendered: 1000,
    lines: [L(2, "Doodh Patti Chai", 180), L(2, "Gulab Jamun (2 pcs)", 250)] }),
  close({ no: 1035, type: "dine-in", table: "T11", guests: 5, server: "Ayesha", cashier: "Nida", openedAt: "5:40 PM", closedAt: "6:48 PM", discountPct: 0, pay: "Card",
    lines: [L(1, "Mutton Karahi", 3300, "Full · Hot"), L(1, "Chicken Tikka", 700, "Breast"), L(8, "Plain Naan", 60), L(5, "Mint Margarita", 380)] }),
  close({ no: 1036, type: "takeaway", customer: "Hamza", cashier: "Usman", openedAt: "6:30 PM", closedAt: "6:41 PM", discountPct: 0, pay: "JazzCash",
    lines: [L(1, "Zinger Burger", 700), L(1, "Loaded Fries", 650), L(1, "Pepsi", 120, "300 ml")] }),
  close({ no: 1037, type: "delivery", customer: "Maryam · Gulberg", cashier: "Nida", openedAt: "6:50 PM", closedAt: "7:31 PM", discountPct: 0, pay: "Card",
    lines: [L(1, "Chicken Karahi", 1950, "Full · Medium"), L(6, "Garlic Naan", 150), L(1, "Fresh Salad", 200)],
    refunds: [{ amount: 3688, reason: "Order arrived cold", at: "7:44 PM", by: "Nida" }] }),
  close({ no: 1038, type: "dine-in", table: "R4", guests: 4, server: "Usman", cashier: "Usman", openedAt: "6:45 PM", closedAt: "7:52 PM", discountPct: 0, pay: "Cash", tendered: 6000,
    lines: [L(1, "Mutton Biryani", 1250, "Full"), L(2, "Chicken Tikka", 650, "Leg · Hot"), L(4, "Roghni Naan", 120), L(4, "Lassi", 280, "Salted")] }),
  close({ no: 1040, type: "takeaway", customer: "Walk-in", cashier: "Usman", openedAt: "7:20 PM", closedAt: "7:26 PM", discountPct: 0, pay: "Cash", tendered: 2000,
    lines: [L(1, "Chicken Biryani", 850, "Full"), L(2, "Raita", 120)] }),
  close({ no: 1042, type: "dine-in", table: "T2", guests: 2, server: "Ayesha", cashier: "Nida", openedAt: "7:05 PM", closedAt: "7:58 PM", discountPct: 0, pay: "Easypaisa",
    lines: [L(1, "Chicken White Handi", 1150, "Half · Medium"), L(3, "Garlic Naan", 150), L(2, "Kulfi", 280)] }),
  close({ no: 1044, type: "delivery", customer: "Foodpanda · Usama", cashier: "Nida", openedAt: "7:30 PM", closedAt: "8:01 PM", discountPct: 0, pay: "Foodpanda",
    lines: [L(2, "Zinger Burger", 700), L(2, "Pepsi", 120, "300 ml")] }),
  close({ no: 1046, type: "takeaway", customer: "Walk-in", cashier: "Usman", openedAt: "7:55 PM", closedAt: "8:03 PM", discountPct: 0, pay: "Card",
    lines: [L(3, "Seekh Kebab (4 pcs)", 900, "Beef"), L(6, "Tandoori Roti", 40)] }),
  close({ no: 1049, type: "takeaway", customer: "Hamza", cashier: "Usman", openedAt: "7:50 PM", closedAt: "8:06 PM", discountPct: 0, pay: "Cash", tendered: 3000,
    lines: [L(3, "Seekh Kebab (4 pcs)", 900, "Beef"), L(2, "Tandoori Roti", 40)] }),
  close({ no: 1051, type: "delivery", customer: "Foodpanda · Rida", cashier: "Nida", openedAt: "7:58 PM", closedAt: "8:09 PM", discountPct: 0, pay: "Foodpanda",
    lines: [L(1, "Zinger Burger", 1050, "Fries + drink"), L(1, "Loaded Fries", 650), L(2, "Mint Margarita", 380)] }),
];

export const REFUND_REASONS = ["Wrong item", "Quality issue", "Long wait", "Order arrived cold", "Customer changed mind", "Charged twice"];
export const VOID_REASONS = ["Opened by mistake", "Guests left before ordering", "Duplicate bill", "Test order"];
