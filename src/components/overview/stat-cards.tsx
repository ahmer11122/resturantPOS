"use client";

import { useOverviewReport } from "@/hooks/use-reports-query";
import { fmt } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  STAT_BODY,
  STAT_CARD,
  STAT_FOOT,
  STAT_GRID,
  STAT_LABEL,
  STAT_VALUE,
} from "@/components/stat-card-style";
import { useKitchen } from "@/components/dashboard/kitchen-store";

/** Photos fade to white on their left edge, so they melt into the card. */
const PHOTO = {
  preparing: "/images/overview/preparing.webp",
  ready: "/images/overview/ready.webp",
  delivery: "/images/overview/delivery.webp",
  delivered: "/images/overview/delivered.webp",
};

function StatCard({
  value,
  label,
  hint,
  photo,
}: {
  value: number | null;
  label: string;
  hint: string;
  photo: string;
}) {
  const formatted =
    value === null ? "—" : value >= 1000 ? fmt(value) : String(value).padStart(2, "0");
  return (
    <div className={STAT_CARD}>
      <div className={STAT_BODY}>
        <span className={STAT_VALUE}>{formatted}</span>
        <span className={STAT_LABEL}>{label}</span>
        <span className={cn(STAT_FOOT, "text-[#78716c] dark:text-white/55")}>{hint}</span>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork, sized by the card */}
      <img
        src={photo}
        alt=""
        aria-hidden
        draggable={false}
        className="pointer-events-none absolute top-0 right-0 h-full w-auto max-w-[58%] object-cover object-right select-none [mask-image:linear-gradient(to_right,transparent,black_38%)]"
      />
    </div>
  );
}

/** Live Preparing, Ready to Serve, Out for Delivery and Delivered counts from SQLite. */
export function StatCards() {
  const overview = useOverviewReport();
  const { tickets } = useKitchen();

  const live = overview.data?.liveCounts;
  const foodTickets = tickets.filter((t) => t.kind !== "void_kot");
  const preparing =
    live?.preparing ??
    foodTickets.filter((t) => t.status === "new" || t.status === "preparing").length;
  const ready = live?.ready ?? foodTickets.filter((t) => t.status === "ready").length;
  const out = live ? live.out : null;
  const delivered = live ? live.delivered : null;

  return (
    <div className={STAT_GRID}>
      <StatCard value={preparing} label="Preparing" hint="Live KOT queue" photo={PHOTO.preparing} />
      <StatCard value={ready} label="Ready to Serve" hint="Waiting at pass" photo={PHOTO.ready} />
      <StatCard value={out} label="Out for Delivery" hint="Active deliveries" photo={PHOTO.delivery} />
      <StatCard value={delivered} label="Delivered" hint="Closed today" photo={PHOTO.delivered} />
    </div>
  );
}
