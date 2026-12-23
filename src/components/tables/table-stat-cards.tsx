"use client";

import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_TONE, STAT_VALUE } from "@/components/stat-card-style";

export interface TableStat {
  label: string;
  value: string;
  /** honest contextual footer line (counts, target, or status cue) */
  hint?: string;
  tone?: "good" | "warn" | "bad" | "neutral";
  photo: string;
}

const STAGGER = [0, 0.04, 0.075, 0.105];
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/**
 * The Tables & floor headline numbers, built to the same spec as the dashboard's stat cards
 * (overview/stat-cards): 140px tall, 23px radius, 38px number, 14px label and 13px bottom line.
 *
 * Each photo keeps the card's whole scene with its white fade baked into the file, so the subject is
 * never cut and the text on the left sits on the faded part. Dark mode masks that pale area away.
 */
export function TableStatCards({ stats }: { stats: TableStat[] }) {
  const reduce = useReducedMotion();

  return (
    <div className={STAT_GRID}>
      {stats.map((s, i) => {
        const toneClass = s.tone && s.tone !== "neutral" ? STAT_TONE[s.tone] : "text-[#71717a] dark:text-white/60";
        return (
          <motion.div
            key={s.label}
            initial={{ opacity: 0, y: reduce ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              delay: reduce ? 0 : (STAGGER[i] ?? 0.105),
              duration: reduce ? 0.14 : 0.22,
              ease: EASE_OUT,
            }}
            className={STAT_CARD}
          >
            {/* number + label read as one group; the hint sits on the bottom padding line */}
            <div className={STAT_BODY}>
              <span className={STAT_VALUE}>{s.value}</span>
              <span className={STAT_LABEL}>{s.label}</span>
              {s.hint && <span className={cn(STAT_FOOT, toneClass)}>{s.hint}</span>}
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
        );
      })}
    </div>
  );
}

/** Exact-dimension placeholder shown while authenticated floor data loads (prevents CLS). */
export function TableStatCardsSkeleton() {
  return (
    <div className={STAT_GRID} aria-hidden="true">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className={cn(STAT_CARD, "animate-pulse")}>
          <div className={STAT_BODY}>
            <div className="h-[38px] w-20 rounded-lg bg-muted" />
            <div className="mt-1.5 h-5 w-24 rounded-md bg-muted/80" />
            <div className="mt-auto h-4 w-28 rounded-md bg-muted/70" />
          </div>
        </div>
      ))}
    </div>
  );
}
