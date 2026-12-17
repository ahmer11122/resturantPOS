"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Banknote, CreditCard, Landmark, Smartphone, type LucideIcon } from "lucide-react";
import type { Expense, PayId } from "@/lib/expenses-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CARD } from "./expense-bits";

const MUTED = "text-muted-foreground";
const FAINT = "text-[#a8a29e] dark:text-white/45";

export interface Method {
  id: string;
  name: string;
  note: string;
  icon: LucideIcon;
  colour: string;
  /** every way of paying that counts as this method */
  pays: PayId[];
}

/** The two cash tills read as one "Cash", because that is how an owner thinks about it. */
export const METHODS: Method[] = [
  { id: "cash", name: "Cash", note: "Drawer and petty cash", icon: Banknote, colour: "#ea580c", pays: ["drawer", "petty"] },
  { id: "bank", name: "Bank transfer", note: "Meezan Bank", icon: Landmark, colour: "#3f3a36", pays: ["bank"] },
  { id: "card", name: "Card", note: "Card ··4410", icon: CreditCard, colour: "#3f5f8f", pays: ["card"] },
  { id: "jazz", name: "JazzCash", note: "Mobile wallet", icon: Smartphone, colour: "#c99a3c", pays: ["jazz"] },
];

/** How each method looks as a small wallet card: flat fills, no gloss. */
const FACE: Record<string, { bg: string; fg: string; left: string; right: string }> = {
  bank: { bg: "#2e2a27", fg: "#f5f3f1", left: "Meezan", right: "PKR" },
  cash: { bg: "#ea580c", fg: "#ffffff", left: "", right: "" },
  card: { bg: "#3f5f8f", fg: "#ffffff", left: "··4410", right: "Debit" },
  jazz: { bg: "#e6c272", fg: "#3d2f10", left: "Wallet", right: "" },
};

type Mode = "amount" | "count";
const MODES: { id: Mode; label: string }[] = [
  { id: "amount", label: "Amount" },
  { id: "count", label: "Payments" },
];

type Row = Method & { amount: number; count: number };

const short = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n));
const payments = (n: number) => `${n} ${n === 1 ? "payment" : "payments"}`;
const pc = (n: number) => `${n.toFixed(1)}%`;

/** A small drawing of what paid: the bank account card, a banknote, the debit card, the phone wallet. */
function Instrument({ m, size }: { m: Row; size: "lg" | "md" | "sm" }) {
  const f = FACE[m.id] ?? { bg: m.colour, fg: "#fff", left: "", right: "" };
  const sm = size === "sm";
  return (
    <span
      aria-hidden
      className={cn(
        "relative block shrink-0 overflow-hidden text-left shadow-[0_10px_18px_-12px_rgba(28,25,23,0.6)] ring-1 ring-black/[0.06] dark:ring-white/10",
        size === "lg" && "h-[84px] w-[134px] rounded-[14px] p-3 @max-[479px]:h-[56px] @max-[479px]:w-[88px] @max-[479px]:rounded-[10px] @max-[479px]:p-1.5",
        size === "md" && "h-[66px] w-[106px] rounded-[12px] p-2.5 @max-[479px]:h-[46px] @max-[479px]:w-[72px] @max-[479px]:rounded-[9px] @max-[479px]:p-1.5",
        sm && "h-[26px] w-[40px] rounded-[6px]",
        // the dark bank card would vanish into a dark card, so lift it a shade there
        m.id === "bank" && "dark:!bg-[#47413d] dark:ring-white/15",
      )}
      style={{ background: f.bg, color: f.fg }}
    >
      {m.id === "cash" && (
        <>
          <span className={cn("absolute border border-dashed border-white/45", sm ? "inset-[3px] rounded-[3px]" : "inset-[5px] rounded-[6px]")} />
          <span className={cn("absolute top-1/2 left-1/2 grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/60 font-bold", sm ? "size-3 text-[6px]" : "size-7 text-[10px] @max-[479px]:size-5 @max-[479px]:text-[8px]")}>Rs</span>
        </>
      )}
      {m.id === "card" && <span className={cn("absolute bg-[#d9c48f]", sm ? "top-[5px] left-[5px] h-[6px] w-[8px] rounded-[1.5px]" : "top-[40%] left-3 h-[13px] w-[18px] rounded-[3px] @max-[479px]:left-1.5 @max-[479px]:h-[10px] @max-[479px]:w-[14px]")} />}
      {sm && m.id !== "cash" && m.id !== "card" && <m.icon className="absolute top-1/2 left-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2" strokeWidth={2} />}
      {!sm && (
        <>
          {m.id !== "cash" && <m.icon className="relative size-3.5 @max-[479px]:size-3" strokeWidth={2} />}
          <span className="absolute right-2.5 bottom-2 left-3 flex items-end justify-between text-[8.5px] leading-none font-semibold tracking-[0.06em] uppercase opacity-85 @max-[479px]:right-1.5 @max-[479px]:bottom-1.5 @max-[479px]:left-1.5 @max-[479px]:text-[7px]">
            <span>{f.left}</span>
            <span>{f.right}</span>
          </span>
        </>
      )}
    </span>
  );
}

