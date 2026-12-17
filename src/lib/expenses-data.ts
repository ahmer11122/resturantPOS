/* Expenses: what the restaurant spends, by category, branch and how it was paid. Demo data is placed
   around "now" in the browser so today, yesterday and this month always have something in them. */

import {
  Banknote,
  Bike,
  Building2,
  Carrot,
  CreditCard,
  CupSoda,
  Ellipsis,
  Flame,
  Landmark,
  Megaphone,
  Package,
  Smartphone,
  SprayCan,
  UsersRound,
  Wallet,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { BranchId } from "@/lib/pos-data";

export type CatId = "ing" | "bev" | "sal" | "rent" | "util" | "fuel" | "pack" | "rep" | "cln" | "mkt" | "del" | "oth";

export interface Category {
  id: CatId;
  name: string;
  /** a few examples, shown under the name in the add form */
  hint: string;
  icon: LucideIcon;
  /** monthly bills (rent, salaries, utilities) draw dark in the breakdown; day-to-day buying draws orange */
  bill?: boolean;
}

export const CATEGORIES: Category[] = [
  { id: "ing", name: "Ingredients", hint: "Meat, sabzi, dairy, spices", icon: Carrot },
  { id: "bev", name: "Beverages", hint: "Cold drinks, water", icon: CupSoda },
  { id: "sal", name: "Salaries & wages", hint: "Payroll, advances, daily wages", icon: UsersRound, bill: true },
  { id: "rent", name: "Rent", hint: "Branch rent", icon: Building2, bill: true },
  { id: "util", name: "Electricity & water", hint: "LESCO, WASA, internet", icon: Zap, bill: true },
  { id: "fuel", name: "Gas & fuel", hint: "LPG, Sui gas, diesel", icon: Flame },
  { id: "pack", name: "Packaging", hint: "Boxes, bags, foil", icon: Package },
  { id: "rep", name: "Repairs", hint: "Kitchen, AC, freezers", icon: Wrench },
  { id: "cln", name: "Cleaning", hint: "Supplies, pest control", icon: SprayCan },
  { id: "mkt", name: "Marketing", hint: "Ads, printing", icon: Megaphone },
  { id: "del", name: "Delivery fees", hint: "Foodpanda commission", icon: Bike },
  { id: "oth", name: "Other", hint: "Staff meals, transport", icon: Ellipsis },
];
export const catOf = (id: CatId) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

export type PayId = "drawer" | "petty" | "bank" | "jazz" | "card";
export const PAY: Record<PayId, { name: string; icon: LucideIcon }> = {
  drawer: { name: "Cash drawer", icon: Banknote },
  petty: { name: "Petty cash", icon: Wallet },
  bank: { name: "Bank", icon: Landmark },
  jazz: { name: "JazzCash", icon: Smartphone },
  card: { name: "Card ··4410", icon: CreditCard },
};
/** How each expense was paid, in the words the table uses. */
export const payLabel = (e: Pick<Expense, "pay">) => PAY[e.pay].name;
/** Cash that leaves the restaurant's own tills, which day close has to account for. */
export const isCash = (p: PayId) => p === "drawer" || p === "petty";

export type ExpenseBranch = Exclude<BranchId, "all"> | "all";
export const BRANCH_NAME: Record<ExpenseBranch, string> = { gulberg: "Gulberg", dha: "DHA", johar: "Johar Town", all: "All branches" };
/** The table's narrow Branch column. */
export const BRANCH_SHORT: Record<ExpenseBranch, string> = { gulberg: "Gulberg", dha: "DHA", johar: "Johar", all: "All" };

export interface Expense {
  id: string;
  at: number;
  what: string;
  vendor: string;
  cat: CatId;
  branch: ExpenseBranch;
  pay: PayId;
  by: string;
  amount: number;
  receipt: boolean;
  /** a photo taken in this session */
  receiptUrl?: string;
  note?: string;
  /** a monthly bill it settles */
  repeat?: boolean;
  /** how much of `amount` has been paid so far; missing means all of it (bought on credit when less) */
  paid?: number;
  /** when the rest should be paid by */
  dueBy?: number;
  /** each payment made towards it, oldest first; only kept for expenses that were part paid */
  payments?: Payment[];
}

export interface Payment {
  at: number;
  amount: number;
  pay: PayId;
}

/** What has been paid of an expense. */
export const paidOf = (e: Pick<Expense, "amount" | "paid">) => Math.min(e.amount, e.paid ?? e.amount);
/** What is still owed on it: zero once paid in full. */
export const owedOf = (e: Pick<Expense, "amount" | "paid">) => e.amount - paidOf(e);
/** How a due date reads against today: "Overdue by 2 days", "Due today", "Due in 5 days". */
export function dueWords(dueBy: number, now: number) {
  const n = daysUntil(dueBy, now);
  if (n < 0) return { text: `Overdue by ${-n} ${n === -1 ? "day" : "days"}`, late: true };
  if (n === 0) return { text: "Due today", late: false };
  if (n === 1) return { text: "Due tomorrow", late: false };
  return { text: `Due in ${n} days`, late: false };
}

export interface UpcomingBill {
  /** recurring bill id + month, so paying one never pays next month's */
  id: string;
  what: string;
  who: string;
  cat: CatId;
  branch: ExpenseBranch;
  due: number;
  amount: number;
}

/** The person who adds expenses on this device (the signed-in manager). */
export const CURRENT_USER = "Asad Khan";

/** Monthly payroll, used to count labour in prime cost for the days in a period. */
export const MONTHLY_PAYROLL = 1260000;

/** Targets the strip measures food cost and prime cost against (share of sales). */
export const FOOD_TARGET = 35;
export const PRIME_TARGET = 60;

const DAY = 86_400_000;
/** How far back the demo data goes: two years, so whole years can be compared. */
const HISTORY = 730;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bills that come every month on the same date. */
interface Recurring {
  key: string;
  day: number;
  what: string | ((due: Date) => string);
  who: string;
  cat: CatId;
  branch: ExpenseBranch;
  pay: PayId;
  by: string;
  amount: number;
}
const RECURRING: Recurring[] = [
  { key: "rent-gul", day: 1, what: "Rent · Gulberg branch", who: "Gulberg Properties", cat: "rent", branch: "gulberg", pay: "bank", by: "Sana Mir", amount: 250000 },
  { key: "rent-jhr", day: 1, what: "Rent · Johar Town branch", who: "Khan Builders", cat: "rent", branch: "johar", pay: "bank", by: "Sana Mir", amount: 200000 },
  { key: "advance", day: 2, what: "Salary advances", who: "11 staff", cat: "sal", branch: "all", pay: "bank", by: "Sana Mir", amount: 240000 },
  { key: "net", day: 3, what: "Internet · 3 branches", who: "Nayatel", cat: "util", branch: "all", pay: "bank", by: "Faisal Mirza", amount: 13500 },
  { key: "wasa", day: 3, what: "Water · 3 branches", who: "WASA", cat: "util", branch: "all", pay: "bank", by: "Faisal Mirza", amount: 9800 },
  { key: "ads", day: 4, what: "Instagram ads", who: "Meta", cat: "mkt", branch: "all", pay: "card", by: "Sana Mir", amount: 25000 },
  { key: "rent-dha", day: 10, what: "Rent · DHA branch", who: "Malik Estates", cat: "rent", branch: "dha", pay: "bank", by: "Sana Mir", amount: 200000 },
  { key: "payroll", day: 10, what: (d) => `Payroll · ${MONTHS[(d.getMonth() + 11) % 12]} salaries`, who: "28 staff", cat: "sal", branch: "all", pay: "bank", by: "Sana Mir", amount: MONTHLY_PAYROLL },
  { key: "sngpl", day: 11, what: "Sui gas · Gulberg", who: "SNGPL", cat: "fuel", branch: "gulberg", pay: "bank", by: "Faisal Mirza", amount: 18600 },
  { key: "lesco-g", day: 12, what: "Electricity · Gulberg", who: "LESCO", cat: "util", branch: "gulberg", pay: "bank", by: "Faisal Mirza", amount: 86400 },
  { key: "lesco-d", day: 12, what: "Electricity · DHA", who: "LESCO", cat: "util", branch: "dha", pay: "bank", by: "Faisal Mirza", amount: 71200 },
  { key: "lesco-j", day: 14, what: "Electricity · Johar Town", who: "LESCO", cat: "util", branch: "johar", pay: "bank", by: "Faisal Mirza", amount: 38900 },
];
const billName = (r: Recurring, due: Date) => (typeof r.what === "function" ? r.what(due) : r.what);

const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
const at = (dayStart: number, h: number, m: number) => dayStart + (h * 60 + m) * 60_000;
const round = (n: number, to = 50) => Math.round(n / to) * to;

/**
 * Two years of expenses up to `now`: today's and yesterday's in detail, the everyday buying
 * before that, and each month's bills on their dates.
 */
export function seedExpenses(now: number): Expense[] {
  const rand = mulberry32(2412);
  const out: Expense[] = [];
  const today = midnight(now);
  let n = 0;
  const push = (e: Omit<Expense, "id">) => out.push({ ...e, id: `E-${(++n).toString().padStart(4, "0")}` });
  const dayStart = (offset: number) => new Date(today).setDate(new Date(today).getDate() - offset);

  // today
  const t = dayStart(0);
  [
    { at: at(t, 9, 40), what: "Vegetables and herbs", vendor: "Badami Bagh Sabzi Mandi", cat: "ing", branch: "gulberg", pay: "drawer", by: "Bilal Qureshi", receipt: true, amount: 14850 },
    { at: at(t, 10, 15), what: "Chicken, 60 kg", vendor: "Al-Madina Poultry", cat: "ing", branch: "gulberg", pay: "bank", by: "Bilal Qureshi", receipt: true, amount: 41400 },
    { at: at(t, 11, 5), what: "LPG cylinders ×2", vendor: "Al-Noor Gas", cat: "fuel", branch: "gulberg", pay: "petty", by: "Bilal Qureshi", receipt: false, amount: 26400 },
    { at: at(t, 12, 30), what: "Generator diesel, 40 L", vendor: "PSO Main Boulevard", cat: "fuel", branch: "dha", pay: "jazz", by: "Faisal Mirza", receipt: true, amount: 11280 },
    { at: at(t, 14, 10), what: "Tandoor repair", vendor: "Ustad Rafiq", cat: "rep", branch: "johar", pay: "drawer", by: "Nida Kamal", receipt: false, amount: 6500 },
    { at: at(t, 15, 45), what: "Takeaway boxes and bags", vendor: "Hafiz Packaging", cat: "pack", branch: "gulberg", pay: "drawer", by: "Usman Malik", receipt: true, amount: 8750 },
    { at: at(t, 16, 20), what: "Staff tea and lunch", vendor: "Butt Tea Stall", cat: "oth", branch: "gulberg", pay: "drawer", by: "Usman Malik", receipt: false, amount: 1850 },
    { at: at(t, 17, 5), what: "Cold drink crates", vendor: "Pepsi distributor", cat: "bev", branch: "dha", pay: "bank", by: "Faisal Mirza", receipt: true, amount: 18600 },
  ].forEach((e) => e.at <= now && push(e as Omit<Expense, "id">));

  // yesterday
  const y = dayStart(1);
  [
    { at: at(y, 8, 45), what: "Milk and yoghurt", vendor: "Gujjar Dairy", cat: "ing", branch: "dha", pay: "drawer", by: "Nida Kamal", receipt: true, amount: 9600 },
    { at: at(y, 10, 20), what: "Mutton and beef", vendor: "Butt Meat Shop", cat: "ing", branch: "johar", pay: "bank", by: "Bilal Qureshi", receipt: true, amount: 62000 },
    { at: at(y, 18, 0), what: "Weekly commission", vendor: "Foodpanda", cat: "del", branch: "all", pay: "bank", by: "Automatic", receipt: true, amount: 41300, repeat: true },
    { at: at(y, 21, 10), what: "Freezer compressor", vendor: "Cool Tech Services", cat: "rep", branch: "gulberg", pay: "bank", by: "Sana Mir", receipt: true, amount: 42000 },
  ].forEach((e) => push(e as Omit<Expense, "id">));

  // everyday buying before that
  const branches: ExpenseBranch[] = ["gulberg", "dha", "johar"];
  for (let o = 2; o <= HISTORY; o++) {
    const d = dayStart(o);
    const br = branches[o % 3];
    const cash = (p: PayId) => (isCash(p) ? rand() > 0.12 : true);
    const kg = 30 + Math.round(rand() * 15);
    const rate = 640 + Math.round((70 - o) * (o <= 70 ? 0.7 : 0.2));
    push({ at: at(d, 8, 40), what: "Milk and yoghurt", vendor: "Gujjar Dairy", cat: "ing", branch: "dha", pay: "drawer", by: "Nida Kamal", receipt: cash("drawer"), amount: round(8000 + rand() * 3000) });
    push({ at: at(d, 9, 30), what: "Vegetables and herbs", vendor: "Badami Bagh Sabzi Mandi", cat: "ing", branch: "gulberg", pay: "drawer", by: "Bilal Qureshi", receipt: cash("drawer"), amount: round(12000 + rand() * 5000) });
    push({ at: at(d, 10, 10), what: `Chicken, ${kg} kg`, vendor: "Al-Madina Poultry", cat: "ing", branch: br, pay: "bank", by: "Bilal Qureshi", receipt: true, amount: round(kg * rate, 10) });
    if (o % 2 === 0) push({ at: at(d, 10, 30), what: "Mutton and beef", vendor: "Butt Meat Shop", cat: "ing", branch: branches[(o + 1) % 3], pay: "bank", by: "Bilal Qureshi", receipt: true, amount: round(33000 + rand() * 12000, 500) });
    if (o % 3 === 0) push({ at: at(d, 11, 0), what: "LPG cylinders ×2", vendor: "Al-Noor Gas", cat: "fuel", branch: br, pay: "petty", by: "Bilal Qureshi", receipt: cash("petty"), amount: 26400 });
    if (o % 4 === 1) push({ at: at(d, 12, 20), what: "Generator diesel, 40 L", vendor: "PSO Main Boulevard", cat: "fuel", branch: "dha", pay: "jazz", by: "Faisal Mirza", receipt: true, amount: 11280 });
    if (o % 2 === 1) push({ at: at(d, 13, 30), what: "Staff tea and lunch", vendor: "Butt Tea Stall", cat: "oth", branch: br, pay: "drawer", by: "Usman Malik", receipt: cash("drawer"), amount: round(1500 + rand() * 1000) });
    if (o % 5 === 0) push({ at: at(d, 14, 0), what: "Cleaning supplies", vendor: "Imtiaz Super Market", cat: "cln", branch: br, pay: "drawer", by: "Usman Malik", receipt: cash("drawer"), amount: round(2000 + rand() * 1500) });
    if (o % 4 === 0) push({ at: at(d, 15, 40), what: "Takeaway boxes and bags", vendor: "Hafiz Packaging", cat: "pack", branch: "gulberg", pay: "drawer", by: "Usman Malik", receipt: cash("drawer"), amount: round(7000 + rand() * 3000) });
    if (o % 3 === 1) push({ at: at(d, 17, 0), what: "Cold drink crates", vendor: "Pepsi distributor", cat: "bev", branch: branches[(o + 2) % 3], pay: "bank", by: "Faisal Mirza", receipt: true, amount: round(14000 + rand() * 6000, 100) });
    if (o % 7 === 1) push({ at: at(d, 18, 0), what: "Weekly commission", vendor: "Foodpanda", cat: "del", branch: "all", pay: "bank", by: "Automatic", receipt: true, amount: round(38000 + rand() * 7000, 100), repeat: true });
    if (o % 17 === 6) push({ at: at(d, 16, 10), what: "AC service", vendor: "Cool Tech Services", cat: "rep", branch: br, pay: "drawer", by: "Sana Mir", receipt: true, amount: 4500 });
  }

  // each month's bills on their dates, up to yesterday
  for (let o = 1; o <= HISTORY; o++) {
    const d = dayStart(o);
    const date = new Date(d);
    for (const r of RECURRING) {
      if (date.getDate() !== r.day) continue;
      push({ at: at(d, 11, 30), what: billName(r, date), vendor: r.who, cat: r.cat, branch: r.branch, pay: r.pay, by: r.by, receipt: true, amount: r.amount, repeat: true });
    }
  }

  // a few things bought on credit, so there are balances to follow up: part paid, nothing paid, and one overdue
  const credit = (hit: (e: Expense) => boolean, paid: number, dueOffset: number) => {
    const e = out.find(hit);
    if (!e) return;
    e.paid = paid;
    e.dueBy = dayStart(-dueOffset);
    e.payments = paid ? [{ at: e.at, amount: paid, pay: e.pay }] : [];
  };
  credit((e) => e.at >= y && e.at < t && e.what === "Mutton and beef", 30000, 5);
  credit((e) => e.at >= y && e.at < t && e.what === "Freezer compressor", 20000, 2);
  credit((e) => e.at < y && e.vendor === "Pepsi distributor", 0, 1);
  credit((e) => e.at >= dayStart(5) && e.at < dayStart(3) && e.what === "Mutton and beef", 25000, -1);

  return out.sort((a, b) => b.at - a.at);
}

/** An expense a team member asked for before spending: waits for a manager to approve or reject it. */
export interface ExpenseRequest {
  id: string;
  /** when it was asked for */
  at: number;
  what: string;
  vendor: string;
  cat: CatId;
  branch: ExpenseBranch;
  pay: PayId;
  amount: number;
  by: string;
  /** why it is needed, in the requester's words */
  note: string;
}

/** A few requests waiting for approval, placed back from now. */
export function seedRequests(now: number): ExpenseRequest[] {
  const HOUR = 3_600_000;
  return [
    { id: "R-0104", at: now - 2 * HOUR, what: "Walk-in freezer compressor", vendor: "Cool Tech Services", cat: "rep", branch: "johar", pay: "bank", amount: 68000, by: "Nida Kamal", note: "Compressor is failing, the quote is valid till Friday." },
    { id: "R-0103", at: now - 5 * HOUR, what: "Chicken for Sunday booking, 90 kg", vendor: "Al-Madina Poultry", cat: "ing", branch: "gulberg", pay: "bank", amount: 58500, by: "Bilal Qureshi", note: "Birthday event for 120 guests on Sunday night." },
    { id: "R-0102", at: now - 20 * HOUR, what: "Instagram boost, weekend offer", vendor: "Meta", cat: "mkt", branch: "all", pay: "card", amount: 15000, by: "Sana Mir", note: "Three days, targeting Gulberg and DHA." },
    { id: "R-0101", at: now - 27 * HOUR, what: "Deep clean of both kitchens", vendor: "Imtiaz Super Market", cat: "cln", branch: "dha", pay: "drawer", amount: 9500, by: "Usman Malik", note: "Monthly deep clean, supplies only." },
  ];
}

/** The next time each monthly bill falls due, from today on. Paying one removes it by its id. */
export function upcomingBills(now: number): UpcomingBill[] {
  const today = midnight(now);
  const t = new Date(today);
  return RECURRING.map((r) => {
    let due = new Date(t.getFullYear(), t.getMonth(), r.day).getTime();
    if (due < today) due = new Date(t.getFullYear(), t.getMonth() + 1, r.day).getTime();
    const d = new Date(due);
    return { id: `${r.key}-${d.getFullYear()}-${d.getMonth() + 1}`, what: billName(r, d), who: r.who, cat: r.cat, branch: r.branch, due, amount: r.amount };
  }).sort((a, b) => a.due - b.due || b.amount - a.amount);
}

/* ------------------------------------------------------------------ periods */

export type PeriodId = "today" | "week" | "month" | "last-month" | "year" | "last-year" | "custom";
/** A range of days picked by hand, as "2026-03-31" dates. */
export interface DayRange {
  from: string;
  to: string;
}
export interface Period {
  id: PeriodId;
  label: string;
  /** the dates it covers, e.g. "1–5 Dec" */
  span: string;
  from: number;
  to: number;
  /** the same length of time just before, to compare with */
  prevFrom: number;
  prevTo: number;
  prevLabel: string;
  days: number;
}

const short = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const spanOf = (from: number, to: number) => {
  const a = new Date(from), b = new Date(to - 1);
  if (a.toDateString() === b.toDateString()) return short(from);
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${short(to - 1)}` : `${short(from)} – ${short(to - 1)}`;
};

/** "1 Jan 2025 – 31 Mar 2026": a span with its years, for ranges that can reach across them. */
const spanWithYears = (from: number, to: number) => {
  const f = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return from === to - DAY ? f(from) : `${f(from)} – ${f(to - DAY)}`;
};
/** The day a "2026-03-31" string stands for, at midnight. */
export const dayStartOf = (iso: string) => new Date(`${iso}T00:00`).getTime();

export function periodOf(id: PeriodId, now: number, range?: DayRange | null): Period {
  const today = midnight(now);
  const tomorrow = today + DAY;
  const d = new Date(today);
  if (id === "custom" && range) {
    const a = dayStartOf(range.from);
    const b = dayStartOf(range.to);
    const from = Math.min(a, b);
    const to = Math.max(a, b) + DAY;
    const len = to - from;
    const prevFrom = from - len;
    const sameYear = new Date(from).getFullYear() === new Date(to - DAY).getFullYear();
    return { id, label: "Custom range", span: sameYear ? spanOf(from, to) : spanWithYears(from, to), from, to, prevFrom, prevTo: from, prevLabel: spanWithYears(prevFrom, from), days: Math.round(len / DAY) };
  }
  if (id === "year") {
    const from = new Date(d.getFullYear(), 0, 1).getTime();
    const days = Math.round((tomorrow - from) / DAY);
    const prevFrom = new Date(d.getFullYear() - 1, 0, 1).getTime();
    // the same stretch of last year
    const prevTo = new Date(d.getFullYear() - 1, 0, 1 + days).getTime();
    return { id, label: String(d.getFullYear()), span: spanOf(from, tomorrow), from, to: tomorrow, prevFrom, prevTo, prevLabel: `${d.getFullYear() - 1}`, days };
  }
  if (id === "last-year") {
    const from = new Date(d.getFullYear() - 1, 0, 1).getTime();
    const to = new Date(d.getFullYear(), 0, 1).getTime();
    const prevFrom = new Date(d.getFullYear() - 2, 0, 1).getTime();
    return { id, label: String(d.getFullYear() - 1), span: spanOf(from, to), from, to, prevFrom, prevTo: from, prevLabel: `${d.getFullYear() - 2}`, days: Math.round((to - from) / DAY) };
  }
  if (id === "today") {
    return { id, label: "Today", span: d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }), from: today, to: tomorrow, prevFrom: today - DAY, prevTo: today, prevLabel: "yesterday", days: 1 };
  }
  if (id === "week") {
    const from = new Date(today).setDate(d.getDate() - 6);
    const prevFrom = new Date(today).setDate(d.getDate() - 13);
    return { id, label: "Last 7 days", span: spanOf(from, tomorrow), from, to: tomorrow, prevFrom, prevTo: from, prevLabel: spanOf(prevFrom, from), days: 7 };
  }
  if (id === "month") {
    const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const prevFrom = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
    // the same days of last month, capped at its length
    const prevDays = Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth(), 0).getDate());
    const prevTo = new Date(d.getFullYear(), d.getMonth() - 1, prevDays + 1).getTime();
    return { id, label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, span: spanOf(from, tomorrow), from, to: tomorrow, prevFrom, prevTo, prevLabel: spanOf(prevFrom, prevTo), days: d.getDate() };
  }
  const from = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const to = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const prevFrom = new Date(d.getFullYear(), d.getMonth() - 2, 1).getTime();
  return { id, label: `${MONTHS[new Date(from).getMonth()]} ${new Date(from).getFullYear()}`, span: spanOf(from, to), from, to, prevFrom, prevTo: from, prevLabel: MONTHS[new Date(prevFrom).getMonth()], days: Math.round((to - from) / DAY) };
}

/** The periods offered as ready picks; "custom" is chosen with its own dates. */
export const PERIODS: PeriodId[] = ["today", "week", "month", "last-month", "year", "last-year"];
export const PERIOD_NAME: Record<PeriodId, string> = { today: "Today", week: "Last 7 days", month: "This month", "last-month": "Last month", year: "This year", "last-year": "Last year", custom: "Custom range" };

/** How a period reads inside a sentence: "this month", "today", "1 Jan – 31 Mar". */
export const periodWords = (p: Period) => (p.id === "month" ? "this month" : p.id === "today" ? "today" : p.id === "week" ? "last 7 days" : p.id === "year" ? "this year" : p.id === "custom" ? p.span : p.label);

/** The period as a URL query, so a page opened from a card shows the same dates. */
export const periodQuery = (id: PeriodId, range: DayRange | null) => (id === "custom" && range ? `period=custom&from=${range.from}&to=${range.to}` : `period=${id}`);

/** Reads the period back from a URL query; "month" when there is none or it makes no sense. */
export function readPeriod(get: (k: string) => string | null): { id: PeriodId; range: DayRange | null } {
  const id = get("period");
  if (id === "custom") {
    const from = get("from");
    const to = get("to");
    const ok = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dayStartOf(v));
    if (ok(from) && ok(to)) return { id, range: { from, to } };
  }
  return { id: id && (PERIODS as string[]).includes(id) ? (id as PeriodId) : "month", range: null };
}

/** "5 Dec 2026": the date shown on each row. */
export const dateLabel = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const dayKey = (t: number) => new Date(t).toDateString();
export const clock = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const daysUntil = (due: number, now: number) => Math.round((due - midnight(now)) / DAY);
