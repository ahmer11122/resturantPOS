"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Search, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { rs } from "@/lib/format";
import {
  BRANCH_NAME,
  CATEGORIES,
  catOf,
  clock,
  dayKey,
  daysUntil,
  isCash,
  MONTHLY_PAYROLL,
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
import { useExpenses } from "./expenses-store";
import { PRIMARY } from "./expense-bits";
import { ExpenseStrip, type StripData } from "./expense-strip";
import { ExpenseFilters, ExpenseTable, ExportButton, type DayGroup, type TabId } from "./expense-table";
import { PeriodMenu } from "./period-menu";
import { AddExpenseSheet } from "./add-expense-sheet";
import { ExpenseDetailSheet } from "./expense-detail-sheet";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

/** The short list on the Expenses page; the rest is behind "View all". */
/** Rows drawn first on the full list, and each batch after as the end comes near. */
const DAY = 86_400_000;
const sum = (l: Expense[]) => l.reduce((a, e) => a + e.amount, 0);


/**
 * Expenses: what the restaurant spent in the period (food cost and prime cost against sales, cash
 * paid out of the drawer, bills about to fall due), every expense by day, where the money went and
 * the bills coming up.
 */
export function ExpensesScreen({ mode = "overview" }: { mode?: "overview" | "all" }) {
  const all = mode === "all";
  const router = useRouter();
  const sp = useSearchParams();
  const { now: clockNow, branch, history, money } = useDashboard();
  const { expenses, bills, attachReceipt, settle, remove } = useExpenses();
  const now = clockNow?.getTime() ?? null;

  // the period: a ready pick, or a range of dates; the full list takes it from the link that opened it
  const [picked] = useState(() => (all ? readPeriod((k) => sp.get(k)) : { id: "month" as PeriodId, range: null as DayRange | null }));
  const [periodId, setPeriodId] = useState<PeriodId>(picked.id);
  const [range, setRange] = useState<DayRange | null>(picked.range);
  const choosePeriod = (id: PeriodId, r?: DayRange) => (setPeriodId(id), setRange(r ?? null), setPage(0));
  const pq = periodQuery(periodId, range);
  // pages of the table: which one, and how many rows on each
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

  // "/" jumps to search, like the other back-office screens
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

  // (kept as a wrapper so every list change goes through one place)
  const reset = <T,>(set: (v: T) => void) => (v: T) => (set(v), setPage(0));

  const period = useMemo(() => (now === null ? null : periodOf(periodId, now, range)), [periodId, range, now]);
  const inBranch = (e: { branch: string }) => branch.id === "all" || e.branch === branch.id;

  const data = useMemo(() => {
    if (!period || now === null) return null;
    const mine = expenses.filter(inBranch);
    const within = (from: number, to: number) => mine.filter((e) => e.at >= from && e.at < to);
    const list = within(period.from, period.to);
    const prev = within(period.prevFrom, period.prevTo);
    const todayStart = new Date(now).setHours(0, 0, 0, 0);
    const today = within(todayStart, todayStart + DAY);

    // sales for the same days, from the dashboard's 30-day history; older days use its daily average
    const days = history.filter((h) => h.date.getTime() >= period.from && h.date.getTime() < period.to);
    const avg = history.length ? history.reduce((a, h) => a + h.sales, 0) / history.length : 0;
    const sales = money(days.reduce((a, h) => a + h.sales, 0) + Math.max(0, period.days - days.length) * avg);
    const food = sum(list.filter((e) => e.cat === "ing" || e.cat === "bev"));
    const labour = (MONTHLY_PAYROLL / 30) * period.days * branch.share;

    const byCat = new Map<CatId, number>();
    for (const e of list) byCat.set(e.cat, (byCat.get(e.cat) ?? 0) + e.amount);
    const cats = [...byCat.entries()].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
    const prevCats = new Map<CatId, number>();
    for (const e of prev) prevCats.set(e.cat, (prevCats.get(e.cat) ?? 0) + e.amount);

    const drawer = today.filter((e) => e.pay === "drawer");
    // the earliest day with records: a comparison with days before it would be against nothing
    const firstAt = mine.reduce((a, e) => Math.min(a, e.at), Infinity);
    return { list, prev, firstAt, prevTotal: sum(prev), todayTotal: sum(today), sales, food, labour, cats, prevCats, drawer };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inBranch only reads branch.id
  }, [period, now, expenses, history, money, branch.id, branch.share]);




  const soon: UpcomingBill[] = useMemo(() => (now === null ? [] : bills.filter((b) => inBranch(b) && daysUntil(b.due, now) <= 7)), [bills, now, branch.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!period || !data || now === null) {
    return (
      <div className="h-[calc(100svh-4rem)] overflow-y-auto p-4 sm:p-6 md:h-[calc(100svh-1.25rem)] md:scroll-pt-[5.5rem] md:px-px md:pt-[calc(5.5rem+1px)]">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="mt-4 h-[140px] w-full rounded-[23px]" />
        <Skeleton className="mt-5 h-[560px] w-full rounded-[22px]" />
      </div>
    );
  }

  // the tabs, then category / payment filters, then search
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

  // this page's rows, grouped by day, newest first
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
  // the period before only counts if records go back that far; otherwise it is compared against nothing
  const comparable = period.prevFrom >= data.firstAt - DAY;
  // what was bought on credit is spent already, but not paid for: it waits with the bills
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
    periodLabel: (() => { const w = periodWords(period); return w.charAt(0).toUpperCase() + w.slice(1); })(),
  };

  const anyFilter = !!(q || cats.length || pays.length);
  const clearAll = () => (setQuery(""), setCats([]), setPays([]));
  const opened = openId ? expenses.find((e) => e.id === openId) : undefined;

  const attach = (e: Expense, f: File) => {
    attachReceipt(e.id, URL.createObjectURL(f));
    toast.success("Receipt attached", { description: `${e.what} · ${rs(e.amount)}` });
  };
  const del = (e: Expense) => {
    remove(e.id);
    setOpenId(null);
    toast.success("Expense deleted", { description: `${e.what} · ${rs(e.amount)}` });
  };
  const settleExpense = (e: Expense, amount: number, from: PayId) => {
    const left = owedOf(e) - amount;
    settle(e.id, amount, from);
    toast.success(left > 0 ? `${rs(amount)} paid to ${e.vendor}` : `${e.vendor} paid in full`, {
      description: left > 0 ? `${rs(left)} is still owed on ${e.what}.` : `${e.what} · ${rs(e.amount)} is settled.`,
    });
  };

  const exportCsv = () => {
    const head = ["Date", "Time", "Expense", "Vendor", "Category", "Branch", "Paid from", "Added by", "Receipt", "Amount (Rs)", "Paid (Rs)", "Still owed (Rs)", "Pay by", "Note"];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = filtered.map((e) =>
      [new Date(e.at).toLocaleDateString("en-GB"), clock(e.at), e.what, e.vendor, catOf(e.cat).name, BRANCH_NAME[e.branch], payLabel(e), e.by, e.receipt ? "yes" : "no", String(e.amount), String(paidOf(e)), String(owedOf(e)), e.dueBy ? new Date(e.dueBy).toLocaleDateString("en-GB") : "", e.note ?? ""].map(esc).join(","),
    );
    const url = URL.createObjectURL(new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `expenses-${period.span.replace(/\s/g, "")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Expenses downloaded", { description: `${filtered.length} expenses, ${rs(sum(filtered))} in all.` });
  };

  // the period, branch and search pills with "Add expense": in the header on the overview, under the cards on the full list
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
                }
                // the short list does not search: Enter carries the search to the full page
                else if (e.key === "Enter" && !all && query.trim()) router.push(`/expenses/all?${pq}&q=${encodeURIComponent(query.trim())}`);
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
        {/* the full list links back to the overview */}
        {/* page header: title and tagline on the left, the two actions on the right; the stat cards 16px under it */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <ScreenHeading
            trail={all ? [{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "All expenses" }] : [{ label: "Finance" }, { label: "Expenses" }]}
            title={all ? "All expenses" : "Expenses"}
            description={`${all ? "Search, filter and review every expense" : "What the restaurant spends, who was paid and what is still owed"} · ${branch.name}`}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <ExportButton onExport={exportCsv} />
            <button type="button" onClick={() => setAdding(true)} className={PRIMARY}>
              <Plus className="size-4" strokeWidth={2.4} /> Add expense
            </button>
          </div>
        </div>

        <div>
          <ExpenseStrip
            d={strip}
            onPending={() => {
              // unpaid expenses are listed under "Unpaid" in the table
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
            onOpen={(e) => setOpenId(e.id)}
            onAttach={attach}
            onEdit={(e) => setEditing(e)}
            onDelete={del}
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

      {editing && <AddExpenseSheet key={editing.id} editing={editing} defaultBranch={editing.branch} onClose={() => setEditing(null)} onSaved={() => {}} />}
      {adding && <AddExpenseSheet defaultBranch={branch.id === "all" ? "gulberg" : branch.id} onClose={() => setAdding(false)} onSaved={() => (period.to <= Date.now() && choosePeriod("month"), setTab("all"), setCats([]), setPays([]), setQuery(""))} />}
      {opened && <ExpenseDetailSheet key={opened.id} expense={opened} now={now} onClose={() => setOpenId(null)} onAttach={attach} onDelete={del} onSettle={settleExpense} />}
    </div>
  );
}
