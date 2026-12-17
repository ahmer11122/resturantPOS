"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_VALUE, STAT_TONE, STAT_CARD_BUTTON, STAT_CARD_ON } from "@/components/stat-card-style";

export type StatId = "total" | "active" | "duty" | "leave";

export interface StaffStat {
  id: StatId;
  value: number;
  label: string;
  /** the calculated percentage on the bottom line, e.g. "+7.1%" */
  figure: string;
  /** what the percentage means, shown on hover */
  hint: string;
  tone: "good" | "warn" | "bad";
}

/** Each card's photo. Photos are local, faded to white on their left so they melt into the card. */
const LOOK: Record<StatId, { photo: string; position: string }> = {
  total: { photo: "/images/staff/team.webp", position: "object-[50%_30%]" },
  active: { photo: "/images/staff/active.webp", position: "object-[45%_30%]" },
  duty: { photo: "/images/staff/duty.webp", position: "object-[45%_35%]" },
  leave: { photo: "/images/staff/leave.webp", position: "object-[55%_40%]" },
};

function StatCard({ stat, on, onClick, delay }: { stat: StaffStat; on: boolean; onClick: () => void; delay: number }) {
  const look = LOOK[stat.id];
  return (
    <motion.button
      type="button"
      aria-pressed={on}
      title={stat.hint}
      onClick={onClick}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.35 }}
      className={cn(STAT_CARD, STAT_CARD_BUTTON, on && STAT_CARD_ON)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- small local artwork that is already sized for the card */}
      <img
        src={look.photo}
        alt=""
        aria-hidden
        draggable={false}
        decoding="async"
        className={cn(
          "pointer-events-none absolute top-0 right-0 h-full w-[58%] object-cover select-none [mask-image:linear-gradient(to_right,transparent_0%,rgba(0,0,0,0.55)_22%,black_48%)] dark:opacity-80",
          look.position,
        )}
      />
      {/* same box and type as the dashboard cards (stat-card-style) */}
      <span className={STAT_BODY}>
        <span className={STAT_VALUE}>{String(stat.value).padStart(2, "0")}</span>
        <span className={STAT_LABEL}>{stat.label}</span>
        <span className={cn(STAT_FOOT, STAT_TONE[stat.tone])}>{stat.figure}</span>
      </span>
    </motion.button>
  );
}

/** Total staff, active employees, on duty and on leave. Each card also filters the table below it. */
export function StaffStatCards({ stats, selected, onSelect }: { stats: StaffStat[]; selected: StatId | null; onSelect: (id: StatId) => void }) {
  return (
    // the same row as the dashboard's: 4 across from 1280px (2 below, 1 on phones), sharing the full width
    <div className={STAT_GRID}>
      {stats.map((s, i) => (
        <StatCard key={s.id} stat={s} on={selected === s.id} onClick={() => onSelect(s.id)} delay={i * 0.05} />
      ))}
    </div>
  );
}
