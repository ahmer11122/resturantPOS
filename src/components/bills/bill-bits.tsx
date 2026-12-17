"use client";

import { Bike, ShoppingBag, UtensilsCrossed } from "lucide-react";
import type { ServiceType } from "@/lib/pos-data";
import { cn } from "@/lib/utils";
import type { BillView } from "./bills-store";

export const TYPE_ICON: Record<ServiceType, typeof Bike> = { "dine-in": UtensilsCrossed, takeaway: ShoppingBag, delivery: Bike };

/** "Table T7 · 8 guests", "Takeaway · Hamza", "Delivery · Foodpanda · Rida" */
export function whereOf(b: Pick<BillView, "type" | "table" | "guests" | "customer">) {
  if (b.type === "dine-in") return `Table ${b.table ?? "—"}${b.guests ? ` · ${b.guests} guest${b.guests === 1 ? "" : "s"}` : ""}`;
  return `${b.type === "takeaway" ? "Takeaway" : "Delivery"} · ${b.customer ?? "Walk-in"}`;
}

/** The bill's name without the head count: "Table T7", "Takeaway · Hamza". */
export function titleOf(b: Pick<BillView, "type" | "table" | "customer">) {
  if (b.type === "dine-in") return `Table ${b.table ?? "—"}`;
  return `${b.type === "takeaway" ? "Takeaway" : "Delivery"} · ${b.customer ?? "Walk-in"}`;
}

/** "45 min", "1 h 18 m" */
export const shortDuration = (mins: number) => (mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} m`);

/** How long a table has sat: green while fresh, amber past 55 min, red past 75. */
export const timeTone = (mins: number) =>
  mins >= 75 ? "text-[#dc2626] dark:text-[#f87171]" : mins >= 55 ? "text-[#d97706] dark:text-[#fbbf24]" : "text-[#16a34a] dark:text-[#4ade80]";

const TILE_TINT: Record<ServiceType, string> = {
  "dine-in": "bg-[#f4f1ee] text-foreground dark:bg-white/[0.08]",
  takeaway: "bg-[#e8f1ff] text-[#1d4ed8] dark:bg-[#2563eb]/15 dark:text-[#93b4fd]",
  delivery: "bg-[#ffe8f0] text-[#c2255c] dark:bg-[#d6336c]/15 dark:text-[#f9a8c9]",
};

/** Square badge for a bill: the table number for dine-in, an icon for takeaway and delivery. */
export function BillTile({ bill, className, inverted }: { bill: Pick<BillView, "type" | "table">; className?: string; inverted?: boolean }) {
  const Icon = TYPE_ICON[bill.type];
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center font-semibold tracking-[-0.02em] tabular-nums",
        inverted ? "bg-foreground text-background" : TILE_TINT[bill.type],
        className,
      )}
    >
      {bill.type === "dine-in" && bill.table ? bill.table : <Icon className="size-[45%]" strokeWidth={1.9} />}
    </span>
  );
}

const CHIP: Record<string, { label: string; dot: string; cls: string }> = {
  open: { label: "Open", dot: "bg-[#2563eb]", cls: "bg-[#eff4ff] text-[#1d4ed8] dark:bg-[#2563eb]/15 dark:text-[#93b4fd]" },
  asked: { label: "Bill asked", dot: "bg-[#d97706]", cls: "bg-[#fef5e7] text-[#b45309] dark:bg-[#d97706]/15 dark:text-[#fcd34d]" },
  paid: { label: "Paid", dot: "bg-[#16a34a]", cls: "bg-[#ecfdf3] text-[#15803d] dark:bg-[#16a34a]/15 dark:text-[#86efac]" },
  "part-refunded": { label: "Part refund", dot: "bg-[#7c3aed]", cls: "bg-[#f5f1ff] text-[#6d28d9] dark:bg-[#7c3aed]/15 dark:text-[#c4b5fd]" },
  refunded: { label: "Refunded", dot: "bg-[#7c3aed]", cls: "bg-[#f5f1ff] text-[#6d28d9] dark:bg-[#7c3aed]/15 dark:text-[#c4b5fd]" },
  voided: { label: "Void", dot: "bg-[#a1a1aa]", cls: "bg-[#f4f4f5] text-[#71717a] dark:bg-white/10 dark:text-white/60" },
};

export const chipKey = (b: Pick<BillView, "state" | "billRequested">) => (b.state === "open" && b.billRequested ? "asked" : b.state);

export function StateChip({ bill, className }: { bill: Pick<BillView, "state" | "billRequested">; className?: string }) {
  const c = CHIP[chipKey(bill)];
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium", c.cls, className)}>
      <span className={cn("size-1.5 rounded-full", c.dot)} />
      {c.label}
    </span>
  );
}