/** Podium step heights: 1st tallest, then 2nd, then 3rd. */
const STEP: Record<number, string> = {
  1: "h-[112px] @max-[479px]:h-[84px]",
  2: "h-[84px] @max-[479px]:h-[64px]",
  3: "h-[62px] @max-[479px]:h-[50px]",
};

/** How the period's expenses were paid, as a podium: the top three side by side (#1 raised in the middle), the rest as rows. */
export function PaymentMethods({ expenses, periodLabel, onPick, viewAllHref }: { expenses: Expense[]; periodLabel: string; onPick: (pays: PayId[]) => void; viewAllHref: string }) {
  const [mode, setMode] = useState<Mode>("amount");

  const { list, total, count } = useMemo(() => {
    const all = METHODS.map((m) => {
      const mine = expenses.filter((e) => m.pays.includes(e.pay));
      return { ...m, amount: mine.reduce((a, e) => a + e.amount, 0), count: mine.length };
    }).filter((m) => m.count > 0);
    return { list: all, total: all.reduce((a, m) => a + m.amount, 0), count: all.reduce((a, m) => a + m.count, 0) };
  }, [expenses]);

  const val = (m: Row) => (mode === "amount" ? m.amount : m.count);
  const rows = [...list].sort((a, b) => val(b) - val(a) || b.amount - a.amount);
  const share = (m: Row) => {
    const of = mode === "amount" ? total : count;
    return of ? (val(m) / of) * 100 : 0;
  };
  const podium = [rows[1], rows[0], rows[2]].filter(Boolean);
  const rest = rows.slice(3);

  const headline = (m: Row): ReactNode =>
    mode === "amount" ? (
      <>
        <span className={cn("mr-[3px] align-[0.12em] text-[0.5em] font-semibold tracking-normal", FAINT)}>Rs</span>
        {short(m.amount)}
      </>
    ) : (
      m.count
    );
  const under = (m: Row, first: boolean): ReactNode => {
    const lead = mode === "amount" ? payments(m.count) : m.count === 1 ? "payment" : "payments";
    return first ? (
      <>
        {lead}
        <span className="@max-[479px]:hidden"> · {rs(m.amount)}</span>
      </>
    ) : (
      lead
    );
  };

  return (
    <section className={cn(CARD, "@container flex flex-col px-[22px] py-5 @max-[479px]:px-4")} aria-label={`Payment methods ${periodLabel}`}>
      <div className="flex items-center gap-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em]">Payment methods</h2>
        <span className={cn("truncate text-[12.5px] @max-[479px]:hidden", MUTED)}>{periodLabel}</span>
        {rows.length > 0 && (
          <div className="ml-auto flex shrink-0 rounded-full bg-[#f5f3f1] p-[3px] dark:bg-white/[0.06]" role="tablist" aria-label="Rank by">
            {MODES.map((x) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={mode === x.id}
                onClick={() => setMode(x.id)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors",
                  mode === x.id ? "bg-white text-[#1c1917] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/15 dark:text-white" : "text-[#78716c] hover:text-[#1c1917] dark:text-white/55 dark:hover:text-white",
                )}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {rows.length ? (
        <>
          {/* podium: 2 · 1 · 3, centred in whatever height the row next to it gives */}
          <div className="flex flex-1 flex-col justify-center pt-5">
            <div className={cn("grid items-end", podium.length === 3 ? "grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1fr)]" : podium.length === 2 ? "grid-cols-2" : "mx-auto w-full max-w-[260px] grid-cols-1")}>
              {podium.map((m) => {
                const rank = rows.indexOf(m) + 1;
                const first = rank === 1;
                return (
                  <motion.button
                    key={`${mode}-${m.id}`}
                    type="button"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: first ? 0.08 : rank === 2 ? 0 : 0.14 }}
                    onClick={() => onPick(m.pays)}
                    title={`Show every expense paid by ${m.name.toLowerCase()}`}
                    className={cn("group relative flex min-w-0 flex-col items-center rounded-t-2xl text-center outline-none focus-visible:ring-2 focus-visible:ring-[#ea580c]/40", first && "z-[1] -mx-px")}
                  >
                    {/* the wallet, tilted a little; #1 has its stack behind it */}
                    <span className={cn("relative transition-transform duration-200 group-hover:-translate-y-1", first ? "-rotate-[5deg]" : rank === 2 ? "-rotate-[3deg]" : "rotate-[3deg]")}>
                      <Instrument m={m} size={first ? "lg" : "md"} />
                    </span>

                    <span className="mt-4 block max-w-full truncate px-1 text-[13px] font-semibold">{m.name}</span>
                    <b className={cn("mt-1.5 block leading-none font-semibold tracking-[-0.03em] tabular-nums", first ? "text-[28px] @max-[479px]:text-[22px]" : "text-[22px] @max-[479px]:text-[18px]")}>{headline(m)}</b>
                    <span className={cn("mt-1 block max-w-full truncate px-1 text-[11px]", FAINT)}>{under(m, first)}</span>

                    {/* the step it stands on: its place and its share */}
                    <span
                      className={cn(
                        "mt-3.5 flex w-full flex-col items-center rounded-t-[16px] border border-b-0 pt-2.5 transition-colors @max-[479px]:rounded-t-[12px] @max-[479px]:pt-1.5",
                        STEP[rank] ?? STEP[3],
                        first
                          ? "border-[#fbd5bd] bg-[#fff1e8] group-hover:bg-[#ffe9db] dark:border-[#ea580c]/30 dark:bg-[#ea580c]/[0.12] dark:group-hover:bg-[#ea580c]/[0.18]"
                          : "border-[#ebe5df] bg-[#f6f3ef] group-hover:bg-[#f0ebe6] dark:border-white/[0.08] dark:bg-white/[0.04] dark:group-hover:bg-white/[0.07]",
                      )}
                    >
                      <span className={cn("text-[30px] leading-none font-bold tracking-[-0.05em] tabular-nums @max-[479px]:text-[22px]", first ? "text-[#ea580c]" : "text-[#c9c0b7] dark:text-white/30")}>{rank}</span>
                      <span className={cn("mt-1 text-[11.5px] font-semibold tabular-nums @max-[479px]:text-[10.5px]", first ? "text-[#c2410c] dark:text-[#fdba74]" : MUTED)}>{pc(share(m))}</span>
                    </span>
                  </motion.button>
                );
              })}
            </div>
            {/* the floor the steps stand on */}
            <span className="block h-[3px] rounded-full bg-[#e7e1db] dark:bg-white/10" />
          </div>

          {/* the rest, as rows */}
          {rest.length > 0 && (
            <ol className="pt-1" start={4}>
              {rest.map((m, i) => (
                <motion.li key={`${mode}-${m.id}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 + i * 0.04 }}>
                  <button
                    type="button"
                    onClick={() => onPick(m.pays)}
                    title={`Show every expense paid by ${m.name.toLowerCase()}`}
                    className="-mx-2 mt-2 grid w-[calc(100%+1rem)] grid-cols-[28px_40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-2 py-1.5 text-left outline-none transition-colors hover:bg-[#faf8f5] focus-visible:bg-[#faf8f5] dark:hover:bg-white/[0.04]"
                  >
                    {/* a tiny step, so the rest read as places 4, 5… on the same podium */}
                    <span className="grid h-7 w-7 place-items-center rounded-t-[8px] border border-b-[3px] border-[#ebe5df] bg-[#f6f3ef] text-[12px] font-bold text-[#a8a29e] tabular-nums dark:border-white/10 dark:bg-white/[0.04] dark:text-white/45">{i + 4}</span>
                    <Instrument m={m} size="sm" />
                    <span className="min-w-0">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-[13px] font-semibold">{m.name}</span>
                        <span className={cn("truncate text-[11.5px] @max-[479px]:hidden", FAINT)}>{m.note}</span>
                      </span>
                      <span className="mt-1 flex items-center gap-1.5">
                        <span className="h-1 w-24 overflow-hidden rounded-full bg-[#ece8e4] dark:bg-white/10">
                          <span className="block h-full rounded-full bg-[#78716c] dark:bg-white/50" style={{ width: `${Math.max(share(m), 3)}%` }} />
                        </span>
                        <span className={cn("text-[11px] font-semibold tabular-nums", MUTED)}>{pc(share(m))}</span>
                      </span>
                    </span>
                    <span className="text-right text-[13px] font-semibold tabular-nums">{mode === "amount" ? rs(m.amount) : payments(m.count)}</span>
                  </button>
                </motion.li>
              ))}
            </ol>
          )}

          {/* every method's share as one bar, the total, and the full list */}
          <div className="pt-4">
            <div className="border-t border-[#f4f1ee] pt-3.5 dark:border-white/[0.06]">
              <div className="flex h-1.5 gap-[3px]">
                {rows.map((m) => (
                  <span key={m.id} title={`${m.name} · ${pc(share(m))}`} className="rounded-full transition-[flex-grow] duration-500" style={{ flexGrow: Math.max(share(m), 1.4), background: m.colour }} />
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3 text-[12.5px]">
                <span className={cn("min-w-0 truncate", MUTED)}>
                  <b className="font-semibold text-foreground tabular-nums">{rs(total)}</b> paid out · {payments(count)}
                </span>
                <Link href={viewAllHref} className="ml-auto inline-flex shrink-0 items-center gap-1 font-semibold transition-colors hover:text-[#c2410c] dark:hover:text-[#fdba74]">
                  View all <ArrowRight className="size-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </>
      ) : (
        <p className={cn("my-auto py-10 text-center text-[13px]", MUTED)}>Nothing spent in this period.</p>
      )}
    </section>
  );
}
