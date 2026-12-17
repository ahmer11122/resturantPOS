"use client";

import { CircleCheck, Clock3, FileText, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { motion } from "motion/react";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import { STAT_CARD, STAT_CARD_BUTTON, STAT_GRID } from "@/components/stat-card-style";

export interface StripData {
  /** paid so far in the period */
  paid: number;
  /** still to pay: bills about to fall due plus what is owed on things bought on credit */
  pending: number;
  /** bills about to fall due */
  pendingCount: number;
  /** of the pending amount, what is owed to vendors, and on how many expenses */
  owed: number;
  owedCount: number;
  /** change of what was paid against the same stretch before, in % (null when there is nothing to compare with) */
  change: number | null;
  prevLabel: string;
  entries: number;
  periodLabel: string;
}

/** Photos fade to white on their left edge, so they melt into the card (same treatment as the dashboard). */
const PHOTO = {
  total: "/images/expenses/total.webp",
  paid: "/images/expenses/paid.webp",
  pending: "/images/expenses/pending.webp",
  entries: "/images/expenses/entries.webp",
};

/** Icon tile colours, one hue per card. */
const TILE = {
  total: "bg-[#dcfce7] text-[#0f766e] dark:bg-[#14b8a6]/15 dark:text-[#5eead4]",
  paid: "bg-[#dcfce7] text-[#16a34a] dark:bg-[#16a34a]/15 dark:text-[#4ade80]",
  pending: "bg-[#ffedd5] text-[#ea580c] dark:bg-[#ea580c]/15 dark:text-[#fdba74]",
  entries: "bg-[#dbeafe] text-[#2563eb] dark:bg-[#2563eb]/15 dark:text-[#93c5fd]",
};

type Kind = keyof typeof PHOTO;

/**
 * Same frame as the dashboard stat cards: 140px tall, 23px corners, padding 20px (24px on the left),
 * a 38px figure, a 14px label and a 13px footnote.
 */
function Card({ kind, icon, label, amount, count, foot, delay, onClick }: { kind: Kind; icon: React.ReactNode; label: string; amount?: number; count?: number; foot: React.ReactNode; delay: number; onClick?: () => void }) {
  const figure = amount !== undefined ? fmt(amount) : String(count ?? 0);
  const cls = cn(STAT_CARD, "group block w-full", onClick && cn(STAT_CARD_BUTTON, "cursor-pointer"));
  const body = (
    <>
      <span className="relative z-10 flex h-full flex-col py-5 pr-5 pl-6">
        <span className="flex h-[30px] items-center gap-2.5">
          <span className={cn("grid size-[30px] shrink-0 place-items-center rounded-[9px]", TILE[kind])}>{icon}</span>
          <span className="truncate text-[14px] leading-5 font-medium tracking-[-0.005em] text-[#3f3f46] dark:text-white/75">{label}</span>
        </span>
        <span className="mt-2 flex h-[38px] items-end gap-1.5 whitespace-nowrap">
          {amount !== undefined && <span className="pb-[5px] text-[17px] leading-none font-semibold tracking-[-0.01em] text-[#71717a] dark:text-white/55">Rs</span>}
          <span className={cn("leading-[38px] font-semibold tracking-[-0.03em] tabular-nums", figure.length >= 9 ? "text-[31px]" : "text-[38px]")}>{figure}</span>
        </span>
        <span className="mt-auto flex items-center gap-1 truncate text-[13px] leading-4 font-medium tracking-[-0.005em] text-[#71717a] dark:text-white/55">{foot}</span>
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
      <img
        src={PHOTO[kind]}
        alt=""
        aria-hidden
        draggable={false}
        className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[42%] object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_45%)] dark:opacity-40"
      />
    </>
  );
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: 0.35 }}>
      {onClick ? (
        <button type="button" onClick={onClick} className={cls}>
          {body}
        </button>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </motion.div>
  );
}

/** Total spent, what is paid, what is still pending and how many entries, for the chosen period. */
export function ExpenseStrip({ d, onPending }: { d: StripData; onPending?: () => void }) {
  const credit = d.owedCount ? `${fmt(d.owed)} on credit` : null;
  const bills = d.pendingCount ? `${d.pendingCount} ${d.pendingCount === 1 ? "bill" : "bills"} due` : null;
  const total = d.paid + d.pending;
  const paidShare = total ? Math.round((d.paid / total) * 100) : 0;
  const up = (d.change ?? 0) >= 0;
  return (
    <div className={STAT_GRID}>
      <Card
        kind="total"
        icon={<Wallet className="size-[17px]" strokeWidth={2.2} />}
        label="Total expenses"
        amount={total}
        delay={0}
        foot={
          d.change === null ? (
            <span className="truncate">Nothing to compare with yet</span>
          ) : (
            <>
              <span className={cn("inline-flex items-center gap-0.5 font-semibold tabular-nums", up ? "text-[#dc2626] dark:text-[#f87171]" : "text-[#16a34a]")}>
                {up ? <TrendingUp className="size-3.5" strokeWidth={2.4} /> : <TrendingDown className="size-3.5" strokeWidth={2.4} />}
                {Math.abs(d.change).toFixed(1)}%
              </span>
              <span className="truncate">vs {d.prevLabel}</span>
            </>
          )
        }
      />
      <Card
        kind="paid"
        icon={<CircleCheck className="size-[17px]" strokeWidth={2.2} />}
        label="Paid"
        amount={d.paid}
        delay={0.05}
        foot={
          <>
            <span className="font-semibold text-[#18181b] tabular-nums dark:text-white">{paidShare}%</span>
            <span>of total</span>
          </>
        }
      />
      <Card
        kind="pending"
        icon={<Clock3 className="size-[17px]" strokeWidth={2.2} />}
        label="Pending"
        amount={d.pending}
        delay={0.1}
        onClick={d.pendingCount || d.owedCount ? onPending : undefined}
        foot={<span className="truncate">{credit || bills ? [credit, bills].filter(Boolean).join(" · ") : "Nothing left to pay"}</span>}
      />
      <Card
        kind="entries"
        icon={<FileText className="size-[17px]" strokeWidth={2.2} />}
        label="Expense entries"
        count={d.entries}
        delay={0.15}
        foot={<span className="truncate">{d.periodLabel}</span>}
      />
    </div>
  );
}
