"use client";

import { motion } from "motion/react";
import { Box, Clock, MoveDownRight, MoveRight, MoveUpRight, TriangleAlert, type LucideIcon } from "lucide-react";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_VALUE } from "@/components/stat-card-style";
import { rs } from "@/lib/format";
import type { StockItem } from "@/lib/stock-data";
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

type Card = { label: string; value: number; change: number; hint: string; tone: keyof typeof TONE; icon: LucideIcon; photo: string };

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const soon = (exp: number | undefined) => exp !== undefined && exp > 0 && exp <= 2;
const fmtChange = (c: number) => `${c >= 0.05 ? "+" : c <= -0.05 ? "−" : ""}${Math.abs(c).toFixed(1)}%`;

/**
 * Total stock, out of stock, low stock and expiring soon, as photo cards on the Dashboard card frame.
 * Each chip is the change since this time yesterday, worked out from the list itself: today's use is put
 * back and today's deliveries taken off, so the same status rules give yesterday's counts. Stock value
 * for the total; for the other three, the share of all items in that state, in points.
 */
export function StockStatCards({ stock, received, className }: { stock: StockItem[]; received: Record<string, number>; className?: string }) {
  const n = stock.length;
  // items made today did not exist yesterday
  const before = stock
    .filter((s) => !s.id.startsWith("new-"))
    .map((s) => {
      const on = Math.max(0, s.on - (received[s.id] ?? 0) + s.daily);
      const exp = s.exp === undefined ? undefined : s.exp + 1;
      const out = on <= 0;
      const expired = !out && exp !== undefined && exp <= 0;
      return { value: on * s.cost, out, low: !out && !expired && on < s.par * 0.5, soon: soon(exp) };
    });
  const m = before.length;

  const value = stock.reduce((t, s) => t + s.value, 0);
  const valueBefore = before.reduce((t, s) => t + s.value, 0);
  const now = { out: stock.filter((s) => s.status === "out").length, low: stock.filter((s) => s.status === "low").length, soon: stock.filter((s) => soon(s.exp)).length };
  const was = { out: before.filter((b) => b.out).length, low: before.filter((b) => b.low).length, soon: before.filter((b) => b.soon).length };
  const shift = (k: keyof typeof now) => pct(now[k], n) - pct(was[k], m);
  const valueChange = valueBefore ? ((value - valueBefore) / valueBefore) * 100 : 0;

  const cards: Card[] = [
    {
      label: "Total Stock",
      value: n,
      change: valueChange,
      hint: `${rs(value)} of stock on hand, ${Math.abs(valueChange).toFixed(1)}% ${valueChange < 0 ? "less" : "more"} than this time yesterday`,
      tone: "green",
      icon: Box,
      photo: "/images/stock/total.webp",
    },
    {
      label: "Out of Stock",
      value: now.out,
      change: shift("out"),
      hint: `${now.out} of ${n} items are out (${pct(now.out, n).toFixed(1)}%); ${was.out} were out this time yesterday`,
      tone: "red",
      icon: TriangleAlert,
      photo: "/images/stock/out.webp",
    },
    {
      label: "Low Stock",
      value: now.low,
      change: shift("low"),
      hint: `${now.low} of ${n} items are below half their par (${pct(now.low, n).toFixed(1)}%); ${was.low} were low this time yesterday`,
      tone: "amber",
      icon: TriangleAlert,
      photo: "/images/stock/low.webp",
    },
    {
      label: "Expiry Soon",
      value: now.soon,
      change: shift("soon"),
      hint: `${now.soon} of ${n} items reach their use-by date within 2 days (${pct(now.soon, n).toFixed(1)}%); ${was.soon} did yesterday`,
      tone: "violet",
      icon: Clock,
      photo: "/images/stock/expiry.webp",
    },
  ];

  return (
    <div className={cn(STAT_GRID, className)}>
      {cards.map((c, i) => {
        const t = TONE[c.tone];
        const Arrow = c.change >= 0.05 ? MoveUpRight : c.change <= -0.05 ? MoveDownRight : MoveRight;
        return (
          <motion.div
            key={c.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05, duration: 0.35 }}
            title={c.hint}
            className={STAT_CARD}
          >
            <div className={STAT_BODY}>
              <span className={STAT_VALUE}>{String(c.value).padStart(2, "0")}</span>
              <span className={STAT_LABEL}>{c.label}</span>
              {/* the chip is centred on the line where the other cards' footnote sits */}
              <span className={cn(STAT_FOOT, "-mb-[5px] h-[30px] gap-1.5 rounded-[12px] pr-[9px] pl-[6px]", t.chip)}>
                <Arrow className="size-4" strokeWidth={2.5} aria-hidden />
                {fmtChange(c.change)}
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
