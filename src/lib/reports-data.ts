/*
 * Sales history for the Reports screen.
 *
 * There is no backend yet, so every trading day of every branch is simulated from a seed (the date and
 * the branch), which makes the numbers stable across reloads and lets any date range be reported on. The
 * generator keeps one day's figures consistent with each other: item sales add up to net sales, hours and
 * channels split that same total, payments cover net sales plus tax, service charge and tips, and so on.
 * Today is only filled up to the current hour. When a real database arrives, `dayFacts` is the one
 * function to swap for a query.
 */
import { COST_RATIO, menu, type BuiltInCategoryId, type MenuItem } from "./menu-data";
import { buildOps, KITCHEN_CREW, RIDERS, type OpsFacts } from "./reports-ops";
import { dice, seeded } from "./seeded";

/* ------------------------------------------------------------------ dimensions */

export type BranchKey = "gulberg" | "dha" | "johar";
export const BRANCH_KEYS: BranchKey[] = ["gulberg", "dha", "johar"];

export const BRANCH_META: Record<BranchKey, { name: string; code: string; base: number; avgBill: number; dine: number; delivery: number; cash: number; target: number; crew: number }> = {
  gulberg: { name: "Gulberg", code: "GLB-01", base: 112000, avgBill: 1790, dine: 0.55, delivery: 0.11, cash: 0.46, target: 111000, crew: 16 },
  dha: { name: "DHA Phase 5", code: "DHA-02", base: 92000, avgBill: 1720, dine: 0.53, delivery: 0.12, cash: 0.44, target: 91500, crew: 14 },
  johar: { name: "Johar Town", code: "JHR-03", base: 40500, avgBill: 1420, dine: 0.44, delivery: 0.15, cash: 0.6, target: 50000, crew: 9 },
};

export type Channel = "dine-in" | "takeaway" | "delivery" | "foodpanda";
export const CHANNELS: { id: Channel; label: string; color: string }[] = [
  { id: "dine-in", label: "Dine-in", color: "#ea580c" },
  { id: "takeaway", label: "Takeaway", color: "#fb923c" },
  { id: "delivery", label: "Own delivery", color: "#f59e0b" },
  { id: "foodpanda", label: "Foodpanda", color: "#d946ef" },
];

export type Method = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Credit" | "Foodpanda";
export const METHODS: { id: Method; label: string; color: string; tax: number }[] = [
  { id: "Cash", label: "Cash", color: "#1c1917", tax: 0.16 },
  { id: "Card", label: "Card", color: "#ea580c", tax: 0.05 },
  { id: "JazzCash", label: "JazzCash", color: "#dc2626", tax: 0.05 },
  { id: "Easypaisa", label: "Easypaisa", color: "#16a34a", tax: 0.05 },
  { id: "Credit", label: "Customer credit", color: "#78716c", tax: 0.16 },
  { id: "Foodpanda", label: "Foodpanda payout", color: "#d946ef", tax: 0.05 },
];

/** Trading hours: 12 PM to 2 AM, one bucket per hour. Sales after midnight belong to the business day
    that started at noon, unless the day-close time in Settings is earlier (see `collect`). */
export const OPEN_HOUR = 12;
export const HOUR_COUNT = 14;
export const hourLabel = (i: number) => {
  const h = (OPEN_HOUR + i) % 24;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
};

export type Daypart = "lunch" | "afternoon" | "dinner" | "late";
export const DAYPARTS: { id: Daypart; label: string; hint: string; from: number; to: number }[] = [
  { id: "lunch", label: "Lunch", hint: "12 – 3 PM", from: 0, to: 3 },
  { id: "afternoon", label: "Afternoon", hint: "3 – 6 PM", from: 3, to: 6 },
  { id: "dinner", label: "Dinner", hint: "6 – 10 PM", from: 6, to: 10 },
  { id: "late", label: "Late night", hint: "10 PM – 2 AM", from: 10, to: 14 },
];

export type Station = MenuItem["station"];
export const KITCHEN_STATIONS: { id: Station; target: number }[] = [
  { id: "Kitchen", target: 18 },
  { id: "BBQ", target: 20 },
  { id: "Tandoor", target: 7 },
  { id: "Bar", target: 5 },
];

export const STAFF_OF: Record<BranchKey, { waiters: string[]; cashiers: string[] }> = {
  gulberg: { waiters: ["Ayesha Rauf", "Saad Hussain", "Mariam Shah"], cashiers: ["Usman Malik"] },
  dha: { waiters: ["Rabia Noor", "Hassan Ali", "Zara Siddiqui"], cashiers: ["Nida Kamal"] },
  johar: { waiters: ["Omer Farooq", "Hina Aslam"], cashiers: ["Adeel Khan"] },
};
export const MANAGERS: Record<BranchKey, string[]> = { gulberg: ["Faisal M.", "Sana I."], dha: ["Imran A.", "Faisal M."], johar: ["Kamran S."] };
export { RIDERS, KITCHEN_CREW };

/** Everyone who can be picked in the User filter, per branch. */
export function usersOf(branches: BranchKey[]) {
  return branches.flatMap((b) => [
    ...STAFF_OF[b].cashiers.map((name) => ({ name, role: "Cashier", branch: b })),
    ...STAFF_OF[b].waiters.map((name) => ({ name, role: "Waiter", branch: b })),
    ...RIDERS[b].map((name) => ({ name, role: "Rider", branch: b })),
  ]);
}

