"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { CURRENT_USER, owedOf, seedExpenses, seedRequests, upcomingBills, type Expense, type ExpenseRequest, type PayId, type UpcomingBill } from "@/lib/expenses-data";

export type NewExpense = Omit<Expense, "id" | "by" | "receipt"> & { receiptUrl?: string; receipt?: boolean; /** defaults to the signed-in manager */ by?: string };

interface ExpensesState {
  /** newest first */
  expenses: Expense[];
  /** monthly bills not paid yet, soonest first */
  bills: UpcomingBill[];
  add: (e: NewExpense) => Expense;
  attachReceipt: (id: string, url: string) => void;
  /** pays some of what is still owed on an expense bought on credit (never more than is owed) */
  settle: (id: string, amount: number, pay: PayId) => void;
  /** pays one amount across several expenses of the same vendor, in the order given, each up to what it still owes */
  settleMany: (ids: string[], amount: number, pay: PayId) => void;
  remove: (id: string) => void;
  /** rewrites an expense with the edited form values, keeping who added it */
  update: (id: string, e: NewExpense) => void;
  /** records the bill as an expense paid from the bank today */
  payBill: (id: string) => Expense | undefined;
  /** expenses team members asked for that still wait for a decision, newest first */
  requests: ExpenseRequest[];
  /** turns the request into an expense, with the requester as "added by" */
  approve: (id: string) => Expense | undefined;
  reject: (id: string) => void;
  /** puts a rejected request back among the pending ones */
  restore: (id: string) => void;
  /** vendors used most, for the add form's suggestions */
  vendors: string[];
}

const Ctx = createContext<ExpensesState | null>(null);

/* Seeded once per page load, in the browser only (the server has no "now" to place it around). */
let seeded: { expenses: Expense[]; bills: UpcomingBill[]; requests: ExpenseRequest[] } | null = null;
const seed = () => (seeded ??= { expenses: seedExpenses(Date.now()), bills: upcomingBills(Date.now()), requests: seedRequests(Date.now()) });
const NONE: Expense[] = [];
const NO_BILLS: UpcomingBill[] = [];
const NO_REQUESTS: ExpenseRequest[] = [];

export function ExpensesProvider({ children }: { children: ReactNode }) {
  const { now } = useDashboard();
  // null until the first change; until then everything is the seed (empty on the server)
  const [edited, setEdited] = useState<Expense[] | null>(null);
  const [paid, setPaid] = useState<string[]>([]);
  /** requests already decided, approved or rejected */
  const [decided, setDecided] = useState<string[]>([]);
  const expenses = edited ?? (now ? seed().expenses : NONE);
  const bills = useMemo(() => (now ? seed().bills.filter((b) => !paid.includes(b.id)) : NO_BILLS), [now, paid]);
  const change = useCallback((fn: (l: Expense[]) => Expense[]) => setEdited((l) => fn(l ?? seed().expenses)), []);

  const add = useCallback(
    (n: NewExpense) => {
      const part = n.paid !== undefined && n.paid < n.amount;
      const e: Expense = { ...n, id: `E-${Date.now().toString(36)}`, by: n.by ?? CURRENT_USER, receipt: n.receipt ?? !!n.receiptUrl, ...(part ? { payments: n.paid ? [{ at: n.at, amount: n.paid, pay: n.pay }] : [] } : { paid: undefined, dueBy: undefined }) };
      change((l) => [e, ...l].sort((a, b) => b.at - a.at));
      return e;
    },
    [change],
  );

  const attachReceipt = useCallback((id: string, url: string) => change((l) => l.map((e) => (e.id === id ? { ...e, receipt: true, receiptUrl: url } : e))), [change]);
  const settle = useCallback(
    (id: string, amount: number, pay: PayId) =>
      change((l) =>
        l.map((e) => {
          const give = Math.min(amount, owedOf(e));
          if (e.id !== id || give <= 0) return e;
          const paid = (e.paid ?? e.amount) + give;
          return { ...e, paid, payments: [...(e.payments ?? []), { at: Date.now(), amount: give, pay }] };
        }),
      ),
    [change],
  );
  const settleMany = useCallback(
    (ids: string[], amount: number, pay: PayId) =>
      change((l) => {
        let left = amount;
        const give = new Map<string, number>();
        for (const id of ids) {
          const e = l.find((x) => x.id === id);
          if (!e || left <= 0) continue;
          const part = Math.min(left, owedOf(e));
          if (part > 0) give.set(id, part);
          left -= part;
        }
        const at = Date.now();
        return l.map((e) => {
          const part = give.get(e.id);
          return part ? { ...e, paid: (e.paid ?? e.amount) + part, payments: [...(e.payments ?? []), { at, amount: part, pay }] } : e;
        });
      }),
    [change],
  );
  const update = useCallback(
    (id: string, n: NewExpense) => {
      const part = n.paid !== undefined && n.paid < n.amount;
      change((l) =>
        l
          .map((o) => (o.id !== id ? o : { ...o, ...n, by: o.by, receipt: n.receipt ?? (o.receipt || !!n.receiptUrl), receiptUrl: n.receiptUrl ?? o.receiptUrl, ...(part ? { payments: n.paid ? [{ at: n.at, amount: n.paid, pay: n.pay }] : [] } : { paid: undefined, dueBy: undefined, payments: undefined }) }))
          .sort((a, b) => b.at - a.at),
      );
    },
    [change],
  );
  const remove = useCallback((id: string) => change((l) => l.filter((e) => e.id !== id)), [change]);

  const payBill = useCallback(
    (id: string) => {
      const b = seed().bills.find((x) => x.id === id);
      if (!b) return undefined;
      setPaid((p) => [...p, id]);
      return add({ at: Date.now(), what: b.what, vendor: b.who, cat: b.cat, branch: b.branch, pay: "bank", amount: b.amount, repeat: true, receipt: true, note: "Bill paid from the Upcoming expenses list" });
    },
    [add],
  );

  const requests = useMemo(() => (now ? seed().requests.filter((r) => !decided.includes(r.id)) : NO_REQUESTS), [now, decided]);

  const approve = useCallback(
    (id: string) => {
      const r = seed().requests.find((x) => x.id === id);
      if (!r) return undefined;
      setDecided((d) => [...d, id]);
      return add({ at: Date.now(), what: r.what, vendor: r.vendor, cat: r.cat, branch: r.branch, pay: r.pay, amount: r.amount, by: r.by, receipt: false, note: `Approved by ${CURRENT_USER}. ${r.note}` });
    },
    [add],
  );
  const reject = useCallback((id: string) => setDecided((d) => (d.includes(id) ? d : [...d, id])), []);
  const restore = useCallback((id: string) => setDecided((d) => d.filter((x) => x !== id)), []);

  const vendors = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of expenses) count.set(e.vendor, (count.get(e.vendor) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  }, [expenses]);

  const value = useMemo(() => ({ expenses, bills, add, attachReceipt, settle, settleMany, remove, update, payBill, requests, approve, reject, restore, vendors }), [expenses, bills, add, attachReceipt, settle, settleMany, remove, update, payBill, requests, approve, reject, restore, vendors]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useExpenses() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useExpenses must be used inside <ExpensesProvider>");
  return ctx;
}
