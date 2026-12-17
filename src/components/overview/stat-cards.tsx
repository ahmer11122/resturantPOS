"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { STAT_BODY, STAT_CARD, STAT_FOOT, STAT_GRID, STAT_LABEL, STAT_VALUE, STAT_TONE } from "@/components/stat-card-style";
import { useOrderFlow } from "./order-pipeline";

/** Photos fade to white on their left edge, so they melt into the card. */
const PHOTO = {
  preparing: "/images/overview/preparing.webp",
  ready: "/images/overview/ready.webp",
  delivery: "/images/overview/delivery.webp",
  delivered: "/images/overview/delivered.webp",
};

function StatCard({ value, label, change, photo, delay, zoom = 1 }: { value: number; label: string; change: number; photo: string; delay: number; zoom?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay, duration: 0.35 }}
      className={STAT_CARD}
    >
      {/* number + label read as one group; the change sits on the bottom padding line */}
      <div className={STAT_BODY}>
        <span className={STAT_VALUE}>{String(value).padStart(2, "0")}</span>
        <span className={STAT_LABEL}>{label}</span>
        <span className={cn(STAT_FOOT, change >= 0 ? STAT_TONE.good : STAT_TONE.bad)}>
          {change >= 0 ? "+" : "−"}
          {Math.abs(change).toFixed(1)}%
        </span>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
      <img
        src={photo}
        alt=""
        aria-hidden
        draggable={false}
        style={zoom !== 1 ? { transform: `scale(${zoom})`, transformOrigin: "bottom right" } : undefined}
        className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[58%] object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_38%)]"
      />
    </motion.div>
  );
}

/** Preparing, Ready to Serve, Out for Delivery and Delivered, straight from the live order flow. */
export function StatCards() {
  const { counts } = useOrderFlow();
  return (
    <div className={STAT_GRID}>
      <StatCard value={counts.new + counts.preparing} label="Preparing" change={10.5} photo={PHOTO.preparing} delay={0} />
      <StatCard value={counts.ready} label="Ready to Serve" change={6.4} photo={PHOTO.ready} delay={0.05} />
      <StatCard value={counts.out} label="Out for Delivery" change={8.2} photo={PHOTO.delivery} delay={0.1} />
      <StatCard value={counts.delivered} label="Delivered" change={28.1} photo={PHOTO.delivered} delay={0.15} />
    </div>
  );
}