/** Tills and tablets that ring up bills, and the share of each order type they take at their branch. */
export interface Terminal {
  id: string;
  branch: BranchKey;
  counter: string;
  label: string;
  takes: Partial<Record<Channel, number>>;
}
export const TERMINALS: Terminal[] = [
  { id: "GLB-POS1", branch: "gulberg", counter: "Front counter", label: "POS-1 · main till", takes: { takeaway: 0.85, delivery: 0.6, "dine-in": 0.35 } },
  { id: "GLB-POS2", branch: "gulberg", counter: "Front counter", label: "POS-2 · second till", takes: { takeaway: 0.15, delivery: 0.4, "dine-in": 0.15 } },
  { id: "GLB-TAB", branch: "gulberg", counter: "Floor", label: "Waiter tablets (4)", takes: { "dine-in": 0.5 } },
  { id: "GLB-FP", branch: "gulberg", counter: "Online", label: "Foodpanda tablet", takes: { foodpanda: 1 } },
  { id: "DHA-POS1", branch: "dha", counter: "Front counter", label: "POS-1 · main till", takes: { takeaway: 1, delivery: 1, "dine-in": 0.45 } },
  { id: "DHA-TAB", branch: "dha", counter: "Floor", label: "Waiter tablets (3)", takes: { "dine-in": 0.55 } },
  { id: "DHA-FP", branch: "dha", counter: "Online", label: "Foodpanda tablet", takes: { foodpanda: 1 } },
  { id: "JHR-POS1", branch: "johar", counter: "Front counter", label: "POS-1 · main till", takes: { takeaway: 1, delivery: 1, "dine-in": 0.7 } },
  { id: "JHR-TAB", branch: "johar", counter: "Floor", label: "Waiter tablet (1)", takes: { "dine-in": 0.3 } },
  { id: "JHR-FP", branch: "johar", counter: "Online", label: "Foodpanda tablet", takes: { foodpanda: 1 } },
];

/* ------------------------------------------------------------------ dates */

/** A local calendar day as "YYYY-MM-DD". */
export const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dateOf = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (key: string, n: number) => {
  const d = dateOf(key);
  d.setDate(d.getDate() + n);
  return keyOf(d);
};
export const dayCount = (from: string, to: string) => Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000) + 1;

export interface Range {
  from: string;
  to: string;
}
export const rangeKeys = ({ from, to }: Range) => {
  const out: string[] = [];
  for (let k = from; k <= to; k = addDays(k, 1)) out.push(k);
  return out;
};

/** The first day we hold history for. */
export const HISTORY_START = "2024-01-01";

/* ------------------------------------------------------------------ seeded random */

/* ------------------------------------------------------------------ one trading day */

export type EventKind = "Void" | "Comp" | "Refund" | "Discount";

export interface AuditEvent {
  id: string;
  day: string;
  branch: BranchKey;
  /** minutes after midnight */
  at: number;
  kind: EventKind;
  bill: number;
  channel: Channel;
  what: string;
  amount: number;
  reason: string;
  by: string;
  approved: string;
}

export interface ItemLine {
  id: string;
  qty: number;
  net: number;
  cost: number;
}

export interface StaffLine {
  name: string;
  role: "Waiter" | "Cashier";
  branch: BranchKey;
  orders: number;
  net: number;
  tips: number;
}

/** Everything one branch did on one day. Counts are kept as decimals so filtered slices add up; round them for display. */
export interface DayFacts {
  key: string;
  branch: BranchKey;
  partial: boolean;
  hourNet: number[];
  hourOrders: number[];
  chNet: Record<Channel, number>;
  chOrders: Record<Channel, number>;
  net: number;
  orders: number;
  guests: number;
  discounts: number;
  discountCount: number;
  comps: number;
  compCount: number;
  refunds: number;
  refundCount: number;
  voids: number;
  voidCount: number;
  pay: Record<Method, number>;
  payCount: Record<Method, number>;
  taxable: Record<Method, number>;
  tax: number;
  service: number;
  tips: number;
  items: ItemLine[];
  staff: StaffLine[];
  kitchen: Record<Station, { tickets: number; minutes: number; late: number }>;
  labourHours: number;
  labourCost: number;
  cashExpected: number;
  cashCounted: number;
  events: AuditEvent[];
  /** shifts, cash drawer, logs, stock, customers, riders… */
  ops: OpsFacts;
}

const WEEKDAY = [1.17, 0.78, 0.8, 0.86, 1.0, 1.03, 1.24]; // Sun..Sat
const MONTH = [1.02, 0.97, 0.88, 0.97, 1.0, 0.93, 0.93, 1.0, 1.0, 1.02, 1.03, 1.08]; // Jan..Dec
const SHAPE = [0.42, 0.78, 0.72, 0.38, 0.24, 0.26, 0.42, 0.7, 0.96, 1, 0.78, 0.44, 0.24, 0.1];

/** How many of each dish a typical day sells, relative to each other. */
const QTY_WEIGHT: Record<string, number> = {
  "chk-karahi": 9, "mtn-karahi": 4, "white-handi": 4, nihari: 6, daal: 5,
  tikka: 9, seekh: 11, malai: 6, reshmi: 5, chops: 1.5,
  "chk-biryani": 12, "mtn-biryani": 6, pulao: 3,
  naan: 30, "garlic-naan": 18, roghni: 10, roti: 22, khameeri: 8,
  zinger: 8, club: 4, fries: 6, shawarma: 7,
  soup: 6, fish: 3, raita: 14, salad: 9,
  "mint-marg": 12, lassi: 7, pepsi: 9, coke: 8, sprite: 5, fanta: 3, "7up": 3, water: 14, chai: 10,
  gulab: 5, kheer: 4, kulfi: 4,
};

