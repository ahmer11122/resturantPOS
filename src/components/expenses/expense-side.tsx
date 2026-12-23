"use client";

import { CalendarCheck2 } from "lucide-react";
import { rs } from "@/lib/format";
import { daysUntil, type UpcomingBill } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { CARD } from "./expense-bits";

function Head({ title, sub, right }: { title: string; sub: string; right?: React.ReactNode }) {
  return (
    <div className="flex h-6 items-center gap-1.5">
      <h2 className="text-[15px] font-semibold tracking-[-0.015em]">{title}</h2>
      <span className="text-[12.5px] text-muted-foreground">· {sub}</span>
      <span className="flex-1" />
      {right}
    </div>
  );
}

/** Monthly bills falling due in the next week, each with a button to record it paid. */
export function ComingUp({ bills, now, onPay, busyId, id, className }: { bills: UpcomingBill[]; now: number; /** leave out to list the bills without a "Mark paid" button */ onPay?: (b: UpcomingBill) => void; busyId?: string | null; id?: string; className?: string }) {
  const total = bills.reduce((a, b) => a + b.amount, 0);
  return (
    <section id={id} className={cn(CARD, "scroll-mt-6 px-[22px] py-5", className)}>
      <Head
        title="Upcoming expenses"
        sub="due & recurring"
        right={total > 0 && <span className="inline-flex h-6 items-center rounded-full bg-[#fff1e8] px-2.5 text-[12px] font-semibold text-[#c2410c] tabular-nums dark:bg-[#f26b2a]/15 dark:text-[#fdba74]">{rs(total)}</span>}
      />
      {bills.length ? (
        <ul className="mt-3">
          {bills.map((b) => {
            const d = new Date(b.due);
            const left = daysUntil(b.due, now);
            const busy = busyId === b.id;
            const when =
              left < 0
                ? `${Math.abs(left)}d overdue`
                : left === 0
                  ? "due today"
                  : left === 1
                    ? "tomorrow"
                    : `in ${left} days`;
            return (
              <li key={b.id} className="grid grid-cols-[46px_minmax(0,1fr)_auto] items-center gap-3.5 border-t border-[#f4f1ee] py-3 first:border-t-0 first:pt-1 dark:border-white/[0.06]">
                <span
                  className={cn(
                    "flex h-12 flex-col items-center justify-center rounded-[13px] border leading-none",
                    left < 0
                      ? "border-[#fca5a5] bg-[#fef2f2] dark:border-red-400/40 dark:bg-red-500/10"
                      : left <= 1
                        ? "border-[#f7c9ad] bg-[#fff6f0] dark:border-[#f26b2a]/40 dark:bg-[#f26b2a]/10"
                        : "border-[#ece8e4] dark:border-white/10",
                  )}
                >
                  <span className="text-[17px] font-semibold tabular-nums">{d.getDate()}</span>
                  <span
                    className={cn(
                      "mt-1 text-[10px] font-semibold tracking-[0.08em] uppercase",
                      left < 0 ? "text-[#b91c1c] dark:text-red-400" : "text-[#c2410c] dark:text-[#fdba74]",
                    )}
                  >
                    {d.toLocaleDateString("en-GB", { month: "short" })}
                  </span>
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13.5px] font-semibold">{b.what}</span>
                  <span className={cn("mt-0.5 block truncate text-[12.5px]", left < 0 ? "text-[#b91c1c] dark:text-red-400" : "text-muted-foreground")}>
                    {b.who} · {d.toLocaleDateString("en-GB", { weekday: "short" })} · {when}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1.5">
                  <span className="text-[13.5px] font-semibold tabular-nums">{rs(b.amount)}</span>
                  {onPay && (
                    <button
                      type="button"
                      disabled={busy || Boolean(busyId)}
                      onClick={() => onPay(b)}
                      className="inline-flex h-7 items-center rounded-full border border-[#ece8e4] px-2.5 text-[12px] font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#f26b2a]/40 hover:bg-[#fff1e8] hover:text-[#c2410c] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 dark:border-white/10 dark:hover:bg-[#f26b2a]/15 dark:hover:text-[#fdba74]"
                    >
                      {busy ? "Paying..." : "Mark paid"}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex flex-col items-center py-8 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#f5f4f2] text-[#78716c] dark:bg-white/[0.06] dark:text-muted-foreground">
            <CalendarCheck2 className="size-5" />
          </span>
          <p className="mt-3 text-[13.5px] font-medium">No upcoming bills due</p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Unpaid bills with due dates and recurring expenses appear here.</p>
        </div>
      )}
    </section>
  );
}
