/*
 * The operational side of one branch's trading day, for the reports that need more than sales figures:
 * shifts and the cash drawer, pending and partial payments, the audit and activity log, wastage,
 * purchases, attendance, known customers, riders, dining times, add-ons and deals.
 *
 * It is generated from its own seed (so the sales history in reports-data does not change) and from
 * that day's sales facts, so the two agree: shift takings add up to the day's payments, riders carry
 * the day's own-delivery orders, purchases follow what the recipes used, and so on.
 */
import { CATEGORY_ADD_ONS } from "./add-ons";
import { CREDIT_CUSTOMERS, CUSTOMERS, type Customer } from "./customers-data";
import { INGREDIENTS, SUPPLIERS, usageOf } from "./inventory-data";
import { menu, type MenuItem } from "./menu-data";
import { dice } from "./seeded";
import type { BranchKey, Channel, Method } from "./reports-data";

const DISH = new Map(menu.map((m) => [m.id, m]));
const OPEN = 12; // trading opens at noon (reports-data OPEN_HOUR)

/* ------------------------------------------------------------------ shapes */

export type ShiftId = "day" | "night";
export const SHIFTS: { id: ShiftId; label: string; hint: string; from: number; to: number }[] = [
  { id: "day", label: "Day shift", hint: "12 PM – 6 PM", from: 0, to: 6 },
  { id: "night", label: "Night shift", hint: "6 PM – 2 AM", from: 6, to: 14 },
];

export interface ShiftLine {
  id: ShiftId;
  opened: number;
  closed: number | null;
  openedBy: string;
  closedBy: string | null;
  float: number;
  orders: number;
  net: number;
  cash: number;
  card: number;
  wallet: number;
  credit: number;
  cashIn: number;
  cashOut: number;
  /** cash that should be in the drawer: float + cash takings + cash in − cash out */
  expected: number;
  counted: number | null;
}

export type CashKind = "Cash in" | "Cash out" | "No sale";
export interface CashMove {
  id: string;
  at: number;
  kind: CashKind;
  reason: string;
  amount: number;
  by: string;
  shift: ShiftId;
}

export interface Due {
  id: string;
  bill: number;
  at: number;
  customer: number;
  kind: "Credit" | "Partial";
  channel: Channel;
  total: number;
  paidNow: number;
  /** the day the rest was paid, or null if never in our window */
  settledOn: string;
}

export type LogKind =
  | "Reprint"
  | "Price change"
  | "KOT cancelled"
  | "KOT modified"
  | "Signed in"
  | "Signed out"
  | "Drawer opened"
  | "Shift opened"
  | "Shift closed"
  | "Day closed"
  | "Menu edited";

export interface LogEntry {
  id: string;
  at: number;
  kind: LogKind;
  what: string;
  detail: string;
  by: string;
  approved: string;
  amount: number;
  channel: Channel | null;
}

export interface WasteEntry {
  id: string;
  at: number;
  ing: string;
  qty: number;
  cost: number;
  reason: string;
  by: string;
}

export interface Purchase {
  id: string;
  po: string;
  supplier: string;
  lines: { ing: string; qty: number; cost: number }[];
  amount: number;
  /** the day it was paid */
  paidOn: string;
}

export interface Punch {
  name: string;
  role: string;
  status: "On time" | "Late" | "Absent" | "Day off";
  /** minutes after midnight */
  start: number;
  inAt: number | null;
  outAt: number | null;
  lateMins: number;
  /** minutes worked, after a 30-minute break */
  mins: number;
  scheduled: number;
}

export interface CustOrder {
  id: string;
  cust: number;
  at: number;
  bill: number;
  channel: Channel;
  method: Method;
  amount: number;
  redeemed: number;
}

export interface RiderDay {
  name: string;
  orders: number;
  minsSum: number;
  late: number;
  cancelled: number;
  returned: number;
  cod: number;
  km: number;
}