/** What a dish usually sells for: smaller sizes sell more often than the bigger ones. */
export const avgPrice = (m: MenuItem) => {
  if (!m.variants?.length) return m.price;
  const ps = m.variants.map((v) => v.price);
  return ps.length === 1 ? ps[0] : ps[0] * 0.65 + ps[1] * 0.35;
};
const unitCost = (m: MenuItem) => m.cost ?? avgPrice(m) * (COST_RATIO[m.category as BuiltInCategoryId] ?? 0.35);

const DISHES = menu.map((m) => ({ m, w: QTY_WEIGHT[m.id] ?? 3, price: avgPrice(m), cost: unitCost(m) }));
const DISH_REVENUE = DISHES.reduce((a, d) => a + d.w * d.price, 0);

export const VOID_REASONS = ["Wrong item punched", "Wrong item punched", "Guest changed mind", "Guest changed mind", "Kitchen delay · guest left", "Duplicate order", "No reason given"];
const COMP_REASONS = ["Staff meal", "Kitchen error", "Long wait", "Regular guest"];
export const REFUND_REASONS = ["Food cold / quality", "Food cold / quality", "Wrong order delivered", "Late delivery", "Overcharged"];
const DISCOUNT_REASONS = ["Loyalty 10%", "Manager 15%", "Corporate 10%", "Birthday 20%"];

const cache = new Map<string, DayFacts | null>();
const GROWTH_ANCHOR = dayCount(HISTORY_START, "2026-10-01");

/** Facts for one branch on one day, or null for a day that has not started (or is before our history). */
export function dayFacts(key: string, branch: BranchKey, now: Date): DayFacts | null {
  const today = keyOf(now);
  if (key > today || key < HISTORY_START) return null;
  // a business day runs from noon until 2 AM, so yesterday can still be open after midnight;
  // an open day changes as it goes, so it is cached per quarter hour
  const opens = dateOf(key);
  opens.setHours(OPEN_HOUR);
  const elapsed = Math.max(0, Math.min(HOUR_COUNT, (now.getTime() - opens.getTime()) / 3_600_000));
  const ck = `${key}|${branch}|${elapsed < HOUR_COUNT ? Math.floor(elapsed * 4) : "x"}`;
  if (cache.has(ck)) return cache.get(ck)!;
  const facts = build(key, branch, elapsed);
  cache.set(ck, facts);
  return facts;
}

