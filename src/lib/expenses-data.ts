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

export type ExpenseBranch = Exclude<BranchId, "all"> | "all" | (string & {});
export const BRANCH_NAME: Record<string, string> = { gulberg: "Gulberg", dha: "DHA", johar: "Johar Town", all: "All branches" };
/** The table's narrow Branch column. */
export const BRANCH_SHORT: Record<string, string> = { gulberg: "Gulberg", dha: "DHA", johar: "Johar", all: "All" };

export function branchLabel(branchId: string, activeName?: string): string {
  if (activeName) return activeName;
  return BRANCH_NAME[branchId] ?? branchId;
}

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
  /** uploaded server image URL (never a blob: URL) */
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
  status?: "approved" | "pending" | "rejected";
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
  /** recurring bill id + month, or due-<expenseId>, so paying one never pays next month's */
  id: string;
  what: string;
  who: string;
  cat: CatId;
  branch: ExpenseBranch;
  due: number;
  amount: number;
}

/** Targets the strip measures food cost and prime cost against (share of sales). */
export const FOOD_TARGET = 35;
export const PRIME_TARGET = 60;

const DAY = 86_400_000;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** An expense a team member asked for before spending (or above approval threshold): waits for a manager to approve or reject it. */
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
  dueBy?: number;
  repeat?: boolean;
  receipt?: boolean;
  receiptUrl?: string;
  decidedAt?: number | null;
  decidedByName?: string | null;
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
