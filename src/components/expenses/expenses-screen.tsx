"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ClipboardCheck, Lock, Plus, RefreshCw, Search, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { rs } from "@/lib/format";
import {
  CATEGORIES,
  catOf,
  clock,
  dayKey,
  daysUntil,
  isCash,
  owedOf,
  paidOf,
  PAY,
  payLabel,
  periodQuery,
  periodOf,
  periodWords,
  readPeriod,
  type CatId,
  type Expense,
  type PayId,
  type DayRange,
  type PeriodId,
  type UpcomingBill,
} from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { expenseErrorMessage, useExpenses } from "./expenses-store";
import { CARD, OUTLINE, PRIMARY } from "./expense-bits";
import { ExpenseStrip, type StripData } from "./expense-strip";
import { ExpenseFilters, ExpenseTable, ExportButton, type DayGroup, type TabId } from "./expense-table";
import { PeriodMenu } from "./period-menu";
import { AddExpenseSheet } from "./add-expense-sheet";
import { ExpenseDetailSheet } from "./expense-detail-sheet";
import { uploadReceiptPhoto } from "./upload-receipt";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

const DAY = 86_400_000;
const sum = (l: Expense[]) => l.reduce((a, e) => a + e.amount, 0);

/**
 * Expenses: what the restaurant spent in the period, bills due, pending approvals link,
 * and every expense by day.
 */