function build(key: string, branch: BranchKey, elapsed: number): DayFacts | null {
  const r = seeded(`${key}:${branch}`);
  const between = (a: number, b: number) => a + (b - a) * r();
  const pick = <T,>(list: T[]) => list[Math.floor(r() * list.length)];
  const meta = BRANCH_META[branch];
  const date = dateOf(key);
  const dow = date.getDay();
  const weekend = dow === 0 || dow === 6;
  const age = dayCount(HISTORY_START, key);

  // the day as a whole
  // about 13% a year, anchored so this autumn trades at each branch's usual level
  const growth = 1 + (age - GROWTH_ANCHOR) * 0.00035;
  const fullDay = meta.base * WEEKDAY[dow] * MONTH[date.getMonth()] * growth * between(0.92, 1.08);

  // how the day spreads over the hours, and how much of it has happened yet
  const shape = SHAPE.map((s, i) => s * between(0.86, 1.14) * (i < 3 ? (weekend ? 1.15 : dow === 1 || dow === 2 ? 0.82 : 1) : 1) * (dow === 6 && i >= 7 && i <= 10 ? 1.08 : 1));
  const shapeSum = shape.reduce((a, b) => a + b, 0);
  const done = shape.map((s, i) => s * Math.max(0, Math.min(1, elapsed - i)));
  const doneShare = done.reduce((a, b) => a + b, 0) / shapeSum;
  if (doneShare <= 0) return null;
  const target = fullDay * doneShare;

  // dishes first: net sales is what the dishes add up to
  const items: ItemLine[] = [];
  for (const d of DISHES) {
    const qty = Math.round(((target * (d.w * d.price)) / DISH_REVENUE / d.price) * between(0.72, 1.28));
    if (qty <= 0) continue;
    items.push({ id: d.m.id, qty, net: qty * d.price, cost: qty * d.cost });
  }
  const net = items.reduce((a, i) => a + i.net, 0);

  // hours
  const doneSum = done.reduce((a, b) => a + b, 0);
  const hourNet = done.map((s) => (net * s) / doneSum);
  const hourOrders = hourNet.map((v, i) => v / (meta.avgBill * (i < 3 ? 0.86 : i >= 6 && i <= 9 ? 1.07 : 1) * between(0.94, 1.06)));
  const orders = hourOrders.reduce((a, b) => a + b, 0);

  // channels: Foodpanda grows over time
  const fp = 0.13 + age * 0.00006 + between(-0.02, 0.02);
  const dine = meta.dine + between(-0.03, 0.03);
  const del = meta.delivery + between(-0.015, 0.015);
  const take = Math.max(0.08, 1 - dine - del - fp);
  const shares: Record<Channel, number> = { "dine-in": dine, takeaway: take, delivery: del, foodpanda: fp };
  const shareSum = dine + take + del + fp;
  const billMod: Record<Channel, number> = { "dine-in": 1.12, takeaway: 0.84, delivery: 0.9, foodpanda: 0.94 };
  const chNet = {} as Record<Channel, number>;
  const chOrders = {} as Record<Channel, number>;
  let raw = 0;
  for (const c of CHANNELS) {
    chNet[c.id] = (net * shares[c.id]) / shareSum;
    raw += chNet[c.id] / billMod[c.id];
  }
  for (const c of CHANNELS) chOrders[c.id] = ((chNet[c.id] / billMod[c.id]) / raw) * orders;

  const guests = chOrders["dine-in"] * between(2.6, 3.1) + (orders - chOrders["dine-in"]) * between(1.3, 1.6);

  // money taken off
  const discounts = net * between(0.024, 0.031);
  const discountCount = orders * between(0.07, 0.11);
  const comps = net * between(0.003, 0.007);
  const compCount = Math.max(1, Math.round(between(0.5, 4) * doneShare));
  const refundCount = Math.round(between(-0.4, 2.4) * doneShare);
  const refundEach = Array.from({ length: Math.max(0, refundCount) }, () => Math.round(between(600, 2400) / 10) * 10);
  const voidCount = Math.round(between(-0.3, 3.2) * doneShare);
  const voidEach = Array.from({ length: Math.max(0, voidCount) }, () => Math.round(between(500, 3500) / 10) * 10);

  // payments: Foodpanda pays out its own orders, the rest is split by how guests paid
  const inHouse = net - chNet.foodpanda;
  const cashShare = meta.cash + between(-0.04, 0.04);
  const cardShare = (1 - cashShare) * between(0.58, 0.66);
  const jazzShare = (1 - cashShare - cardShare) * between(0.56, 0.66);
  const easyShare = 1 - cashShare - cardShare - jazzShare;
  // regulars and offices on account: a slice of what would have been cash
  const creditShare = dice(`${key}:${branch}:credit`).between(0.018, 0.04);
  const taxable: Record<Method, number> = {
    Cash: inHouse * (cashShare - creditShare),
    Credit: inHouse * creditShare,
    Card: inHouse * cardShare,
    JazzCash: inHouse * jazzShare,
    Easypaisa: inHouse * easyShare,
    Foodpanda: chNet.foodpanda,
  };
  const service = chNet["dine-in"] * 0.05;
  const digital = taxable.Card + taxable.JazzCash + taxable.Easypaisa;
  const tips = digital * between(0.009, 0.015);
  const pay = {} as Record<Method, number>;
  const payCount = {} as Record<Method, number>;
  let tax = 0;
  for (const m of METHODS) {
    const t = taxable[m.id] * m.tax;
    tax += t;
    const svc = m.id === "Foodpanda" ? 0 : (service * taxable[m.id]) / inHouse;
    const tip = m.id === "Cash" || m.id === "Foodpanda" || m.id === "Credit" ? 0 : (tips * taxable[m.id]) / digital;
    pay[m.id] = taxable[m.id] + t + svc + tip;
    payCount[m.id] = m.id === "Foodpanda" ? chOrders.foodpanda : ((orders - chOrders.foodpanda) * taxable[m.id]) / inHouse;
  }

  // who rang it up
  const crew = STAFF_OF[branch];
  const offWaiter = Math.floor(r() * (crew.waiters.length + 3)); // most days everyone is in
  const ww = crew.waiters.map((_, i) => (i === offWaiter ? 0 : (1.15 - i * 0.12) * between(0.85, 1.15)));
  const wsum = ww.reduce((a, b) => a + b, 0) || 1;
  const cashierNet = chNet.takeaway + chNet.delivery + chNet.foodpanda;
  const cashierOrders = chOrders.takeaway + chOrders.delivery + chOrders.foodpanda;
  const staff: StaffLine[] = [
    ...crew.waiters.map((name, i) => ({ name, role: "Waiter" as const, branch, orders: (chOrders["dine-in"] * ww[i]) / wsum, net: (chNet["dine-in"] * ww[i]) / wsum, tips: (tips * 0.7 * ww[i]) / wsum })),
    ...crew.cashiers.map((name) => ({ name, role: "Cashier" as const, branch, orders: cashierOrders / crew.cashiers.length, net: cashierNet / crew.cashiers.length, tips: (tips * 0.3) / crew.cashiers.length })),
  ];

  // kitchen
  const busy = fullDay / meta.base;
  const perTicket: Record<Station, number> = { Kitchen: 1.6, BBQ: 1.8, Tandoor: 3.5, Bar: 2 };
  const baseMins: Record<Station, number> = { Kitchen: 13, BBQ: 15.5, Tandoor: 4.4, Bar: 3.1 };
  const kitchen = {} as DayFacts["kitchen"];
  for (const s of KITCHEN_STATIONS) {
    const qty = items.filter((i) => DISH_BY_ID.get(i.id)?.station === s.id).reduce((a, i) => a + i.qty, 0);
    const tickets = qty / perTicket[s.id];
    const minutes = baseMins[s.id] * between(0.9, 1.12) * (1 + (busy - 1) * 0.35);
    const lateShare = Math.min(0.32, Math.max(0.01, 0.03 + (minutes / s.target - 0.7) * 0.4));
    kitchen[s.id] = { tickets, minutes, late: tickets * lateShare };
  }

  // labour
  const labourHours = meta.crew * 8.5 * between(0.94, 1.04) * doneShare;
  // monthly salaries work out at roughly Rs 150–175 an hour across the crew
  const labourCost = labourHours * between(150, 175);

  // the cash drawer: most nights it balances
  const off = r() < 0.8 ? 0 : pick([-850, -500, -350, -200, -100, 100, 150, 300]);
  const ops = buildOps({ key, branch, elapsed, hours: HOUR_COUNT, hourNet, hourOrders, net, orders, chNet, chOrders, pay, items, off, waiters: crew.waiters, cashiers: crew.cashiers, managers: MANAGERS[branch], addDays });
  const moved = ops.cash.reduce((a, c) => a + (c.kind === "Cash in" ? c.amount : c.kind === "Cash out" ? -c.amount : 0), 0);
  const cashExpected = pay.Cash + moved;
  const cashCounted = elapsed < HOUR_COUNT ? cashExpected : cashExpected + off;

  // the audit trail behind the voids, comps, refunds and big discounts
  const events: AuditEvent[] = [];
  let billNo = 1000 + Math.floor(r() * 8000);
  const managers = MANAGERS[branch];
  const people = [...crew.waiters, ...crew.cashiers];
  const atHour = () => {
    let x = r() * doneSum;
    for (let i = 0; i < done.length; i++) {
      x -= done[i];
      if (x <= 0) return (OPEN_HOUR + i) * 60 + Math.floor(r() * 60);
    }
    return (OPEN_HOUR + Math.max(0, Math.floor(elapsed) - 1)) * 60;
  };
  const chPick = (): Channel => {
    let x = r() * net;
    for (const c of CHANNELS) {
      x -= chNet[c.id];
      if (x <= 0) return c.id;
    }
    return "dine-in";
  };
  const dishName = () => pick(DISHES.filter((d) => d.price >= 400)).m.name;
  const short = (n: string) => `${n.split(" ")[0]} ${n.split(" ")[1]?.[0] ?? ""}.`.trim();
  const push = (kind: EventKind, amount: number, reason: string, what: string, channel = chPick()) =>
    events.push({ id: `${key}-${branch}-${events.length}`, day: key, branch, at: atHour(), kind, bill: billNo++ + Math.floor(r() * 30), channel, what, amount, reason, by: short(pick(people)), approved: kind === "Void" && r() < 0.2 ? "Auto" : pick(managers) });
  voidEach.forEach((a) => push("Void", a, pick(VOID_REASONS), `Bill · ${dishName()}`));
  for (let i = 0; i < compCount; i++) {
    const reason = pick(COMP_REASONS);
    push("Comp", comps / compCount, reason, reason === "Staff meal" ? `Staff meal · ${2 + Math.floor(r() * 3)} covers` : dishName(), reason === "Staff meal" ? "dine-in" : undefined);
  }
  refundEach.forEach((a) => push("Refund", a, pick(REFUND_REASONS), dishName()));
  const bigDiscounts = Math.max(1, Math.round(between(1, 4) * doneShare));
  for (let i = 0; i < bigDiscounts; i++) {
    const reason = pick(DISCOUNT_REASONS);
    push("Discount", Math.round((discounts * between(0.06, 0.12)) / 10) * 10, reason, `Bill total`);
  }
  events.sort((a, b) => a.at - b.at);

  return {
    key,
    branch,
    partial: elapsed < HOUR_COUNT,
    hourNet,
    hourOrders,
    chNet,
    chOrders,
    net,
    orders,
    guests,
    discounts,
    discountCount,
    comps,
    compCount,
    refunds: refundEach.reduce((a, b) => a + b, 0),
    refundCount: refundEach.length,
    voids: voidEach.reduce((a, b) => a + b, 0),
    voidCount: voidEach.length,
    pay,
    payCount,
    taxable,
    tax,
    service,
    tips,
    items,
    staff,
    kitchen,
    labourHours,
    labourCost,
    cashExpected,
    cashCounted,
    events,
    ops,
  };
}