export interface OpsFacts {
  modifiers: Record<string, { qty: number; net: number }>;
  deals: Record<string, { qty: number; net: number }>;
  shifts: ShiftLine[];
  cash: CashMove[];
  dues: Due[];
  log: LogEntry[];
  wastage: WasteEntry[];
  purchases: Purchase[];
  attendance: Punch[];
  customers: CustOrder[];
  riders: RiderDay[];
  /** Foodpanda orders delivered and cancelled (their riders) */
  fpDelivered: number;
  fpCancelled: number;
  /** average minutes a dine-in table stays, per trading hour */
  dineMins: number[];
  tables: number;
}

/* ------------------------------------------------------------------ fixed lists */

export interface DealDef {
  id: string;
  name: string;
  parts: string;
  price: number;
  worth: number;
  share: number;
}
export const DEALS: DealDef[] = [
  { id: "family-karahi", name: "Family Karahi Deal", parts: "Chicken karahi (full), 4 naan, raita, 1.5 L drink", price: 2750, worth: 3270, share: 0.045 },
  { id: "bbq-platter", name: "BBQ Platter for Two", parts: "Tikka, seekh, malai boti, 2 naan, 2 drinks", price: 2450, worth: 2880, share: 0.03 },
  { id: "biryani-combo", name: "Biryani Combo", parts: "Chicken biryani, raita, drink", price: 690, worth: 800, share: 0.06 },
  { id: "zinger-meal", name: "Zinger Meal", parts: "Zinger burger, fries, drink", price: 890, worth: 1050, share: 0.05 },
  { id: "student-deal", name: "Student Deal", parts: "Chicken shawarma, drink", price: 520, worth: 610, share: 0.035 },
];

export const TABLES: Record<BranchKey, number> = { gulberg: 26, dha: 22, johar: 14 };
export const RIDERS: Record<BranchKey, string[]> = { gulberg: ["Waqas Ahmed", "Bilal Shah", "Naeem Akhtar"], dha: ["Tariq Mehmood", "Ali Raza"], johar: ["Sajid Iqbal", "Shoaib Anwar"] };
export const KITCHEN_CREW: Record<BranchKey, string[]> = { gulberg: ["Ustad Rafiq", "Javed Iqbal", "Kamran Ali"], dha: ["Ustad Nasir", "Arif Hussain"], johar: ["Ustad Shafiq", "Tahir Mahmood"] };

const DINE_MINS = [52, 58, 56, 48, 44, 46, 56, 64, 72, 75, 70, 63, 56, 50];

export interface OpsInput {
  key: string;
  branch: BranchKey;
  /** trading hours that have passed, 0..hours */
  elapsed: number;
  hours: number;
  hourNet: number[];
  hourOrders: number[];
  net: number;
  orders: number;
  chNet: Record<Channel, number>;
  chOrders: Record<Channel, number>;
  pay: Record<Method, number>;
  items: { id: string; qty: number; net: number }[];
  /** the cash count was off by this much at close */
  off: number;
  waiters: string[];
  cashiers: string[];
  managers: string[];
  addDays: (key: string, n: number) => string;
}

