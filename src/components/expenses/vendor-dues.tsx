"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, Check, ChevronDown, ChevronRight, HandCoins, Loader2, Lock, RefreshCw } from "lucide-react";
import { toast } from "@/lib/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { dateLabel, daysUntil, dueWords, owedOf, paidOf, PAY, type Expense, type PayId, type UpcomingBill } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { expenseErrorMessage, useExpenses } from "./expenses-store";
import { CARD, CatIcon, DueChip, OUTLINE, PRIMARY, ViewAll } from "./expense-bits";
import { ComingUp } from "./expense-side";
import { ScreenHeading } from "@/components/screen-heading";

const MUTED = "text-muted-foreground";
const PAY_CHOICES: PayId[] = ["drawer", "petty", "bank", "jazz", "card"];

/** Everything still owed to one vendor, oldest bill first. */
export interface VendorDue {
  vendor: string;
  /** the bills with a balance, the one due soonest first (those without a date last) */
  bills: Expense[];
  owed: number;
  /** what was bought on these bills in all, paid or not */
  bought: number;
  /** owed on bills past their date, and how many */
  late: number;
  lateCount: number;
  /** the soonest date the rest is due by */
  next: number | null;
}

/** The vendors that are owed money, those with overdue bills first, then the biggest balance. */
export function dueGroups(expenses: Expense[], now: number): VendorDue[] {
  const by = new Map<string, Expense[]>();
  for (const e of expenses) if (owedOf(e) > 0) by.set(e.vendor, [...(by.get(e.vendor) ?? []), e]);
  const today = new Date(now).setHours(0, 0, 0, 0);
  return [...by.entries()]
    .map(([vendor, list]) => {
      const bills = [...list].sort((a, b) => (a.dueBy ?? Infinity) - (b.dueBy ?? Infinity) || a.at - b.at);
      const overdue = bills.filter((b) => b.dueBy !== undefined && b.dueBy < today);
      const dates = bills.flatMap((b) => (b.dueBy === undefined ? [] : [b.dueBy]));
      return {
        vendor,
        bills,
        owed: bills.reduce((a, b) => a + owedOf(b), 0),
        bought: bills.reduce((a, b) => a + b.amount, 0),
        late: overdue.reduce((a, b) => a + owedOf(b), 0),
        lateCount: overdue.length,
        next: dates.length ? Math.min(...dates) : null,
      };
    })
    .sort((a, b) => Number(b.lateCount > 0) - Number(a.lateCount > 0) || b.owed - a.owed);
}

/** One line under a vendor's name: how many bills and when the first is due. */
function dueLine(g: VendorDue, now: number) {
  const bills = `${g.bills.length} ${g.bills.length === 1 ? "bill" : "bills"}`;
  if (g.lateCount) return `${bills} · ${g.lateCount} overdue`;
  if (g.next !== null) return `${bills} · ${dueWords(g.next, now).text.toLowerCase()}`;
  return `${bills} · no due date`;
}