export const DISH_BY_ID = new Map(menu.map((m) => [m.id, m]));

/* ------------------------------------------------------------------ filters */

export interface ReportFilter {
  branches: BranchKey[];
  /** empty means every channel */
  channels: Channel[];
  /** empty means the whole day */
  dayparts: Daypart[];
  /** staff names; empty or missing means everyone */
  users?: string[];
  /** menu category ids; empty or missing means the whole menu */
  categories?: string[];
  /** the business day ends this many minutes after midnight (Settings → Day closes at). Default 4 AM. */
  cutoff?: number;
}

export const filterKey = (f: ReportFilter) => [f.branches.join(), f.channels.join(), f.dayparts.join(), (f.users ?? []).join(), (f.categories ?? []).join(), f.cutoff ?? ""].join("|");

const scaleRec = <K extends string>(rec: Record<K, number>, f: (k: K, v: number) => number) => {
  const out = {} as Record<K, number>;
  for (const k in rec) out[k] = f(k, rec[k]);
  return out;
};

/** The hour index of a time (minutes after midnight), kept inside the trading day. */
const hourIndex = (at: number) => Math.min(HOUR_COUNT - 1, Math.max(0, Math.floor(at / 60) - OPEN_HOUR));

const shortName = (n: string) => `${n.split(" ")[0]} ${n.split(" ")[1]?.[0] ?? ""}.`.trim();