const short = (n: string) => `${n.split(" ")[0]} ${n.split(" ")[1]?.[0] ?? ""}.`.trim();
const clock = (min: number) => {
  const h = Math.floor(min / 60) % 24;
  return `${h % 12 || 12}:${String(Math.round(min % 60)).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/* ------------------------------------------------------------------ the day */

export function buildOps(x: OpsInput): OpsFacts {
  const { r, between, pick, weighted, chance, count } = dice(`${x.key}:${x.branch}:ops`);
  const doneShare = Math.min(1, x.elapsed / x.hours);
  const people = [...x.waiters, ...x.cashiers];
  const cashier = x.cashiers[0];
  const manager = x.managers[0];
  const [yy, mm, dd] = x.key.split("-").map(Number);
  const dow = new Date(yy, mm - 1, dd).getDay();

  /** a time inside the trading hours that have passed, weighted by orders */
  const atHour = (from = 0, to = x.hours) => {
    const w = x.hourOrders.map((v, i) => (i >= from && i < to ? v : 0));
    const sum = w.reduce((a, b) => a + b, 0);
    if (!sum) return (OPEN + from) * 60 + Math.floor(r() * 60);
    let t = r() * sum;
    for (let i = 0; i < w.length; i++) {
      t -= w[i];
      if (t <= 0) return (OPEN + i) * 60 + Math.floor(r() * 60);
    }
    return (OPEN + from) * 60;
  };
  let billNo = 20000 + Math.floor(r() * 50000);
  const nextBill = () => (billNo += 1 + Math.floor(r() * 4));
  const chPick = (): Channel => weighted(["dine-in", "takeaway", "delivery", "foodpanda"] as Channel[], (c) => x.chNet[c]);

  /* add-ons, on dishes whose category offers them */
  const modifiers: OpsFacts["modifiers"] = {};
  for (const it of x.items) {
    const dish = DISH.get(it.id) as MenuItem | undefined;
    const list = dish ? CATEGORY_ADD_ONS[dish.category as keyof typeof CATEGORY_ADD_ONS] : undefined;
    if (!dish || !list) continue;
    const attach = it.qty * between(0.06, 0.16);
    list.forEach((a, i) => {
      const q = (attach * (list.length - i)) / ((list.length * (list.length + 1)) / 2);
      const k = `${dish.category}|${a.id}`;
      const cur = modifiers[k] ?? { qty: 0, net: 0 };
      modifiers[k] = { qty: cur.qty + q, net: cur.net + q * a.price };
    });
  }

  /* deals: family deals do best on weekends */
  const deals: OpsFacts["deals"] = {};
  for (const d of DEALS) {
    const wk = (dow === 0 || dow === 6) && (d.id === "family-karahi" || d.id === "bbq-platter") ? 1.35 : 1;
    const qty = x.orders * d.share * wk * between(0.75, 1.25);
    deals[d.id] = { qty, net: qty * d.price };
  }

  /* the cash drawer */
  const cash: CashMove[] = [];
  const shiftOf = (at: number): ShiftId => (at < 18 * 60 ? "day" : "night");
  const move = (kind: CashKind, reason: string, amount: number, at = atHour(), by = short(pick(x.cashiers))) => cash.push({ id: `${x.key}-${x.branch}-C${cash.length}`, at, kind, reason, amount: Math.round(amount / 10) * 10, by, shift: shiftOf(at) });
  const OUT: [string, number, number][] = [
    ["Sabzi & herbs top-up", 1200, 4200],
    ["Ice & water bottles", 400, 1200],
    ["Rider fuel advance", 500, 1500],
    ["Gas cylinder refill", 2600, 4200],
    ["Staff tea & snacks", 300, 800],
    ["Printer rolls", 450, 900],
  ];
  for (let i = count(between(1.5, 4) * doneShare); i > 0; i--) {
    const [why, a, b] = pick(OUT);
    move("Cash out", why, between(a, b));
  }
  if (x.elapsed >= 9) move("Cash out", "Cash sent to bank (mid-night drop)", between(25000, 60000) * (x.pay.Cash / 60000), (OPEN + 9) * 60 + Math.floor(r() * 50), short(manager));
  if (chance(0.55 * doneShare)) move("Cash in", "Float top-up from safe", pick([2000, 3000, 5000]), (OPEN + Math.floor(between(0, Math.max(1, x.elapsed))) * 1) * 60 + 5, short(manager));
  for (const name of RIDERS[x.branch]) if (x.chOrders.delivery > 0 && chance(0.7 * doneShare)) move("Cash in", `Rider COD deposit · ${name.split(" ")[0]}`, between(2500, 9000) * Math.min(1, x.chOrders.delivery / 6), atHour(6), short(name));
  for (let i = count(between(1, 4) * doneShare); i > 0; i--) move("No sale", pick(["Change for a guest", "Checked the float", "Wrong key pressed", "Coins swap"]), 0);
  cash.sort((a, b) => a.at - b.at);

  /* shifts: takings split by the hours each one covered */
  const shifts: ShiftLine[] = [];
  const offShift: ShiftId = chance(0.4) ? "day" : "night";
  for (const s of SHIFTS) {
    if (x.elapsed <= s.from) continue;
    const f = x.net ? x.hourNet.slice(s.from, s.to).reduce((a, b) => a + b, 0) / x.net : 0;
    const ended = x.elapsed >= s.to;
    const cin = cash.filter((c) => c.shift === s.id && c.kind === "Cash in").reduce((a, c) => a + c.amount, 0);
    const cout = cash.filter((c) => c.shift === s.id && c.kind === "Cash out").reduce((a, c) => a + c.amount, 0);
    const float = s.id === "day" ? 15000 : 10000;
    const cashTk = x.pay.Cash * f;
    const expected = float + cashTk + cin - cout;
    shifts.push({
      id: s.id,
      opened: s.id === "day" ? OPEN * 60 - 12 + Math.floor(r() * 9) : 18 * 60 + 2 + Math.floor(r() * 9),
      closed: ended ? (OPEN + s.to) * 60 + 4 + Math.floor(r() * (s.id === "night" ? 22 : 9)) : null,
      openedBy: short(s.id === "day" ? cashier : pick(x.cashiers)),
      closedBy: ended ? short(s.id === "day" ? cashier : manager) : null,
      float,
      orders: x.hourOrders.slice(s.from, s.to).reduce((a, b) => a + b, 0),
      net: x.net * f,
      cash: cashTk,
      card: x.pay.Card * f,
      wallet: (x.pay.JazzCash + x.pay.Easypaisa) * f,
      credit: x.pay.Credit * f,
      cashIn: cin,
      cashOut: cout,
      expected,
      counted: ended ? expected + (s.id === offShift ? x.off : 0) : null,
    });
  }
  // a night shift with no off left over takes the day's off if the day shift is still open
  if (shifts.length === 1 && x.off && shifts[0].counted !== null) shifts[0].counted = shifts[0].expected + x.off;

  /* known customers: phone numbers given at the counter or for delivery */
  const customers: CustOrder[] = [];
  const pool = CUSTOMERS.filter((c) => c.home === x.branch || chance(0.15));
  const methods: Method[] = ["Cash", "Card", "JazzCash", "Easypaisa"];
  const IDENT: Record<Channel, number> = { "dine-in": 0.24, takeaway: 0.2, delivery: 1, foodpanda: 0 };
  const AVG: Record<Channel, number> = { "dine-in": 2100, takeaway: 1350, delivery: 1550, foodpanda: 1400 };
  for (const ch of Object.keys(IDENT) as Channel[]) {
    for (let i = count(x.chOrders[ch] * IDENT[ch]); i > 0; i--) {
      const c: Customer = weighted(pool, (p) => p.weight);
      const credit = c.creditLimit > 0 && chance(0.45);
      const amount = Math.round((AVG[ch] * between(0.55, 1.7)) / 10) * 10;
      customers.push({
        id: `${x.key}-${x.branch}-O${customers.length}`,
        cust: c.id,
        at: atHour(ch === "delivery" ? 6 : 0),
        bill: nextBill(),
        channel: ch,
        method: credit ? "Credit" : weighted(methods, (m) => x.pay[m]),
        amount,
        redeemed: chance(0.07) ? Math.round(between(100, 500) / 50) * 50 : 0,
      });
    }
  }
  customers.sort((a, b) => a.at - b.at);

  /* pending and partial payments */
  const dues: Due[] = [];
  const creditBills = customers.filter((o) => o.method === "Credit");
  let creditLeft = x.pay.Credit - creditBills.reduce((a, o) => a + o.amount, 0);
  for (const o of creditBills) dues.push({ id: `${o.id}-D`, bill: o.bill, at: o.at, customer: o.cust, kind: "Credit", channel: o.channel, total: o.amount, paidNow: 0, settledOn: x.addDays(x.key, Math.floor(between(4, 28))) });
  while (creditLeft > 600 && CREDIT_CUSTOMERS.length) {
    const c = weighted(CREDIT_CUSTOMERS, (p) => p.weight);
    const amt = Math.min(creditLeft, Math.round(between(1500, 7000) / 10) * 10);
    creditLeft -= amt;
    dues.push({ id: `${x.key}-${x.branch}-D${dues.length}`, bill: nextBill(), at: atHour(0, 8), customer: c.id, kind: "Credit", channel: chance(0.7) ? "dine-in" : "delivery", total: amt, paidNow: 0, settledOn: x.addDays(x.key, Math.floor(between(4, 28))) });
  }
  for (let i = count(between(0, 1.8) * doneShare); i > 0; i--) {
    const c = weighted(CUSTOMERS, (p) => p.weight);
    const total = Math.round(between(2200, 9500) / 10) * 10;
    dues.push({ id: `${x.key}-${x.branch}-P${dues.length}`, bill: nextBill(), at: atHour(), customer: c.id, kind: "Partial", channel: chPick() === "foodpanda" ? "dine-in" : chPick(), total, paidNow: Math.round((total * between(0.35, 0.8)) / 100) * 100, settledOn: x.addDays(x.key, Math.floor(between(0, 9))) });
  }

  /* the audit and activity log */
  const log: LogEntry[] = [];
  const add = (kind: LogKind, what: string, detail: string, by: string, at: number, amount = 0, approved = "", channel: Channel | null = null) =>
    log.push({ id: `${x.key}-${x.branch}-L${log.length}`, at, kind, what, detail, by, approved, amount, channel });
  const dishes = x.items.filter((i) => i.qty > 0).map((i) => DISH.get(i.id)!).filter(Boolean);
  const dishName = () => (dishes.length ? weighted(dishes, (d) => (d.price >= 400 ? 3 : 1)).name : "Chicken Karahi");
  const priceOf = (name: string) => dishes.find((d) => d.name === name)?.price ?? 1000;
  for (let i = count(between(1, 5) * doneShare); i > 0; i--) {
    const ch = chPick();
    add("Reprint", `Bill #${nextBill()}`, pick(["Guest asked for a copy", "Printer jammed", "Split bill copy", "Rider's copy", "Faded print"]), short(ch === "dine-in" ? pick(x.waiters) : pick(x.cashiers)), atHour(), Math.round(between(900, 6500) / 10) * 10, chance(0.3) ? short(manager) : "No PIN needed", ch);
  }
  for (let i = count(between(-0.3, 1.4) * doneShare); i > 0; i--) {
    const name = dishName();
    const was = priceOf(name);
    const now = Math.round((was * between(0.75, 0.95)) / 10) * 10;
    add("Price change", name, `Rs ${was.toLocaleString("en-PK")} → Rs ${now.toLocaleString("en-PK")} · ${pick(["Manager override", "Open price item", "Regular guest rate", "Wrong price on menu"])}`, short(pick(people)), atHour(), now - was, short(pick(x.managers)), chPick());
  }
  for (let i = count(between(0, 3) * doneShare); i > 0; i--) {
    const name = dishName();
    add("KOT cancelled", `KOT #${100 + Math.floor(r() * 800)} · ${name}`, pick(["Guest changed order", "Wrong table punched", "Out of stock", "Duplicate KOT", "Guest left before serving"]), short(pick(x.waiters)), atHour(), priceOf(name), chance(0.25) ? "Auto" : short(pick(x.managers)), "dine-in");
  }
  for (let i = count(between(1, 5) * doneShare); i > 0; i--) {
    const name = dishName();
    add("KOT modified", `KOT #${100 + Math.floor(r() * 800)} · ${name}`, pick(["Spice level changed", "Half → Full", "Added 2 naan", "No onion, no chilli", "Qty 2 → 3", "Made it boneless"]), short(pick(x.waiters)), atHour(), 0, "", "dine-in");
  }
  for (const c of cash.filter((c) => c.kind === "No sale")) add("Drawer opened", "Cash drawer", `No sale · ${c.reason}`, c.by, c.at);

  /* attendance: who was on, and when */
  const attendance: Punch[] = [];
  const crew: [string, string][] = [
    [manager, "Manager"],
    ...x.waiters.map((n) => [n, "Waiter"] as [string, string]),
    ...x.cashiers.map((n) => [n, "Cashier"] as [string, string]),
    ...RIDERS[x.branch].map((n) => [n, "Rider"] as [string, string]),
    ...KITCHEN_CREW[x.branch].map((n) => [n, "Kitchen"] as [string, string]),
  ];
  const nowMin = (OPEN + x.elapsed) * 60;
  crew.forEach(([name, role], i) => {
    const offDay = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 7;
    const start = role === "Kitchen" ? 10 * 60 + 30 : role === "Manager" ? 11 * 60 + 30 : i % 2 ? 17 * 60 + 30 : 11 * 60 + 30;
    const scheduled = role === "Manager" ? 600 : 510;
    const end = start + scheduled + 30;
    if (offDay === dow && role !== "Manager") return attendance.push({ name, role, status: "Day off", start, inAt: null, outAt: null, lateMins: 0, mins: 0, scheduled: 0 });
    if (nowMin < start) return;
    if (chance(0.035)) return attendance.push({ name, role, status: "Absent", start, inAt: null, outAt: null, lateMins: 0, mins: 0, scheduled });
    const late = chance(0.12) ? Math.round(between(8, 45)) : 0;
    const inAt = start - (late ? 0 : Math.round(between(0, 12))) + late;
    const outPlan = end + Math.round(between(-10, 45));
    const outAt = nowMin >= outPlan ? outPlan : null;
    attendance.push({ name, role, status: late ? "Late" : "On time", start, inAt, outAt, lateMins: late, mins: Math.max(0, (outAt ?? nowMin) - inAt - 30), scheduled });
    add("Signed in", "POS sign-in", `${role} · ${late ? `${late} min late` : "on time"}`, short(name), inAt);
    if (outAt) add("Signed out", "POS sign-out", `${Math.floor((outAt - inAt - 30) / 60)}h ${String((outAt - inAt - 30) % 60).padStart(2, "0")}m worked`, short(name), outAt);
  });
  for (const s of shifts) {
    const label = SHIFTS.find((z) => z.id === s.id)!.label;
    add("Shift opened", label, `Float Rs ${s.float.toLocaleString("en-PK")}`, s.openedBy, s.opened);
    if (s.closed !== null && s.counted !== null) add("Shift closed", label, s.counted === s.expected ? "Drawer balanced" : `${s.counted > s.expected ? "Excess" : "Short"} Rs ${Math.abs(Math.round(s.counted - s.expected)).toLocaleString("en-PK")}`, s.closedBy ?? short(manager), s.closed, Math.round(s.counted - s.expected), short(manager));
  }
  if (x.elapsed >= x.hours) add("Day closed", "Z-report printed", `Clock ${clock((OPEN + x.hours) * 60 + 35)}`, short(manager), (OPEN + x.hours) * 60 + 35);
  if (chance(0.12 * doneShare)) {
    const name = dishName();
    add("Menu edited", name, pick(["Marked sold out", "Back in stock", "Photo changed", "Description updated"]), short(manager), atHour(0, 4));
  }
  log.sort((a, b) => a.at - b.at);

  /* wastage: perishables, mostly before and after service */
  const wastage: WasteEntry[] = [];
  const perish = INGREDIENTS.filter((i) => i.perishable);
  const used = usageOf(x.items);
  for (let i = count(between(2, 6) * doneShare); i > 0; i--) {
    const ing = weighted(perish, (p) => (used[p.id] ?? 0) * p.cost + 50);
    const base = Math.max(0.2, (used[ing.id] ?? 1) * between(0.01, 0.05));
    const qty = ing.unit === "pcs" ? Math.max(1, Math.round(base)) : Math.round(base * 10) / 10;
    wastage.push({ id: `${x.key}-${x.branch}-W${wastage.length}`, at: chance(0.5) ? (OPEN + x.hours) * 60 + 10 : atHour(), ing: ing.id, qty, cost: qty * ing.cost, reason: pick(["Spoiled / expired", "Spoiled / expired", "Over-prepared", "Dropped or spilled", "Burnt", "Returned by guest", "Failed quality check"]), by: short(pick(KITCHEN_CREW[x.branch])) });
  }
  wastage.sort((a, b) => a.at - b.at);

  /* purchases: each supplier delivers on its own rhythm, for what the next days need */
  const purchases: Purchase[] = [];
  const dayNo = Math.round(Date.UTC(yy, mm - 1, dd) / 86_400_000);
  const branchOffset = { gulberg: 0, dha: 1, johar: 2 }[x.branch];
  const fullUse = usageOf(x.items.map((i) => ({ id: i.id, qty: doneShare ? i.qty / doneShare : i.qty })), (x.chOrders.takeaway + x.chOrders.delivery + x.chOrders.foodpanda) / Math.max(doneShare, 0.05));
  for (const s of SUPPLIERS) {
    if ((dayNo + branchOffset) % s.every !== 0) continue;
    const lines = INGREDIENTS.filter((i) => i.supplier === s.id)
      .map((i) => {
        const q = (fullUse[i.id] ?? 0) * s.every * between(0.95, 1.18);
        const qty = i.unit === "pcs" ? Math.ceil(q / 12) * 12 : Math.ceil(q);
        return { ing: i.id, qty, cost: qty * i.cost };
      })
      .filter((l) => l.qty > 0);
    if (!lines.length) continue;
    purchases.push({ id: `${x.key}-${x.branch}-PO${purchases.length}`, po: `PO-${x.key.slice(2, 4)}${x.key.slice(5, 7)}${x.key.slice(8)}-${branchOffset + 1}${purchases.length + 1}`, supplier: s.id, lines, amount: lines.reduce((a, l) => a + l.cost, 0), paidOn: x.addDays(x.key, s.terms + (s.terms ? Math.floor(between(-2, 6)) : 0)) });
  }

  /* own riders carry the own-delivery orders */
  const riders: RiderDay[] = [];
  const rs = RIDERS[x.branch];
  const rw = rs.map((_, i) => (1.2 - i * 0.15) * between(0.8, 1.2));
  const rws = rw.reduce((a, b) => a + b, 0);
  rs.forEach((name, i) => {
    const orders = (x.chOrders.delivery * rw[i]) / rws;
    const avg = between(24, 36) + (x.branch === "johar" ? 4 : 0);
    riders.push({ name, orders, minsSum: orders * avg, late: orders * Math.min(0.35, Math.max(0.02, (avg - 26) * 0.025)), cancelled: orders * between(0.01, 0.045), returned: orders * between(0, 0.02), cod: ((x.chNet.delivery * rw[i]) / rws) * between(0.5, 0.65), km: orders * between(3.5, 6.2) });
  });

  return {
    modifiers,
    deals,
    shifts,
    cash,
    dues,
    log,
    wastage,
    purchases,
    attendance,
    customers,
    riders,
    fpDelivered: x.chOrders.foodpanda,
    fpCancelled: x.chOrders.foodpanda * between(0.015, 0.04),
    dineMins: DINE_MINS.map((m) => m * between(0.9, 1.1)),
    tables: TABLES[x.branch],
  };
}

export const clockText = clock;
export const shortName = short;
