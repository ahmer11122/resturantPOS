"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import {
  CURRENT_USER,
  owedOf,
  type CatId,
  type Expense,
  type ExpenseBranch,
  type ExpenseRequest,
  type PayId,
  type UpcomingBill,
} from "@/lib/expenses-data";
import { newId } from "@/lib/id";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";

export type NewExpense = Omit<Expense, "id" | "by" | "receipt"> & {
  receiptUrl?: string;
  receipt?: boolean;
  /** defaults to the signed-in manager */
  by?: string;
};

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

interface ServerExpensePaymentDto {
  id: string;
  expenseId: string;
  amount: number;
  payMethod: PayId;
  cashDrawerMoveId: string | null;
  actorId: string;
  note: string;
  createdAt: number;
}

interface ServerExpenseDto {
  id: string;
  branchId: string;
  title: string;
  vendor: string;
  category: CatId;
  payMethod: PayId;
  amount: number;
  paidAmount: number;
  owedAmount: number;
  dueBy: number | null;
  isRecurring: boolean;
  recurringKey: string | null;
  hasReceipt: boolean;
  receiptUrl: string;
  note: string;
  status: "approved" | "pending" | "rejected";
  submittedById: string | null;
  submittedByName: string;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: number | null;
  businessDate: string;
  spentAt: number;
  createdAt: number;
  updatedAt: number;
  payments: ServerExpensePaymentDto[];
}

interface ServerExpensesResponse {
  expenses: ServerExpenseDto[];
  requests: ServerExpenseDto[];
  rejected: ServerExpenseDto[];
}

const Ctx = createContext<ExpensesState | null>(null);
const NONE: Expense[] = [];
const NO_BILLS: UpcomingBill[] = [];
const NO_REQUESTS: ExpenseRequest[] = [];

function toUiExpense(dto: ServerExpenseDto): Expense {
  const showLedger = dto.paidAmount < dto.amount || dto.payments.length > 1;
  return {
    id: dto.id,
    at: dto.spentAt,
    what: dto.title,
    vendor: dto.vendor,
    cat: dto.category,
    branch: (dto.branchId === "gulberg" || dto.branchId === "dha" || dto.branchId === "johar" || dto.branchId === "all"
      ? dto.branchId
      : "gulberg") as ExpenseBranch,
    pay: dto.payMethod,
    by: dto.submittedByName || CURRENT_USER,
    amount: dto.amount,
    receipt: dto.hasReceipt,
    receiptUrl: dto.receiptUrl || undefined,
    note: dto.note || undefined,
    repeat: dto.isRecurring || undefined,
    ...(showLedger
      ? {
          paid: dto.paidAmount,
          dueBy: dto.dueBy ?? undefined,
          payments: dto.payments.map((p) => ({
            at: p.createdAt,
            amount: p.amount,
            pay: p.payMethod,
          })),
        }
      : {}),
  };
}

function toUiRequest(dto: ServerExpenseDto): ExpenseRequest {
  return {
    id: dto.id,
    at: dto.spentAt,
    what: dto.title,
    vendor: dto.vendor,
    cat: dto.category,
    branch: (dto.branchId === "gulberg" || dto.branchId === "dha" || dto.branchId === "johar" || dto.branchId === "all"
      ? dto.branchId
      : "gulberg") as ExpenseBranch,
    pay: dto.payMethod,
    amount: dto.amount,
    by: dto.submittedByName || CURRENT_USER,
    note: dto.note,
  };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiClientError ? err.message : fallback;
}