/** The card on the Expenses page: who is owed the most, with a link to the full list. */
export function VendorDuesCard({ groups, now, viewAllHref }: { groups: VendorDue[]; now: number; viewAllHref: string }) {
  const total = groups.reduce((a, g) => a + g.owed, 0);
  const late = groups.reduce((a, g) => a + g.late, 0);
  const shown = groups.slice(0, 4);
  return (
    <section id="vendor-dues" className={cn(CARD, "scroll-mt-6 px-[22px] py-5")} aria-label="Vendor dues">
      <div className="flex items-start gap-3">
        <div className="mr-auto min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em]">Vendor dues</h2>
          <p className={cn("text-[12.5px]", MUTED)}>What we still owe vendors</p>
        </div>
        {groups.length > 0 && <ViewAll href={viewAllHref} />}
      </div>

      {groups.length ? (
        <>
          <div className="mt-3 flex items-end gap-2">
            <span className="text-[26px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{rs(total)}</span>
            {late > 0 && <span className="mb-0.5 inline-flex h-5 items-center rounded-full bg-[#fef2f2] px-2 text-[11.5px] font-semibold text-[#b91c1c] tabular-nums dark:bg-red-500/15 dark:text-red-400">{rs(late)} overdue</span>}
          </div>
          <ul className="mt-2">
            {shown.map((g) => (
              <li key={g.vendor} className="border-b border-[#f4f1ee] last:border-b-0 dark:border-white/[0.05]">
                <Link href={`${viewAllHref}#${encodeURIComponent(g.vendor)}`} className="group -mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 outline-none transition-colors hover:bg-[#faf8f5] focus-visible:bg-[#faf8f5] dark:hover:bg-white/[0.04]">
                  <CatIcon cat={g.bills[0].cat} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold tracking-[-0.01em]">{g.vendor}</span>
                    <span className={cn("block truncate text-[12.5px]", g.lateCount ? "font-medium text-[#b91c1c] dark:text-red-400" : MUTED)}>{dueLine(g, now)}</span>
                  </span>
                  <b className="text-[14px] font-semibold tabular-nums">{rs(g.owed)}</b>
                  <ChevronRight className="size-4 text-[#d6cfc8] transition-[transform,color] duration-150 ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:text-[#ea580c]" />
                </Link>
              </li>
            ))}
          </ul>
          {groups.length > shown.length && <p className={cn("mt-2 text-[12.5px]", MUTED)}>and {groups.length - shown.length} more {groups.length - shown.length === 1 ? "vendor" : "vendors"}</p>}
        </>
      ) : (
        <div className="flex flex-col items-center px-4 py-9 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#ecfdf3] text-[#16a34a] dark:bg-[#16a34a]/15">
            <HandCoins className="size-5" />
          </span>
          <p className="mt-3 text-[14px] font-medium">Nothing owed</p>
          <p className={cn("mt-1 text-[12.5px]", MUTED)}>Part paid and credit expenses show up here.</p>
        </div>
      )}
    </section>
  );
}

