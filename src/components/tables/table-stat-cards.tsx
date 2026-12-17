"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_VALUE, STAT_TONE } from "@/components/stat-card-style";

export interface TableStat {
  label: string;
  value: string;
  /** percentage change against this time yesterday; left out when there is nothing to compare */
  change?: number;
  photo: string;
}

/**
 * The Tables & floor headline numbers, built to the same spec as the dashboard's stat cards
 * (overview/stat-cards): 140px tall, 23px radius, 38px number, 14px label and 13px bottom line.
 *
 * Each photo keeps the card's whole scene with its white fade baked into the file, so the subject is
 * never cut and the text on the left sits on the faded part. Dark mode masks that pale area away.
 */
export function TableStatCards({ stats }: { stats: TableStat[] }) {
  return (
    <div className={STAT_GRID}>
      {stats.map((s, i) => (
        <motion.div
          key={s.label}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.05, duration: 0.35 }}
          className={STAT_CARD}
        >
          {/* number + label read as one group; the change sits on the bottom padding line */}
          <div className={STAT_BODY}>
            <span className={STAT_VALUE}>{s.value}</span>
            <span className={STAT_LABEL}>{s.label}</span>
            {s.change !== undefined && (
              <span
                title="Compared with this time yesterday"
                className={cn(STAT_FOOT, s.change >= 0 ? STAT_TONE.good : STAT_TONE.bad)}
              >
                {s.change >= 0 ? "+" : "−"}
                {Math.abs(s.change).toFixed(1)}%
              </span>
            )}
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
          <img
            src={s.photo}
            alt=""
            aria-hidden
            draggable={false}
            className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[74%] origin-right scale-[1.08] object-cover object-right select-none dark:brightness-[0.8] dark:[mask-image:linear-gradient(to_right,transparent_40%,rgba(0,0,0,0.12)_52%,rgba(0,0,0,0.55)_68%,black_88%)]"
          />
        </motion.div>
      ))}
    </div>
  );
}