export function ExpensesProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const branchKey = session?.branchId ?? "default";
  const canReadExpenses = Boolean(
    session &&
      !session.locked &&
      (session.member?.role === "manager" ||
        session.perms?.includes("reports") ||
        session.perms?.includes("drawer") ||
        session.perms?.includes("staff")),
  );

  const [optimisticExpenses, setOptimisticExpenses] = useState<Expense[]>([]);

  const expensesQuery = useQuery({
    queryKey: ["expenses", branchKey],
    queryFn: () => apiGet<ServerExpensesResponse>("/api/expenses"),
    enabled: canReadExpenses,
    staleTime: 15_000,
  });

  const upcomingQuery = useQuery({
    queryKey: ["expenses", "upcoming", branchKey],
    queryFn: () => apiGet<{ bills: UpcomingBill[] }>("/api/expenses/upcoming"),
    enabled: canReadExpenses,
    staleTime: 60_000,
  });

  const serverExpenses = useMemo(
    () => (expensesQuery.data ? expensesQuery.data.expenses.map(toUiExpense) : NONE),
    [expensesQuery.data],
  );
  const expenses = useMemo(() => {
    if (optimisticExpenses.length === 0) return serverExpenses;
    const serverIds = new Set(serverExpenses.map((e) => e.id));
    const pending = optimisticExpenses.filter((e) => !serverIds.has(e.id));
    return pending.length ? [...pending, ...serverExpenses].sort((a, b) => b.at - a.at) : serverExpenses;
  }, [serverExpenses, optimisticExpenses]);

  const bills = useMemo(
    () => upcomingQuery.data?.bills ?? NO_BILLS,
    [upcomingQuery.data],
  );

  const requests = useMemo(
    () => (expensesQuery.data ? expensesQuery.data.requests.map(toUiRequest) : NO_REQUESTS),
    [expensesQuery.data],
  );

  const expensesRef = useRef(expenses);
  const billsRef = useRef(bills);
  const requestsRef = useRef(requests);
  useEffect(() => {
    expensesRef.current = expenses;
    billsRef.current = bills;
    requestsRef.current = requests;
  }, [expenses, bills, requests]);

  const invalidateAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["expenses"] });
    void queryClient.invalidateQueries({ queryKey: ["shift", "current"] });
  }, [queryClient]);

  const createExpenseRemote = useCallback(
    (n: NewExpense, recurringKey?: string): Expense => {
      const id = newId();
      const paidAmount = n.paid !== undefined ? n.paid : n.amount;
      const part = paidAmount < n.amount;
      const actorName = n.by ?? session?.member?.name ?? CURRENT_USER;

      const optimistic: Expense = {
        ...n,
        id,
        by: actorName,
        receipt: n.receipt ?? Boolean(n.receiptUrl),
        ...(part
          ? {
              paid: paidAmount,
              payments: paidAmount > 0 ? [{ at: n.at, amount: paidAmount, pay: n.pay }] : [],
            }
          : { paid: undefined, dueBy: undefined }),
      };

      setOptimisticExpenses((prev) => [optimistic, ...prev]);

      void apiPost<{ expense: ServerExpenseDto }>(
        "/api/expenses",
        {
          id,
          title: n.what,
          vendor: n.vendor || "Not given",
          category: n.cat,
          payMethod: n.pay,
          amount: Math.round(n.amount),
          paidAmount: Math.round(paidAmount),
          dueBy: part ? (n.dueBy ?? null) : null,
          isRecurring: Boolean(n.repeat || recurringKey),
          recurringKey: recurringKey ?? null,
          hasReceipt: Boolean(n.receipt ?? n.receiptUrl),
          receiptUrl: n.receiptUrl ?? "",
          note: n.note ?? "",
          spentAt: n.at,
        },
        { idempotencyKey: newId() },
      )
        .then(() => {
          setOptimisticExpenses((prev) => prev.filter((e) => e.id !== id));
          invalidateAll();
        })
        .catch((err) => {
          setOptimisticExpenses((prev) => prev.filter((e) => e.id !== id));
          toast.error("Could not save expense", {
            description: errorMessage(err, "Check your connection and open shift status."),
          });
          invalidateAll();
        });

      return optimistic;
    },
    [invalidateAll, session?.member?.name],
  );

  const add = useCallback((n: NewExpense): Expense => createExpenseRemote(n), [createExpenseRemote]);

  const attachReceipt = useCallback(
    (id: string, url: string) => {
      void apiPatch<{ expense: ServerExpenseDto }>("/api/expenses", {
        id,
        hasReceipt: true,
        receiptUrl: url,
      })
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not attach receipt", {
            description: errorMessage(err, "Please try again."),
          });
        });
    },
    [invalidateAll],
  );

  const settle = useCallback(
    (id: string, amount: number, pay: PayId) => {
      void apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/pay`,
        { amount: Math.round(amount), payMethod: pay },
        { idempotencyKey: newId() },
      )
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not record expense payment", {
            description: errorMessage(err, "Check the remaining balance and shift status."),
          });
          invalidateAll();
        });
    },
    [invalidateAll],
  );

  const settleMany = useCallback(
    (ids: string[], amount: number, pay: PayId) => {
      void (async () => {
        let left = Math.round(amount);
        for (const id of ids) {
          if (left <= 0) break;
          const exp = expensesRef.current.find((x) => x.id === id);
          if (!exp) continue;
          const part = Math.min(left, owedOf(exp));
          if (part <= 0) continue;
          try {
            await apiPost<{ expense: ServerExpenseDto }>(
              `/api/expenses/${encodeURIComponent(id)}/pay`,
              { amount: part, payMethod: pay, note: "Vendor dues settlement" },
              { idempotencyKey: newId() },
            );
            left -= part;
          } catch (err) {
            toast.error("Vendor payment interrupted", {
              description: errorMessage(err, "Could not record remaining vendor dues."),
            });
            break;
          }
        }
        invalidateAll();
      })();
    },
    [invalidateAll],
  );

  const update = useCallback(
    (id: string, n: NewExpense) => {
      void apiPatch<{ expense: ServerExpenseDto }>("/api/expenses", {
        id,
        title: n.what,
        vendor: n.vendor || "Not given",
        category: n.cat,
        payMethod: n.pay,
        dueBy: n.dueBy ?? null,
        hasReceipt: n.receipt ?? Boolean(n.receiptUrl),
        ...(n.receiptUrl !== undefined ? { receiptUrl: n.receiptUrl } : {}),
        note: n.note ?? "",
        spentAt: n.at,
      })
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not update expense", {
            description: errorMessage(err, "Please try again."),
          });
          invalidateAll();
        });
    },
    [invalidateAll],
  );

  const remove = useCallback(
    (id: string) => {
      void apiDelete(`/api/expenses?id=${encodeURIComponent(id)}`)
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not delete expense", {
            description: errorMessage(err, "Expenses paid from the cash drawer cannot be deleted."),
          });
          invalidateAll();
        });
    },
    [invalidateAll],
  );

  const payBill = useCallback(
    (id: string) => {
      const b = billsRef.current.find((x) => x.id === id);
      if (!b) return undefined;
      if (b.id.startsWith("due-")) {
        const expenseId = b.id.slice(4);
        settle(expenseId, b.amount, "bank");
        return expensesRef.current.find((x) => x.id === expenseId);
      }
      return createExpenseRemote(
        {
          at: Date.now(),
          what: b.what,
          vendor: b.who,
          cat: b.cat,
          branch: b.branch,
          pay: "bank",
          amount: b.amount,
          repeat: true,
          receipt: true,
          note: "Bill paid from the Upcoming expenses list",
        },
        b.id,
      );
    },
    [createExpenseRemote, settle],
  );

  const approve = useCallback(
    (id: string) => {
      const r = requestsRef.current.find((x) => x.id === id);
      if (!r) return undefined;
      const preview: Expense = {
        id: r.id,
        at: r.at,
        what: r.what,
        vendor: r.vendor,
        cat: r.cat,
        branch: r.branch,
        pay: r.pay,
        amount: r.amount,
        by: r.by,
        receipt: false,
        note: r.note,
      };
      void apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/decide`,
        { decision: "approved", payNow: r.amount, payMethod: r.pay },
        { idempotencyKey: newId() },
      )
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not approve expense request", {
            description: errorMessage(err, "Check if a shift is open for cash drawer payouts."),
          });
          invalidateAll();
        });
      return preview;
    },
    [invalidateAll],
  );

  const reject = useCallback(
    (id: string) => {
      void apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/decide`,
        { decision: "rejected" },
        { idempotencyKey: newId() },
      )
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not reject expense request", {
            description: errorMessage(err, "Please try again."),
          });
          invalidateAll();
        });
    },
    [invalidateAll],
  );

  const restore = useCallback(
    (id: string) => {
      void apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/decide`,
        { decision: "pending" },
        { idempotencyKey: newId() },
      )
        .then(() => invalidateAll())
        .catch((err) => {
          toast.error("Could not restore expense request", {
            description: errorMessage(err, "Please try again."),
          });
          invalidateAll();
        });
    },
    [invalidateAll],
  );

  const vendors = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of expenses) count.set(e.vendor, (count.get(e.vendor) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  }, [expenses]);

  const value = useMemo(
    () => ({
      expenses,
      bills,
      add,
      attachReceipt,
      settle,
      settleMany,
      remove,
      update,
      payBill,
      requests,
      approve,
      reject,
      restore,
      vendors,
    }),
    [
      expenses,
      bills,
      add,
      attachReceipt,
      settle,
      settleMany,
      remove,
      update,
      payBill,
      requests,
      approve,
      reject,
      restore,
      vendors,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useExpenses() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useExpenses must be used inside <ExpensesProvider>");
  return ctx;
}