/** Every money and count figure of a day multiplied by k (lists are left alone). */
function scaleDay(d: DayFacts, k: number): DayFacts {
  if (k === 1) return d;
  const x = (n: number) => n * k;
  return {
    ...d,
    hourNet: d.hourNet.map(x),
    hourOrders: d.hourOrders.map(x),
    chNet: scaleRec(d.chNet, (_, v) => x(v)),
    chOrders: scaleRec(d.chOrders, (_, v) => x(v)),
    net: x(d.net),
    orders: x(d.orders),
    guests: x(d.guests),
    discounts: x(d.discounts),
    discountCount: x(d.discountCount),
    comps: x(d.comps),
    compCount: x(d.compCount),
    refunds: x(d.refunds),
    refundCount: x(d.refundCount),
    voids: x(d.voids),
    voidCount: x(d.voidCount),
    pay: scaleRec(d.pay, (_, v) => x(v)),
    payCount: scaleRec(d.payCount, (_, v) => x(v)),
    taxable: scaleRec(d.taxable, (_, v) => x(v)),
    tax: x(d.tax),
    service: x(d.service),
    tips: x(d.tips),
    kitchen: Object.fromEntries(Object.entries(d.kitchen).map(([s, v]) => [s, { ...v, tickets: v.tickets * k, late: v.late * k }])) as DayFacts["kitchen"],
    cashExpected: x(d.cashExpected),
    cashCounted: x(d.cashCounted),
    ops: { ...d.ops, deals: Object.fromEntries(Object.entries(d.ops.deals).map(([id, v]) => [id, { qty: v.qty * k, net: v.net * k }])), fpDelivered: x(d.ops.fpDelivered), fpCancelled: x(d.ops.fpCancelled) },
  };
}

/** Only these menu categories: item lines are kept or dropped, everything sold is scaled by their share. */
function narrowCategories(d: DayFacts, cats: string[]): DayFacts {
  const on = (id: string) => cats.includes(DISH_BY_ID.get(id)?.category ?? "");
  const kept = d.items.filter((i) => on(i.id));
  const k = d.net ? kept.reduce((a, i) => a + i.net, 0) / d.net : 0;
  const s = scaleDay(d, k);
  return {
    ...s,
    items: kept,
    staff: d.staff.map((l) => ({ ...l, orders: l.orders * k, net: l.net * k, tips: l.tips * k })),
    ops: { ...s.ops, modifiers: Object.fromEntries(Object.entries(d.ops.modifiers).filter(([key]) => cats.includes(key.split("|")[0]))) },
  };
}

/** Only what these people did: sales are scaled by their share of what was rung up, logs keep their entries. */
function narrowUsers(d: DayFacts, users: string[]): DayFacts {
  const full = new Set(users);
  const shorts = new Set(users.map(shortName));
  const mine = (n: string | null | undefined) => !!n && (full.has(n) || shorts.has(n));
  const staffNet = d.staff.reduce((a, l) => a + l.net, 0);
  const sellers = d.staff.filter((l) => full.has(l.name));
  const riders = d.ops.riders.filter((r) => full.has(r.name));
  // a rider's share is the own-delivery orders they carried
  const riderNet = riders.reduce((a, r) => a + (d.chOrders.delivery ? (d.chNet.delivery * r.orders) / d.chOrders.delivery : 0), 0);
  const k = staffNet ? Math.min(1, (sellers.reduce((a, l) => a + l.net, 0) + riderNet) / staffNet) : 0;
  const s = scaleDay(d, k);
  return {
    ...s,
    items: d.items.map((i) => ({ ...i, qty: i.qty * k, net: i.net * k, cost: i.cost * k })),
    staff: sellers,
    events: d.events.filter((e) => mine(e.by) || mine(e.approved)),
    ops: {
      ...s.ops,
      modifiers: Object.fromEntries(Object.entries(d.ops.modifiers).map(([id, v]) => [id, { qty: v.qty * k, net: v.net * k }])),
      shifts: d.ops.shifts.filter((x) => mine(x.openedBy) || mine(x.closedBy)),
      cash: d.ops.cash.filter((c) => mine(c.by)),
      log: d.ops.log.filter((l) => mine(l.by) || mine(l.approved)),
      wastage: d.ops.wastage.filter((w) => mine(w.by)),
      attendance: d.ops.attendance.filter((p) => full.has(p.name)),
      riders,
      customers: d.ops.customers.filter(() => k > 0),
      dues: d.ops.dues.filter(() => k > 0),
    },
  };
}

/** One day narrowed to the chosen channels and times of day (and, for the business-day cut-off, to the
    hours in `mask`). Figures that are not split by channel or hour (dishes, payments, tax…) are scaled by
    the share of sales that passes the filter. */