export function ExpensesScreen({ mode = "overview" }: { mode?: "overview" | "all" }) {
  const all = mode === "all";
  const router = useRouter();
  const sp = useSearchParams();
  const { now: clockNow, branch } = useDashboard();
  const {
    expenses,
    bills,
    pendingCount,
    isLoading,
    isError,
    error,
    canRead,
    canManage,
    canSubmit,
    isGeneralUploader,
    refetch,
    attachReceipt,
    settle,
    remove,
  } = useExpenses();
  const now = clockNow?.getTime() ?? null;

  const [picked] = useState(() => (all ? readPeriod((k) => sp.get(k)) : { id: "month" as PeriodId, range: null as DayRange | null }));
  const [periodId, setPeriodId] = useState<PeriodId>(picked.id);
  const [range, setRange] = useState<DayRange | null>(picked.range);
  const choosePeriod = (id: PeriodId, r?: DayRange) => (setPeriodId(id), setRange(r ?? null), setPage(0));
  const pq = periodQuery(periodId, range);

  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(10);
  const [query, setQuery] = useState(() => (all ? (sp.get("q") ?? "") : ""));
  const [tab, setTab] = useState<TabId>(() => {
    const t = sp.get("tab");
    return all && (t === "unpaid" || t === "receipt") ? t : "all";
  });
  const [cats, setCats] = useState<CatId[]>(() => {
    const c = all ? sp.get("cat") : null;
    return c && CATEGORIES.some((x) => x.id === c) ? [c as CatId] : [];
  });
  const [pays, setPays] = useState<PayId[]>(() => {
    const raw = all ? (sp.get("pay")?.split(",") ?? []) : [];
    return raw.filter((p): p is PayId => p in PAY);
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el?.closest("[role=dialog]")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const reset = <T,>(set: (v: T) => void) => (v: T) => (set(v), setPage(0));
  const period = useMemo(() => (now === null ? null : periodOf(periodId, now, range)), [periodId, range, now]);

  const data = useMemo(() => {
    if (!period || now === null) return null;
    // Server /api/expenses already scopes strictly to the authenticated branch.
    const within = (from: number, to: number) => expenses.filter((e) => e.at >= from && e.at < to);
    const list = within(period.from, period.to);
    const prev = within(period.prevFrom, period.prevTo);
    const todayStart = new Date(now).setHours(0, 0, 0, 0);
    const today = within(todayStart, todayStart + DAY);

    const byCat = new Map<CatId, number>();
    for (const e of list) byCat.set(e.cat, (byCat.get(e.cat) ?? 0) + e.amount);
    const catTotals = [...byCat.entries()].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
    const prevCats = new Map<CatId, number>();
    for (const e of prev) prevCats.set(e.cat, (prevCats.get(e.cat) ?? 0) + e.amount);

    const drawer = today.filter((e) => e.pay === "drawer");
    const firstAt = expenses.reduce((a, e) => Math.min(a, e.at), Infinity);
    return { list, prev, firstAt, prevTotal: sum(prev), todayTotal: sum(today), cats: catTotals, prevCats, drawer };
  }, [period, now, expenses]);

  const soon: UpcomingBill[] = useMemo(() => (now === null ? [] : bills.filter((b) => daysUntil(b.due, now) <= 7)), [bills, now]);

  if (!canRead) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
            <ScreenHeading
              trail={all ? [{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "All expenses" }] : [{ label: "Finance" }, { label: "Expenses" }]}
              title={all ? "All expenses" : "Expenses"}
              description={branch.name}
            />
            {canSubmit && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className={cn(PRIMARY, "transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
              >
                <Plus className="size-4" strokeWidth={2.4} /> Submit request
              </button>
            )}
          </div>
          <section className={cn(CARD, "flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06]">
              <Lock className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">You do not have permission to view all expenses</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
              {canSubmit
                ? "You can still submit an expense request for a manager to approve."
                : "Ask a manager if you need access to expenses."}
            </p>
          </section>
        </div>
        {adding && <AddExpenseSheet onClose={() => setAdding(false)} onSaved={() => {}} />}
      </div>
    );
  }

  if (!period || !data || now === null || isLoading) {
    return (
      <div className="h-[calc(100svh-4rem)] overflow-y-auto p-4 sm:p-6 md:h-[calc(100svh-1.25rem)] md:scroll-pt-[5.5rem] md:px-px md:pt-[calc(5.5rem+1px)]">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="mt-4 h-[140px] w-full rounded-[23px]" />
        <Skeleton className="mt-5 h-[560px] w-full rounded-[22px]" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading
            trail={all ? [{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "All expenses" }] : [{ label: "Finance" }, { label: "Expenses" }]}
            title={all ? "All expenses" : "Expenses"}
            description={branch.name}
          />
          <section className={cn(CARD, "mt-5 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">
              <AlertCircle className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Could not load expenses</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
              {expenseErrorMessage(error, "Check your connection to the POS server and try again.")}
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className={cn(OUTLINE, "mt-5 transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
            >
              <RefreshCw className="size-4" /> Retry
            </button>
          </section>
        </div>
      </div>
    );
  }

  const byTab: Record<TabId, Expense[]> = {
    all: data.list,
    unpaid: data.list.filter((e) => owedOf(e) > 0),
    receipt: data.list.filter((e) => !e.receipt),
    cash: data.list.filter((e) => isCash(e.pay)),
    repeat: data.list.filter((e) => e.repeat),
  };
  const counts = { all: byTab.all.length, unpaid: byTab.unpaid.length, receipt: byTab.receipt.length, cash: byTab.cash.length, repeat: byTab.repeat.length };
  const tabbed = byTab[tab];
  const catCounts = new Map<CatId, number>();
  const payCounts = new Map<PayId, number>();
  for (const e of tabbed) {
    catCounts.set(e.cat, (catCounts.get(e.cat) ?? 0) + 1);
    payCounts.set(e.pay, (payCounts.get(e.pay) ?? 0) + 1);
  }
  const q = all ? query.trim().toLowerCase() : "";
  const digits = q.replace(/[^\d]/g, "");
  const filtered = tabbed.filter(
    (e) =>
      (!cats.length || cats.includes(e.cat)) &&
      (!pays.length || pays.includes(e.pay)) &&
      (!q ||
        e.what.toLowerCase().includes(q) ||
        e.vendor.toLowerCase().includes(q) ||
        catOf(e.cat).name.toLowerCase().includes(q) ||
        e.by.toLowerCase().includes(q) ||
        (digits.length >= 2 && String(e.amount).includes(digits))),
  );

  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const at = Math.min(page, pages - 1);
  const pageRows = filtered.slice(at * perPage, at * perPage + perPage);
  const visible: DayGroup[] = [];
  for (const e of pageRows) {
    const key = dayKey(e.at);
    const g = visible[visible.length - 1];
    if (g?.key === key) g.items.push(e);
    else visible.push({ key, items: [e] });
  }

  const spent = sum(data.list);
  const pending = soon.reduce((a, b) => a + b.amount, 0);
  const prevTotal = data.prevTotal;
  const comparable = period.prevFrom >= data.firstAt - DAY;
  const owed = data.list.reduce((a, e) => a + owedOf(e), 0);
  const strip: StripData = {
    paid: data.list.reduce((a, e) => a + paidOf(e), 0),
    pending: pending + owed,
    pendingCount: soon.length,
    owed,
    owedCount: byTab.unpaid.length,
    change: prevTotal && comparable ? ((spent - prevTotal) / prevTotal) * 100 : null,
    prevLabel: period.prevLabel,
    entries: data.list.length,
    periodLabel: (() => {
      const w = periodWords(period);
      return w.charAt(0).toUpperCase() + w.slice(1);
    })(),
  };

  const anyFilter = Boolean(q || cats.length || pays.length);
  const clearAll = () => (setQuery(""), setCats([]), setPays([]));
  const opened = openId ? expenses.find((e) => e.id === openId) : undefined;

  const attach = async (e: Expense, f: File) => {
    try {
      const url = await uploadReceiptPhoto(f, { isGeneralUploader });
      await attachReceipt(e.id, url);
      toast.success("Receipt attached", { description: `${e.what} · ${rs(e.amount)}` });
    } catch (err) {
      toast.error("Could not attach receipt", {
        description: expenseErrorMessage(err, "Upload failed. Please pick an image up to 5 MB."),
      });
    }
  };

  const del = async (e: Expense) => {
    try {
      await remove(e.id);
      setOpenId(null);
      toast.success("Expense deleted", { description: `${e.what} · ${rs(e.amount)}` });
    } catch (err) {
      toast.error("Could not delete expense", {
        description: expenseErrorMessage(err, "Expenses paid from the cash drawer cannot be deleted."),
      });
    }
  };

  const settleExpense = async (e: Expense, amount: number, from: PayId): Promise<boolean> => {
    try {
      const left = owedOf(e) - amount;
      const done = await settle(e.id, amount, from);
      if (!done) return false; // approval cancelled
      toast.success(left > 0 ? `${rs(amount)} paid to ${e.vendor}` : `${e.vendor} paid in full`, {
        description: left > 0 ? `${rs(left)} is still owed on ${e.what}.` : `${e.what} · ${rs(e.amount)} is settled.`,
      });
      return true;
    } catch (err) {
      toast.error("Could not record expense payment", {
        description: expenseErrorMessage(err, "Check the remaining balance and shift status."),
      });
      return false;
    }
  };

  const exportCsv = () => {
    const head = ["Date", "Time", "Expense", "Vendor", "Category", "Branch", "Paid from", "Added by", "Receipt", "Amount (Rs)", "Paid (Rs)", "Still owed (Rs)", "Pay by", "Note"];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = filtered.map((e) =>
      [new Date(e.at).toLocaleDateString("en-GB"), clock(e.at), e.what, e.vendor, catOf(e.cat).name, branch.name, payLabel(e), e.by, e.receipt ? "yes" : "no", String(e.amount), String(paidOf(e)), String(owedOf(e)), e.dueBy ? new Date(e.dueBy).toLocaleDateString("en-GB") : "", e.note ?? ""].map(esc).join(","),
    );
    const url = URL.createObjectURL(new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `expenses-${period.span.replace(/\s/g, "")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Expenses downloaded", { description: `${filtered.length} expenses, ${rs(sum(filtered))} in all.` });
  };

  const controls = (
    <div className="flex w-full flex-wrap items-center gap-2.5">
      <label className="relative block w-full min-w-[240px] flex-1 sm:w-auto">
        <Search className={`${SEARCH_FIELD_ICON}`} />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => reset(setQuery)(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
              e.currentTarget.blur();
            } else if (e.key === "Enter" && !all && query.trim()) {
              router.push(`/expenses/all?${pq}&q=${encodeURIComponent(query.trim())}`);
            }
          }}
          placeholder={all ? "Search vendor, item or amount" : "Search all expenses"}
          aria-label="Search expenses"
          className={`${SEARCH_FIELD} h-11 pr-11`}
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-4" />
          </button>
        )}
      </label>
      <ExpenseFilters cats={cats} onCats={reset(setCats)} pays={pays} onPays={reset(setPays)} catCounts={catCounts} payCounts={payCounts} />
      <PeriodMenu period={period} now={now} onSelect={choosePeriod} />
    </div>
  );

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={all ? [{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "All expenses" }] : [{ label: "Finance" }, { label: "Expenses" }]}
            title={all ? "All expenses" : "Expenses"}
            description={`${all ? "Search, filter and review every expense" : "What the restaurant spends, who was paid and what is still owed"} · ${branch.name}`}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            {canManage && (
              <Link
                href="/expenses/approvals"
                className={cn(
                  OUTLINE,
                  "transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                )}
              >
                <ClipboardCheck className="size-4 text-[#78716c] dark:text-white/60" />
                Approvals
                {pendingCount > 0 && (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#ea580c] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                    {pendingCount}
                  </span>
                )}
              </Link>
            )}
            <ExportButton onExport={exportCsv} />
            <button
              type="button"
              onClick={() => setAdding(true)}
              className={cn(PRIMARY, "transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}
            >
              <Plus className="size-4" strokeWidth={2.4} /> Add expense
            </button>
          </div>
        </div>

        <div>
          <ExpenseStrip
            d={strip}
            onPending={() => {
              if (all) reset(setTab)("unpaid");
              else router.push(`/expenses/all?${pq}&tab=unpaid`);
            }}
          />
        </div>

        <div className="mt-5">{controls}</div>

        <div className="mt-4">
          <ExpenseTable
            groups={visible}
            tab={tab}
            onTab={reset(setTab)}
            counts={counts}
            selected={openId}
            now={now}
            branchName={branch.name}
            onOpen={(e) => setOpenId(e.id)}
            onAttach={(e, f) => void attach(e, f)}
            onEdit={(e) => setEditing(e)}
            onDelete={(e) => void del(e)}
            total={filtered.length}
            page={at}
            pages={pages}
            perPage={perPage}
            onPage={setPage}
            onPerPage={(n) => (setPerPage(n), setPage(0))}
            periodLabel={periodWords(period)}
            onClear={clearAll}
            filtered={anyFilter}
          />
        </div>
      </div>

      {editing && (
        <AddExpenseSheet
          key={editing.id}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {}}
        />
      )}
      {adding && (
        <AddExpenseSheet
          onClose={() => setAdding(false)}
          onSaved={() => (period.to <= Date.now() && choosePeriod("month"), setTab("all"), setCats([]), setPays([]), setQuery(""))}
        />
      )}
      {opened && (
        <ExpenseDetailSheet
          key={opened.id}
          expense={opened}
          branchName={branch.name}
          now={now}
          onClose={() => setOpenId(null)}
          onAttach={attach}
          onDelete={del}
          onSettle={settleExpense}
        />
      )}
    </div>
  );
}
