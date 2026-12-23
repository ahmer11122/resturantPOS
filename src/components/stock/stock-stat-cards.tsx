"use client";

import { motion } from "motion/react";
import { Box, Clock, TriangleAlert, type LucideIcon } from "lucide-react";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_VALUE } from "@/components/stat-card-style";
import type { LiveStockItem } from "@/hooks/use-stock-query";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Each card's colour, used by its change chip and by the badge on the photo's corner. */
const TONE = {
  green: {
    chip: "bg-[#e2f6e8] text-[#11803f] dark:bg-[#22c55e]/15 dark:text-[#86efac]",
    badge: "bg-[#ebf9f0]/95 text-[#14904a] dark:bg-[#18181b]/85 dark:text-[#86efac]",
  },
  red: {
    chip: "bg-[#fde5e4] text-[#d01c1c] dark:bg-[#ef4444]/15 dark:text-[#fca5a5]",
    badge: "bg-[#fef0ef]/95 text-[#e3191a] dark:bg-[#18181b]/85 dark:text-[#fca5a5]",
  },
  amber: {
    chip: "bg-[#fdefdc] text-[#c0630c] dark:bg-[#f59e0b]/15 dark:text-[#fcd34d]",
    badge: "bg-[#fff5e9]/95 text-[#ef860f] dark:bg-[#18181b]/85 dark:text-[#fcd34d]",
  },
  violet: {
    chip: "bg-[#ecebfd] text-[#5543d4] dark:bg-[#8b5cf6]/15 dark:text-[#c4b5fd]",
    badge: "bg-[#f3f2fe]/95 text-[#5f45de] dark:bg-[#18181b]/85 dark:text-[#c4b5fd]",
  },
} as const;

type Card = { label: string; value: number; meta: string; hint: string; tone: keyof typeof TONE; icon: LucideIcon; photo: string };

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const soon = (exp: number | undefined) => exp !== undefined && exp > 0 && exp <= 2;

/**
 * Total stock, out of stock, low stock and expiring soon, as photo cards on the Dashboard card frame.
 * Shows live snapshot counts and shares only (no synthetic day-over-day deltas).
 */
export function StockStatCards({
  stock,
  lowStockPct = 20,
  className,
}: {
  stock: LiveStockItem[];
  lowStockPct?: number;
  className?: string;
}) {
  const n = stock.length;
  const value = stock.reduce((t, s) => t + s.value, 0);
  const counts = {
    out: stock.filter((s) => s.status === "out").length,
    low: stock.filter((s) => s.status === "low").length,
    soon: stock.filter((s) => soon(s.exp)).length,
  };

  const cards: Card[] = [
    {
      label: "Total Stock",
      value: n,
      meta: rs(value),
      hint: `${n} tracked item${n === 1 ? "" : "s"} · ${rs(value)} on hand`,
      tone: "green",
      icon: Box,
      photo: "/images/stock/total.webp",
    },
    {
      label: "Out of Stock",
      value: counts.out,
      meta: n ? `${pct(counts.out, n).toFixed(0)}% of stock` : "No items",
      hint: `${counts.out} of ${n} items are currently out of stock`,
      tone: "red",
      icon: TriangleAlert,
      photo: "/images/stock/out.webp",
    },
    {
      label: "Low Stock",
      value: counts.low,
      meta: n ? `${pct(counts.low, n).toFixed(0)}% of stock` : "No items",
      hint: `${counts.low} of ${n} items are at or below min level or ${lowStockPct}% of par`,
      tone: "amber",
      icon: TriangleAlert,
      photo: "/images/stock/low.webp",
    },
    {
      label: "Expiry Soon",
      value: counts.soon,
      meta: counts.soon ? "Within 2 days" : "None due",
      hint: `${counts.soon} of ${n} items reach their use-by date within 2 days`,
      tone: "violet",
      icon: Clock,
      photo: "/images/stock/expiry.webp",
    },
  ];

  return (
    <div className={cn(STAT_GRID, className)}>
      {cards.map((c, i) => {
        const t = TONE[c.tone];
        return (
          <motion.div
            key={c.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04, duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
            title={c.hint}
            className={STAT_CARD}
          >
            <div className={STAT_BODY}>
              <span className={STAT_VALUE}>{String(c.value).padStart(2, "0")}</span>
              <span className={STAT_LABEL}>{c.label}</span>
              <span className={cn(STAT_FOOT, "-mb-[5px] h-[30px] rounded-[12px] px-2.5 tabular-nums", t.chip)}>
                {c.meta}
              </span>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
            <img
              src={c.photo}
              alt=""
              aria-hidden
              draggable={false}
              className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[60%] object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_38%)]"
            />
            {/* sits in the card's rounded corner: same centre as the 23px corner, 6px in */}
            <span
              aria-hidden
              className={cn(
                "absolute top-[6px] right-[6px] z-10 grid size-[38px] place-items-center rounded-full shadow-[0_3px_10px_-4px_rgba(24,24,27,0.25)] backdrop-blur-sm",
                t.badge,
              )}
            >
              <c.icon className="size-[19px]" strokeWidth={2} />
            </span>
          </motion.div>
        );
      })}
    </div>
  );
}