export function slice(d: DayFacts, f: ReportFilter, mask?: boolean[]): DayFacts {
  const users = f.users ?? [];
  const cats = f.categories ?? [];
  let out = d;
  if (f.channels.length || f.dayparts.length || mask) {
    const chOn = (c: Channel) => !f.channels.length || f.channels.includes(c);
    const hourOn = (i: number) => (!mask || !!mask[i]) && (!f.dayparts.length || f.dayparts.some((p) => i >= DAYPARTS.find((x) => x.id === p)!.from && i < DAYPARTS.find((x) => x.id === p)!.to));
    const atOn = (at: number) => hourOn(hourIndex(at));
    const chShare = d.net ? CHANNELS.reduce((a, c) => a + (chOn(c.id) ? d.chNet[c.id] : 0), 0) / d.net : 0;
    const hpShare = d.net ? d.hourNet.reduce((a, v, i) => a + (hourOn(i) ? v : 0), 0) / d.net : 0;
    const s = chShare * hpShare;
    const x = (n: number) => n * s;
    const inHouseShare = d.net - d.chNet.foodpanda ? CHANNELS.filter((c) => c.id !== "foodpanda").reduce((a, c) => a + (chOn(c.id) ? d.chNet[c.id] : 0), 0) / (d.net - d.chNet.foodpanda) : 0;
    const payShare = (m: Method) => (m === "Foodpanda" ? (chOn("foodpanda") ? 1 : 0) : inHouseShare) * hpShare;
    const counterNet = d.chNet.takeaway + d.chNet.delivery + d.chNet.foodpanda;
    const counterShare = counterNet ? (["takeaway", "delivery", "foodpanda"] as Channel[]).reduce((a, c) => a + (chOn(c) ? d.chNet[c] : 0), 0) / counterNet : 0;
    const staffShare = (l: StaffLine) => (l.role === "Waiter" ? (chOn("dine-in") ? 1 : 0) : counterShare) * hpShare;
    // things that happen once a day (purchases, the rota) stay with the part of the day that holds the opening hour
    const opening = !mask || !!mask[0];
    const delShare = (chOn("delivery") ? 1 : 0) * hpShare;
    out = {
      ...d,
      hourNet: d.hourNet.map((v, i) => (hourOn(i) ? v * chShare : 0)),
      hourOrders: d.hourOrders.map((v, i) => (hourOn(i) ? v * chShare : 0)),
      chNet: scaleRec(d.chNet, (c, v) => (chOn(c) ? v * hpShare : 0)),
      chOrders: scaleRec(d.chOrders, (c, v) => (chOn(c) ? v * hpShare : 0)),
      net: x(d.net),
      orders: d.hourOrders.reduce((a, v, i) => a + (hourOn(i) ? v * chShare : 0), 0),
      guests: x(d.guests),
      discounts: x(d.discounts),
      discountCount: x(d.discountCount),
      comps: x(d.comps),
      compCount: x(d.compCount),
      refunds: x(d.refunds),
      refundCount: x(d.refundCount),
      voids: x(d.voids),
      voidCount: x(d.voidCount),
      pay: scaleRec(d.pay, (m, v) => v * payShare(m)),
      payCount: scaleRec(d.payCount, (m, v) => v * payShare(m)),
      taxable: scaleRec(d.taxable, (m, v) => v * payShare(m)),
      tax: METHODS.reduce((a, m) => a + d.taxable[m.id] * payShare(m.id) * m.tax, 0),
      service: chOn("dine-in") ? d.service * hpShare : 0,
      tips: x(d.tips),
      items: d.items.map((i) => ({ ...i, qty: x(i.qty), net: x(i.net), cost: x(i.cost) })),
      staff: d.staff.map((l) => ({ ...l, orders: l.orders * staffShare(l), net: l.net * staffShare(l), tips: l.tips * staffShare(l) })),
      kitchen: Object.fromEntries(Object.entries(d.kitchen).map(([k, v]) => [k, { ...v, tickets: v.tickets * s, late: v.late * s }])) as DayFacts["kitchen"],
      labourHours: d.labourHours * hpShare,
      labourCost: d.labourCost * hpShare,
      cashExpected: d.cashExpected * payShare("Cash"),
      cashCounted: d.cashCounted * payShare("Cash"),
      events: d.events.filter((e) => chOn(e.channel) && atOn(e.at)),
      ops: {
        ...d.ops,
        modifiers: Object.fromEntries(Object.entries(d.ops.modifiers).map(([k, v]) => [k, { qty: x(v.qty), net: x(v.net) }])),
        deals: Object.fromEntries(Object.entries(d.ops.deals).map(([k, v]) => [k, { qty: x(v.qty), net: x(v.net) }])),
        // a shift stays with the part of the day it opened in, and shows if any of its hours pass the filter
        shifts: d.ops.shifts.filter((sh) => (!mask || !!mask[sh.id === "day" ? 0 : 6]) && (sh.id === "day" ? [0, 1, 2, 3, 4, 5] : [6, 7, 8, 9, 10, 11, 12, 13]).some((i) => !f.dayparts.length || f.dayparts.some((p) => i >= DAYPARTS.find((x) => x.id === p)!.from && i < DAYPARTS.find((x) => x.id === p)!.to))),
        cash: d.ops.cash.filter((c) => atOn(c.at)),
        dues: d.ops.dues.filter((u) => chOn(u.channel) && atOn(u.at)),
        log: d.ops.log.filter((l) => (!l.channel || chOn(l.channel)) && atOn(l.at)),
        wastage: d.ops.wastage.filter((w) => atOn(w.at)),
        purchases: opening ? d.ops.purchases : [],
        attendance: opening ? d.ops.attendance : [],
        customers: d.ops.customers.filter((o) => chOn(o.channel) && atOn(o.at)),
        riders: d.ops.riders.map((r) => ({ ...r, orders: r.orders * delShare, minsSum: r.minsSum * delShare, late: r.late * delShare, cancelled: r.cancelled * delShare, returned: r.returned * delShare, cod: r.cod * delShare, km: r.km * delShare })),
        fpDelivered: d.ops.fpDelivered * (chOn("foodpanda") ? hpShare : 0),
        fpCancelled: d.ops.fpCancelled * (chOn("foodpanda") ? hpShare : 0),
        dineMins: d.ops.dineMins.map((m, i) => (hourOn(i) ? m : 0)),
      },
    };
  }
  if (cats.length) out = narrowCategories(out, cats);
  if (users.length) out = narrowUsers(out, users);
  return out;
}

/** Hours of a business day that fall after the day-close time, so they count for the next calendar day. */
export function lateHours(cutoff: number): boolean[] | null {
  const moved = Array.from({ length: HOUR_COUNT }, (_, i) => OPEN_HOUR + i >= 24 && (OPEN_HOUR + i - 24) * 60 >= cutoff);
  return moved.some(Boolean) ? moved : null;
}