/** A vendor with a balance: closed it is one line, open it lists the bills and takes a payment. */
function VendorRow({ g, now, open, busy, onToggle, onPay }: { g: VendorDue; now: number; open: boolean; busy?: boolean; onToggle: () => void; onPay: (g: VendorDue, amount: number, from: PayId) => Promise<boolean> }) {
  const [give, setGive] = useState("");
  const [giveFocused, setGiveFocused] = useState(false);
  const [from, setFrom] = useState<PayId>("bank");
  const typed = parseMoney(give);
  const amount = give.trim() ? typed : g.owed;
  const bad = amount <= 0 || amount > g.owed;
  const paidShare = g.bought ? ((g.bought - g.owed) / g.bought) * 100 : 0;

  return (
    <li id={encodeURIComponent(g.vendor)} className="scroll-mt-6 border-b border-[#f4f1ee] last:border-b-0 dark:border-white/[0.05]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="grid w-full grid-cols-[36px_minmax(0,1fr)_auto_16px] items-center gap-x-3.5 px-5 py-3.5 text-left outline-none transition-colors hover:bg-[#fbfaf8] focus-visible:bg-[#fbfaf8] @min-[760px]:grid-cols-[36px_minmax(0,1fr)_200px_150px_16px] dark:hover:bg-white/[0.03]"
      >
        <CatIcon cat={g.bills[0].cat} className="size-9" />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-semibold tracking-[-0.01em]">{g.vendor}</span>
          <span className={cn("block truncate text-[12.5px]", g.lateCount ? "font-medium text-[#b91c1c] dark:text-red-400" : MUTED)}>{dueLine(g, now)}</span>
        </span>
        <span className="hidden @min-[760px]:block">
          <span className="block h-1.5 overflow-hidden rounded-full bg-[#fde3d0] dark:bg-white/[0.08]" role="img" aria-label={`${Math.round(paidShare)}% paid`}>
            <span className="block h-full rounded-full bg-[#16a34a]" style={{ width: `${paidShare}%` }} />
          </span>
          <span className={cn("mt-1 block text-[12px] tabular-nums", MUTED)}>
            {rs(g.bought - g.owed)} paid of {rs(g.bought)}
          </span>
        </span>
        <span className="text-right">
          <b className="block text-[15px] font-semibold tabular-nums">{rs(g.owed)}</b>
          <span className={cn("block text-[12px]", MUTED)}>still owed</span>
        </span>
        <ChevronDown className={cn("size-4 text-[#a8a29e] transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="border-t border-[#f4f1ee] bg-[#fcfbf9] px-5 py-4 dark:border-white/[0.05] dark:bg-white/[0.02]">
          <ul className="overflow-hidden rounded-2xl bg-white ring-1 ring-[#ece8e4] dark:bg-white/[0.03] dark:ring-white/[0.08]">
            {g.bills.map((b, i) => (
              <li key={b.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3", i > 0 && "border-t border-[#f4f1ee] dark:border-white/[0.05]")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold">{b.what}</span>
                  <span className={cn("block text-[12.5px]", MUTED)}>
                    {dateLabel(b.at)} · {rs(paidOf(b))} paid of {rs(b.amount)}
                    {b.dueBy !== undefined && ` · ${dueWords(b.dueBy, now).text.toLowerCase()}`}
                  </span>
                </span>
                <DueChip e={b} now={now} className="h-5 text-[12px]" />
              </li>
            ))}
          </ul>

          <form
            className="mt-4 flex flex-wrap items-end gap-3"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (bad || busy) return;
              void onPay(g, amount, from).then((ok) => {
                if (ok) setGive("");
              });
            }}
          >
            <div className="min-w-[200px] flex-1">
              <label htmlFor={`pay-${g.vendor}`} className="text-[13px] font-semibold">
                Pay {g.vendor}
              </label>
              <div className="mt-2 flex items-center gap-2">
                <div className={cn("flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border bg-white px-3 transition-[border-color,box-shadow] focus-within:border-[#ea580c] focus-within:shadow-[0_0_0_4px_rgba(234,88,12,0.12)] dark:bg-white/[0.03]", give.trim() && bad ? "border-[#ef4444]" : "border-[#e7e2dd] dark:border-white/10")}>
                  <span className="text-[13px] font-medium text-muted-foreground">Rs</span>
                  <input
                    id={`pay-${g.vendor}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={g.owed.toLocaleString("en-PK")}
                    value={giveFocused ? give : typed ? typed.toLocaleString("en-PK") : ""}
                    onFocus={() => setGiveFocused(true)}
                    onBlur={() => setGiveFocused(false)}
                    onChange={(ev) => setGive(cleanMoneyInput(ev.target.value, 9))}
                    className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold tabular-nums outline-none placeholder:text-[#c9c1b9]"
                  />
                </div>
                <button type="button" onClick={() => setGive(String(g.owed))} className="h-11 shrink-0 rounded-xl border border-[#ece8e4] bg-white px-3 text-[12.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[#faf8f5] active:scale-[0.97] dark:border-white/10 dark:bg-transparent dark:hover:bg-white/[0.05]">
                  Pay all
                </button>
              </div>
              {give.trim() && amount > g.owed && <p className="mt-1.5 text-[12.5px] text-[#b91c1c] dark:text-[#fca5a5]">Only {rs(g.owed)} is owed.</p>}
            </div>
            <div className="w-[190px]">
              <label htmlFor={`from-${g.vendor}`} className="text-[13px] font-semibold">
                Paid from
              </label>
              <select id={`from-${g.vendor}`} value={from} onChange={(ev) => setFrom(ev.target.value as PayId)} className="mt-2 h-11 w-full rounded-xl border border-input bg-white px-3 text-[14px] outline-none focus-visible:border-[#f26b2a] dark:bg-input/30">
                {PAY_CHOICES.map((p) => (
                  <option key={p} value={p}>
                    {PAY[p].name}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" disabled={bad || busy} className={cn(PRIMARY, "transition-[background-color,transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              {busy ? "Recording..." : bad ? "Record payment" : `Pay ${rs(amount)}`}
            </button>
            <p className={cn("basis-full text-[12.5px]", MUTED)}>The payment goes to the oldest bill first.</p>
          </form>
        </div>
      )}
    </li>
  );
}

/** The full page: every vendor that is owed money, what is owed, upcoming recurring bills, and a way to pay them. */
export function VendorDues() {
  const { now: clockNow, branch } = useDashboard();
  const { expenses, bills, isLoading, isError, error, canRead, canManage, refetch, settleMany, payBill } = useExpenses();
  const now = clockNow?.getTime() ?? null;
  const [openName, setOpenName] = useState<string | null>(() => (typeof window === "undefined" || !window.location.hash ? null : decodeURIComponent(window.location.hash.slice(1))));
  const [busyVendor, setBusyVendor] = useState<string | null>(null);
  const [busyBillId, setBusyBillId] = useState<string | null>(null);

  const groups = useMemo(() => (now === null ? [] : dueGroups(expenses, now)), [expenses, now]);

  if (!canRead) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "Vendor dues" }]} title="Vendor dues" description={branch.name} />
          <section className={cn(CARD, "mt-5 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06]">
              <Lock className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">You do not have permission to view vendor dues</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">Ask a manager if you need access to expenses.</p>
          </section>
        </div>
      </div>
    );
  }

  if (now === null || isLoading) {
    return (
      <div className="h-[calc(100svh-4rem)] overflow-y-auto p-4 sm:p-6 md:h-[calc(100svh-1.25rem)] md:scroll-pt-[5.5rem] md:px-px md:pt-[calc(5.5rem+1px)]">
        <Skeleton className="h-14 w-72 rounded-2xl" />
        <Skeleton className="mt-5 h-[96px] w-full rounded-[22px]" />
        <Skeleton className="mt-5 h-[360px] w-full rounded-[22px]" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem]">
        <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
          <ScreenHeading trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "Vendor dues" }]} title="Vendor dues" description={branch.name} />
          <section className={cn(CARD, "mt-5 flex flex-col items-center px-6 py-16 text-center")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-[#fef2f2] text-[#b91c1c] dark:bg-red-500/15 dark:text-red-400">
              <AlertCircle className="size-5" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Could not load vendor dues</p>
            <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
              {expenseErrorMessage(error, "Check your connection and try again.")}
            </p>
            <button type="button" onClick={() => void refetch()} className={cn(OUTLINE, "mt-5 transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]")}>
              <RefreshCw className="size-4" /> Retry
            </button>
          </section>
        </div>
      </div>
    );
  }

  const total = groups.reduce((a, g) => a + g.owed, 0);
  const late = groups.reduce((a, g) => a + g.late, 0);
  const lateCount = groups.reduce((a, g) => a + g.lateCount, 0);
  const week = groups.flatMap((g) => g.bills).filter((b) => b.dueBy !== undefined && daysUntil(b.dueBy, now) >= 0 && daysUntil(b.dueBy, now) <= 7);
  const dueWeek = week.reduce((a, b) => a + owedOf(b), 0);

  const pay = async (g: VendorDue, amount: number, from: PayId): Promise<boolean> => {
    setBusyVendor(g.vendor);
    try {
      const res = await settleMany(
        g.bills.map((b) => b.id),
        amount,
        from,
      );
      if (res.cancelled) return false;
      if (res.error) {
        if (res.paidAmount > 0) {
          toast.error(`Only ${rs(res.paidAmount)} paid to ${g.vendor}`, {
            description: res.error,
          });
        } else {
          toast.error("Could not record vendor payment", { description: res.error });
        }
        return false;
      }
      const left = g.owed - res.paidAmount;
      toast.success(left > 0 ? `${rs(res.paidAmount)} paid to ${g.vendor}` : `${g.vendor} paid in full`, {
        description: left > 0 ? `${rs(left)} is still owed, paid from ${PAY[from].name}.` : `Nothing more is owed to ${g.vendor}.`,
      });
      return true;
    } finally {
      setBusyVendor(null);
    }
  };

  const handlePayUpcoming = async (b: UpcomingBill) => {
    setBusyBillId(b.id);
    try {
      const saved = await payBill(b.id, "bank");
      if (!saved) return;
      if (saved.status === "pending") {
        toast.success(`${b.what} submitted for approval`, {
          description: `${rs(b.amount)} · pending manager approval before payment.`,
        });
      } else {
        toast.success(`${b.what} marked paid`, {
          description: `${rs(b.amount)} recorded via ${PAY.bank.name}.`,
        });
      }
    } catch (err) {
      toast.error("Could not mark bill paid", {
        description: expenseErrorMessage(err, "Please try again."),
      });
    } finally {
      setBusyBillId(null);
    }
  };

  const stats = [
    { label: "Total owed", figure: rs(total), foot: `${groups.length} ${groups.length === 1 ? "vendor" : "vendors"}`, tone: "" },
    { label: "Overdue", figure: rs(late), foot: lateCount ? `${lateCount} ${lateCount === 1 ? "bill" : "bills"} past the date` : "Nothing overdue", tone: late ? "text-[#b91c1c] dark:text-red-400" : "" },
    { label: "Due in 7 days", figure: rs(dueWeek), foot: week.length ? `${week.length} ${week.length === 1 ? "bill" : "bills"}` : "Nothing due this week", tone: "" },
  ];

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="@container p-4 sm:p-6 md:px-px md:pt-px">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-4">
          <ScreenHeading className="mr-auto" trail={[{ label: "Finance" }, { label: "Expenses", href: "/expenses" }, { label: "Vendor dues" }]} title="Vendor dues" />
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {stats.map((s) => (
            <div key={s.label} className={cn(CARD, "px-[22px] py-4")}>
              <p className="text-[13.5px] font-medium text-[#3f3f46] dark:text-white/75">{s.label}</p>
              <p className={cn("mt-1.5 text-[28px] leading-[1.1] font-semibold tracking-[-0.03em] tabular-nums", s.tone)}>{s.figure}</p>
              <p className={cn("mt-1 text-[12.5px]", MUTED)}>{s.foot}</p>
            </div>
          ))}
        </div>

        <section className={cn(CARD, "@container mt-5 overflow-clip")} aria-label="Vendors we owe">
          <div className="px-5 pt-[18px] pb-3">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Who we owe</h2>
            <p className="text-[12.5px] text-muted-foreground">Overdue vendors first, then the biggest balance. Open a vendor to see the bills and pay.</p>
          </div>
          {groups.length ? (
            <ul className="border-t border-[#f1eeeb] dark:border-white/[0.06]">
              {groups.map((g) => (
                <VendorRow key={g.vendor} g={g} now={now} busy={busyVendor === g.vendor} open={openName === g.vendor} onToggle={() => setOpenName(openName === g.vendor ? null : g.vendor)} onPay={pay} />
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center border-t border-[#f1eeeb] px-4 py-16 text-center dark:border-white/[0.06]">
              <span className="grid size-12 place-items-center rounded-2xl bg-[#ecfdf3] text-[#16a34a] dark:bg-[#16a34a]/15">
                <HandCoins className="size-6" />
              </span>
              <p className="mt-3 text-[14px] font-medium">Nothing is owed to any vendor</p>
              <p className={cn("mt-1 text-[12.5px]", MUTED)}>When an expense is part paid or bought on credit, the balance is listed here.</p>
            </div>
          )}
        </section>

        <div className="mt-5">
          <ComingUp
            id="upcoming-bills"
            bills={bills}
            now={now}
            busyId={busyBillId}
            onPay={canManage ? (b) => void handlePayUpcoming(b) : undefined}
          />
        </div>
      </div>
    </div>
  );
}
