"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { askManagerToken } from "@/components/manager-approval";
import { apiDelete, apiGet, apiPatch, apiPost, ApiClientError } from "@/lib/api-client";
import {
  owedOf,
  type CatId,
  type Expense,
  type ExpenseRequest,
  type PayId,
  type UpcomingBill,
} from "@/lib/expenses-data";
import { newId } from "@/lib/id";
import { rs } from "@/lib/format";
import { useSession } from "@/lib/session";

export type NewExpense = Omit<Expense, "id" | "by" | "receipt"> & {
  receiptUrl?: string;
  receipt?: boolean;
  /** defaults to the signed-in member */
  by?: string;
  /** explicit request for manager approval (non-managers are always pending on server) */
  needsApproval?: boolean;
  /** allow manager to override threshold auto-approval prompt when explicitly false */
  requestApproval?: boolean;
};

export interface SettleManyResult {
  cancelled: boolean;
  paidAmount: number;
  remainingAmount: number;
  error?: string;
}

interface ExpensesState {
  /** approved expenses, newest first */
  expenses: Expense[];
  /** upcoming recurring and unpaid due bills, soonest first */
  bills: UpcomingBill[];
  /** expenses waiting for manager approval, newest first */
  requests: ExpenseRequest[];
  /** rejected expense requests, most recently decided first */
  rejected: ExpenseRequest[];
  pendingCount: number;
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  canRead: boolean;
  canManage: boolean;
  canSubmit: boolean;
  isGeneralUploader: boolean;
  hasDrawerPerm: boolean;
  refetch: () => Promise<void>;
  /** saves to server and resolves with saved expense (or null if manager approval was cancelled) */
  add: (e: NewExpense, recurringKey?: string) => Promise<Expense | null>;
  attachReceipt: (id: string, url: string) => Promise<Expense>;
  /** pays some of what is still owed on an expense bought on credit; returns false if approval cancelled */
  settle: (id: string, amount: number, pay: PayId) => Promise<boolean>;
  /** pays one amount across several expenses of the same vendor, oldest/given order first */
  settleMany: (ids: string[], amount: number, pay: PayId) => Promise<SettleManyResult>;
  remove: (id: string) => Promise<void>;
  /** updates an expense on the server (rejects amount/payMethod change when already paid) */
  update: (id: string, e: NewExpense, opts?: { lockPayment?: boolean }) => Promise<Expense>;
  /** records an upcoming bill as paid (creates recurring entry or settles due credit expense) */
  payBill: (id: string, pay?: PayId) => Promise<Expense | null>;
  /** approves a pending request, paying `payNow` (defaults to full amount; 0 approves unpaid) */
  approve: (id: string, opts?: { payNow?: number; payMethod?: PayId; note?: string }) => Promise<Expense | null>;
  reject: (id: string, rejectionReason: string) => Promise<Expense>;
  /** puts a rejected request back among the pending ones */
  restore: (id: string) => Promise<Expense>;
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
  const showLedger = dto.paidAmount < dto.amount || dto.payments.length > 0;
  return {
    id: dto.id,
    at: dto.spentAt,
    what: dto.title,
    vendor: dto.vendor,
    cat: dto.category,
    branch: dto.branchId,
    pay: dto.payMethod,
    by: dto.submittedByName || "Staff",
    amount: dto.amount,
    receipt: dto.hasReceipt,
    receiptUrl: dto.receiptUrl || undefined,
    note: dto.note || undefined,
    repeat: dto.isRecurring || undefined,
    dueBy: dto.dueBy ?? undefined,
    status: dto.status,
    ...(showLedger
      ? {
          paid: dto.paidAmount,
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
    branch: dto.branchId,
    pay: dto.payMethod,
    amount: dto.amount,
    by: dto.submittedByName || "Staff",
    note: dto.note,
    dueBy: dto.dueBy ?? undefined,
    repeat: dto.isRecurring || undefined,
    receipt: dto.hasReceipt,
    receiptUrl: dto.receiptUrl || undefined,
    decidedAt: dto.decidedAt,
    decidedByName: dto.decidedByName,
  };
}

export function expenseErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) return err.message;
  if (err instanceof Error && err.message.trim()) return err.message;
  return fallback;
}