/** Every branch-day in a range, already filtered. With an early day-close (before 2 AM), the hours after
    it are taken off each business day and added to the next calendar day instead. */
export function collect(range: Range, f: ReportFilter, now: Date): DayFacts[] {
  const out: DayFacts[] = [];
  const moved = lateHours(f.cutoff ?? 240);
  const kept = moved?.map((m) => !m);
  for (const key of rangeKeys(range)) {
    for (const b of f.branches) {
      const d = dayFacts(key, b, now);
      if (!moved) {
        if (d) out.push(slice(d, f));
        continue;
      }
      if (d) out.push(slice(d, f, kept));
      const y = dayFacts(addDays(key, -1), b, now);
      if (y) out.push({ ...slice(y, f, moved), key, partial: y.partial });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ adding days up */

export interface Totals {
  days: number;
  net: number;
  orders: number;
  guests: number;
  discounts: number;
  discountCount: number;
  comps: number;
  compCount: number;
  refunds: number;
  refundCount: number;
  voids: number;
  voidCount: number;
  tax: number;
  service: number;
  tips: number;
  labourHours: number;
  labourCost: number;
  cashExpected: number;
  cashCounted: number;
  hourNet: number[];
  hourOrders: number[];
  chNet: Record<Channel, number>;
  chOrders: Record<Channel, number>;
  pay: Record<Method, number>;
  payCount: Record<Method, number>;
  taxable: Record<Method, number>;
  items: Map<string, { qty: number; net: number; cost: number }>;
  staff: Map<string, StaffLine>;
  kitchen: Record<Station, { tickets: number; minutesSum: number; late: number }>;
  branch: Record<BranchKey, { net: number; orders: number; days: Set<string>; chNet: Record<Channel, number>; chOrders: Record<Channel, number> }>;
  events: AuditEvent[];
  /** the days themselves, for reports that read their shifts, logs, stock and customers */
  list: DayFacts[];
}

const zeroRec = <K extends string>(keys: K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

export function total(list: DayFacts[]): Totals {
  const t: Totals = {
    days: new Set(list.map((d) => d.key)).size,
    net: 0, orders: 0, guests: 0, discounts: 0, discountCount: 0, comps: 0, compCount: 0, refunds: 0, refundCount: 0, voids: 0, voidCount: 0,
    tax: 0, service: 0, tips: 0, labourHours: 0, labourCost: 0, cashExpected: 0, cashCounted: 0,
    hourNet: Array(HOUR_COUNT).fill(0),
    hourOrders: Array(HOUR_COUNT).fill(0),
    chNet: zeroRec(CHANNELS.map((c) => c.id)),
    chOrders: zeroRec(CHANNELS.map((c) => c.id)),
    pay: zeroRec(METHODS.map((m) => m.id)),
    payCount: zeroRec(METHODS.map((m) => m.id)),
    taxable: zeroRec(METHODS.map((m) => m.id)),
    items: new Map(),
    staff: new Map(),
    kitchen: Object.fromEntries(KITCHEN_STATIONS.map((s) => [s.id, { tickets: 0, minutesSum: 0, late: 0 }])) as Totals["kitchen"],
    branch: Object.fromEntries(BRANCH_KEYS.map((b) => [b, { net: 0, orders: 0, days: new Set<string>(), chNet: zeroRec(CHANNELS.map((c) => c.id)), chOrders: zeroRec(CHANNELS.map((c) => c.id)) }])) as Totals["branch"],
    events: [],
    list,
  };
  const plain = ["net", "orders", "guests", "discounts", "discountCount", "comps", "compCount", "refunds", "refundCount", "voids", "voidCount", "tax", "service", "tips", "labourHours", "labourCost", "cashExpected", "cashCounted"] as const;
  for (const d of list) {
    for (const k of plain) t[k] += d[k];
    d.hourNet.forEach((v, i) => (t.hourNet[i] += v));
    d.hourOrders.forEach((v, i) => (t.hourOrders[i] += v));
    for (const c of CHANNELS) {
      t.chNet[c.id] += d.chNet[c.id];
      t.chOrders[c.id] += d.chOrders[c.id];
      t.branch[d.branch].chNet[c.id] += d.chNet[c.id];
      t.branch[d.branch].chOrders[c.id] += d.chOrders[c.id];
    }
    for (const m of METHODS) {
      t.pay[m.id] += d.pay[m.id];
      t.payCount[m.id] += d.payCount[m.id];
      t.taxable[m.id] += d.taxable[m.id];
    }
    for (const i of d.items) {
      const cur = t.items.get(i.id) ?? { qty: 0, net: 0, cost: 0 };
      t.items.set(i.id, { qty: cur.qty + i.qty, net: cur.net + i.net, cost: cur.cost + i.cost });
    }
    for (const l of d.staff) {
      const cur = t.staff.get(l.name);
      t.staff.set(l.name, cur ? { ...cur, orders: cur.orders + l.orders, net: cur.net + l.net, tips: cur.tips + l.tips } : { ...l });
    }
    for (const s of KITCHEN_STATIONS) {
      const k = d.kitchen[s.id];
      t.kitchen[s.id].tickets += k.tickets;
      t.kitchen[s.id].minutesSum += k.minutes * k.tickets;
      t.kitchen[s.id].late += k.late;
    }
    t.branch[d.branch].net += d.net;
    t.branch[d.branch].orders += d.orders;
    t.branch[d.branch].days.add(d.key);
    t.events.push(...d.events);
  }
  return t;
}