export function ExpensesProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const branchKey = session?.branchId ?? "default";
  const perms = useMemo(() => new Set(session?.perms ?? []), [session?.perms]);
  const isUnlocked = Boolean(session && !session.locked);

  const canManage = isUnlocked && (session?.member?.role === "manager" || perms.has("reports") || perms.has("staff"));
  const canRead = canManage || (isUnlocked && perms.has("drawer"));
  const canSubmit =
    isUnlocked &&
    (session?.member?.role !== "rider" ||
      perms.has("orders") ||
      perms.has("reports") ||
      perms.has("drawer") ||
      perms.has("menu") ||
      perms.has("staff"));
  const isGeneralUploader =
    isUnlocked && (session?.member?.role === "manager" || perms.has("menu") || perms.has("staff"));
  const hasDrawerPerm = isUnlocked && perms.has("drawer");

  const expensesQuery = useQuery({
    queryKey: ["expenses", branchKey],
    queryFn: () => apiGet<ServerExpensesResponse>("/api/expenses"),
    enabled: canRead,
    staleTime: 15_000,
  });

  const upcomingQuery = useQuery({
    queryKey: ["expenses", "upcoming", branchKey],
    queryFn: () => apiGet<{ bills: UpcomingBill[] }>("/api/expenses/upcoming"),
    enabled: canRead,
    staleTime: 60_000,
  });

  const expenses = useMemo(
    () => (expensesQuery.data ? expensesQuery.data.expenses.map(toUiExpense) : NONE),
    [expensesQuery.data],
  );
  const bills = useMemo(() => upcomingQuery.data?.bills ?? NO_BILLS, [upcomingQuery.data]);
  const requests = useMemo(
    () => (expensesQuery.data ? expensesQuery.data.requests.map(toUiRequest) : NO_REQUESTS),
    [expensesQuery.data],
  );
  const rejected = useMemo(
    () => (expensesQuery.data ? expensesQuery.data.rejected.map(toUiRequest) : NO_REQUESTS),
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

  const invalidateAll = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["expenses"] }),
      queryClient.invalidateQueries({ queryKey: ["shift", "current"] }),
      queryClient.invalidateQueries({ queryKey: ["reports", "overview"] }),
      queryClient.invalidateQueries({ queryKey: ["notifications"] }),
    ]);
  }, [queryClient]);

  const refetch = useCallback(async () => {
    await Promise.all([expensesQuery.refetch(), upcomingQuery.refetch()]);
  }, [expensesQuery, upcomingQuery]);

  const requestDrawerApproval = useCallback(
    async (opts: { title: string; detail: string; entityId: string; amount: number }): Promise<string | null> => {
      if (hasDrawerPerm) return "";
      const approved = await askManagerToken({
        title: opts.title,
        detail: opts.detail,
        action: "drawer",
        entityId: opts.entityId,
        maxAmount: Math.round(opts.amount),
        params: { payMethod: "drawer" },
      });
      return approved ? approved.approvalToken : null;
    },
    [hasDrawerPerm],
  );

  const add = useCallback(
    async (n: NewExpense, recurringKey?: string): Promise<Expense | null> => {
      const id = newId();
      const amount = Math.round(n.amount);
      const paidAmount = Math.round(n.paid !== undefined ? n.paid : amount);
      const willNeedApproval = !canManage || n.needsApproval === true;

      let approvalToken: string | undefined;
      if (!willNeedApproval && n.pay === "drawer" && paidAmount > 0 && !hasDrawerPerm) {
        const token = await requestDrawerApproval({
          title: `Cash drawer payout · ${rs(paidAmount)}`,
          detail: `${n.what} (${n.vendor || "Not given"})`,
          entityId: id,
          amount: paidAmount,
        });
        if (token === null) return null;
        approvalToken = token || undefined;
      }

      const safeReceiptUrl = n.receiptUrl && !n.receiptUrl.startsWith("blob:") ? n.receiptUrl : "";
      const res = await apiPost<{ expense: ServerExpenseDto }>(
        "/api/expenses",
        {
          id,
          title: n.what,
          vendor: n.vendor || "Not given",
          category: n.cat,
          payMethod: n.pay,
          amount,
          paidAmount: willNeedApproval ? 0 : paidAmount,
          dueBy: n.dueBy ?? null,
          isRecurring: Boolean(n.repeat || recurringKey),
          recurringKey: recurringKey ?? null,
          hasReceipt: Boolean(n.receipt ?? safeReceiptUrl),
          receiptUrl: safeReceiptUrl,
          note: n.note ?? "",
          spentAt: n.at,
          ...(n.needsApproval !== undefined ? { needsApproval: n.needsApproval } : {}),
          ...(n.requestApproval !== undefined ? { requestApproval: n.requestApproval } : {}),
        },
        { idempotencyKey: newId(), approvalToken },
      );
      await invalidateAll();
      return toUiExpense(res.expense);
    },
    [canManage, hasDrawerPerm, invalidateAll, requestDrawerApproval],
  );

  const attachReceipt = useCallback(
    async (id: string, url: string): Promise<Expense> => {
      if (url.startsWith("blob:")) {
        throw new Error("Receipt must be uploaded before saving.");
      }
      const res = await apiPatch<{ expense: ServerExpenseDto }>("/api/expenses", {
        id,
        hasReceipt: true,
        receiptUrl: url,
      });
      await invalidateAll();
      return toUiExpense(res.expense);
    },
    [invalidateAll],
  );

  const settle = useCallback(
    async (id: string, amount: number, pay: PayId): Promise<boolean> => {
      const rounded = Math.round(amount);
      let approvalToken: string | undefined;
      if (pay === "drawer" && !hasDrawerPerm) {
        const exp = expensesRef.current.find((x) => x.id === id);
        const token = await requestDrawerApproval({
          title: `Cash drawer payout · ${rs(rounded)}`,
          detail: exp ? `Pay ${exp.what} (${exp.vendor})` : "Settle expense from cash drawer",
          entityId: id,
          amount: rounded,
        });
        if (token === null) return false;
        approvalToken = token || undefined;
      }

      await apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/pay`,
        { amount: rounded, payMethod: pay },
        { idempotencyKey: newId(), approvalToken },
      );
      await invalidateAll();
      return true;
    },
    [hasDrawerPerm, invalidateAll, requestDrawerApproval],
  );

  const settleMany = useCallback(
    async (ids: string[], amount: number, pay: PayId): Promise<SettleManyResult> => {
      let left = Math.round(amount);
      let paidAmount = 0;

      for (const id of ids) {
        if (left <= 0) break;
        const exp = expensesRef.current.find((x) => x.id === id);
        if (!exp) continue;
        const part = Math.min(left, owedOf(exp));
        if (part <= 0) continue;

        let approvalToken: string | undefined;
        if (pay === "drawer" && !hasDrawerPerm) {
          const token = await requestDrawerApproval({
            title: `Cash drawer payout · ${rs(part)}`,
            detail: `Pay ${exp.what} (${exp.vendor})`,
            entityId: exp.id,
            amount: part,
          });
          if (token === null) {
            if (paidAmount > 0) await invalidateAll();
            return { cancelled: paidAmount === 0, paidAmount, remainingAmount: left };
          }
          approvalToken = token || undefined;
        }

        try {
          await apiPost<{ expense: ServerExpenseDto }>(
            `/api/expenses/${encodeURIComponent(exp.id)}/pay`,
            { amount: part, payMethod: pay, note: "Vendor dues settlement" },
            { idempotencyKey: newId(), approvalToken },
          );
          paidAmount += part;
          left -= part;
        } catch (err) {
          if (paidAmount > 0) await invalidateAll();
          return {
            cancelled: false,
            paidAmount,
            remainingAmount: left,
            error: expenseErrorMessage(err, "Could not record vendor payment."),
          };
        }
      }

      if (paidAmount > 0) await invalidateAll();
      return { cancelled: false, paidAmount, remainingAmount: left };
    },
    [hasDrawerPerm, invalidateAll, requestDrawerApproval],
  );

  const update = useCallback(
    async (id: string, n: NewExpense, opts?: { lockPayment?: boolean }): Promise<Expense> => {
      const safeReceiptUrl =
        n.receiptUrl !== undefined && !n.receiptUrl.startsWith("blob:") ? n.receiptUrl : undefined;
      const body: Record<string, unknown> = {
        id,
        title: n.what,
        vendor: n.vendor || "Not given",
        category: n.cat,
        dueBy: n.dueBy ?? null,
        isRecurring: Boolean(n.repeat),
        hasReceipt: n.receipt ?? Boolean(safeReceiptUrl),
        ...(safeReceiptUrl !== undefined ? { receiptUrl: safeReceiptUrl } : {}),
        note: n.note ?? "",
        spentAt: n.at,
      };
      if (!opts?.lockPayment) {
        body.amount = Math.round(n.amount);
        body.payMethod = n.pay;
      }

      const res = await apiPatch<{ expense: ServerExpenseDto }>("/api/expenses", body);
      await invalidateAll();
      return toUiExpense(res.expense);
    },
    [invalidateAll],
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      await apiDelete(`/api/expenses?id=${encodeURIComponent(id)}`);
      await invalidateAll();
    },
    [invalidateAll],
  );

  const payBill = useCallback(
    async (id: string, pay: PayId = "bank"): Promise<Expense | null> => {
      const b = billsRef.current.find((x) => x.id === id);
      if (!b) throw new Error("This bill is no longer pending.");
      if (b.id.startsWith("due-")) {
        const expenseId = b.id.slice(4);
        const settled = await settle(expenseId, b.amount, pay);
        if (!settled) return null;
        return expensesRef.current.find((x) => x.id === expenseId) ?? null;
      }
      return add(
        {
          at: Date.now(),
          what: b.what,
          vendor: b.who,
          cat: b.cat,
          branch: b.branch,
          pay,
          amount: b.amount,
          repeat: true,
          receipt: false,
          note: "Bill paid from Upcoming expenses",
        },
        b.id,
      );
    },
    [add, settle],
  );

  const approve = useCallback(
    async (
      id: string,
      opts: { payNow?: number; payMethod?: PayId; note?: string } = {},
    ): Promise<Expense | null> => {
      const r = requestsRef.current.find((x) => x.id === id);
      const payMethod = opts.payMethod ?? r?.pay ?? "bank";
      const payNow = opts.payNow ?? r?.amount ?? 0;

      let approvalToken: string | undefined;
      if (payNow > 0 && payMethod === "drawer" && !hasDrawerPerm) {
        const token = await requestDrawerApproval({
          title: `Cash drawer payout · ${rs(payNow)}`,
          detail: r ? `Approve ${r.what} (${r.vendor})` : "Approve drawer payout",
          entityId: id,
          amount: payNow,
        });
        if (token === null) return null;
        approvalToken = token || undefined;
      }

      const res = await apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/decide`,
        {
          decision: "approved",
          payNow: Math.round(payNow),
          payMethod,
          ...(opts.note ? { note: opts.note } : {}),
        },
        { idempotencyKey: newId(), approvalToken },
      );
      await invalidateAll();
      return toUiExpense(res.expense);
    },
    [hasDrawerPerm, invalidateAll, requestDrawerApproval],
  );

  const reject = useCallback(
    async (id: string, rejectionReason: string): Promise<Expense> => {
      const reason = rejectionReason.trim();
      const res = await apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/decide`,
        {
          decision: "rejected",
          rejectionReason: reason,
          note: reason,
        },
        { idempotencyKey: newId() },
      );
      await invalidateAll();
      return toUiExpense(res.expense);
    },
    [invalidateAll],
  );

  const restore = useCallback(
    async (id: string): Promise<Expense> => {
      const res = await apiPost<{ expense: ServerExpenseDto }>(
        `/api/expenses/${encodeURIComponent(id)}/decide`,
        { decision: "pending" },
        { idempotencyKey: newId() },
      );
      await invalidateAll();
      return toUiExpense(res.expense);
    },
    [invalidateAll],
  );

  const vendors = useMemo(() => {
    const count = new Map<string, number>();
    for (const e of expenses) count.set(e.vendor, (count.get(e.vendor) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  }, [expenses]);

  const isLoading = canRead && (expensesQuery.isLoading || upcomingQuery.isLoading);
  const isError = canRead && (expensesQuery.isError || upcomingQuery.isError);
  const error = useMemo<Error | null>(() => {
    const raw = expensesQuery.error ?? upcomingQuery.error ?? null;
    if (!raw) return null;
    return raw instanceof Error ? raw : new Error("Could not load expenses.");
  }, [expensesQuery.error, upcomingQuery.error]);

  const value = useMemo<ExpensesState>(
    () => ({
      expenses,
      bills,
      requests,
      rejected,
      pendingCount: requests.length,
      isLoading,
      isError,
      error,
      canRead,
      canManage,
      canSubmit,
      isGeneralUploader,
      hasDrawerPerm,
      refetch,
      add,
      attachReceipt,
      settle,
      settleMany,
      remove,
      update,
      payBill,
      approve,
      reject,
      restore,
      vendors,
    }),
    [
      expenses,
      bills,
      requests,
      rejected,
      isLoading,
      isError,
      error,
      canRead,
      canManage,
      canSubmit,
      isGeneralUploader,
      hasDrawerPerm,
      refetch,
      add,
      attachReceipt,
      settle,
      settleMany,
      remove,
      update,
      payBill,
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
