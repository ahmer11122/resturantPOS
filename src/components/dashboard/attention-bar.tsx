"use client";

import { AnimatePresence, motion } from "motion/react";
import { AlarmClock, CalendarClock, CircleCheck, Hourglass, PackageX, Receipt, type LucideIcon } from "lucide-react";
import { useKitchen } from "./kitchen-store";
import { lowStock } from "@/lib/pos-data";
import { useReservations } from "@/components/reservations/reservations-store";
import { isActive } from "@/lib/reservations-data";
import { useTables } from "@/components/tables/tables-store";
import { cn } from "@/lib/utils";
import { useSettings } from "@/lib/use-settings";

type Tone = "critical" | "warning" | "info";
const toneClass: Record<Tone, string> = {
  critical: "bg-destructive/10 text-destructive",
  warning: "bg-warning/12 text-warning-foreground",
  info: "bg-info/10 text-info",
};

export function AttentionBar() {
  const { lateTickets } = useKitchen();
  const { tables } = useTables();
  const { bookings } = useReservations();
  const cfg = useSettings();

  const items: { key: string; tone: Tone; icon: LucideIcon; text: string }[] = [
    ...lateTickets.map((t) => ({ key: t.id, tone: "critical" as const, icon: AlarmClock, text: `Order ${t.id} late · ${Math.floor(t.timerSec / 60)}m` })),
    ...tables
      .filter((t) => t.status === "billing" && (t.mins ?? 0) > 60)
      .map((t) => ({ key: t.no, tone: "warning" as const, icon: Receipt, text: `${t.no} waiting for bill · ${t.mins}m` })),
    // Settings › Tables › turn time target
    ...tables
      .filter((t) => t.status === "occupied" && (t.mins ?? 0) > cfg.turnTarget)
      .map((t) => ({ key: `turn-${t.no}`, tone: "info" as const, icon: Hourglass, text: `${t.no} seated ${t.mins}m · target ${cfg.turnTarget}m` })),
    // Settings › Notifications › low stock (in-app)
    ...lowStock
      .filter(() => cfg.notify.stock.includes("app"))
      .filter((s) => s.have <= s.reorder * 0.5)
      .map((s) => ({ key: s.name, tone: "critical" as const, icon: PackageX, text: `${s.name} · ${s.have} ${s.unit} left` })),
    ...bookings
      .filter((b) => cfg.notify.reservations.includes("app") && b.day === 0 && isActive(b) && b.deposit && !b.deposit.paid)
      .map((b) => ({ key: b.id, tone: "info" as const, icon: CalendarClock, text: `${b.name} · deposit pending` })),
  ];

  return (
    <div className="flex flex-col gap-3 rounded-3xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:gap-5 sm:rounded-full sm:py-2.5 sm:pl-6">
      <p className="flex shrink-0 items-center gap-2 text-sm font-semibold">
        <span className="relative flex size-2">
          {items.length > 0 && <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-60" />}
          <span className={cn("relative inline-flex size-2 rounded-full", items.length ? "bg-brand" : "bg-success")} />
        </span>
        Needs attention
        {items.length > 0 && <span className="text-muted-foreground tabular-nums">{items.length}</span>}
      </p>
      <div className="-mx-1 flex min-w-0 gap-2 overflow-x-auto px-1 [scrollbar-width:none]">
        <AnimatePresence initial={false} mode="popLayout">
          {items.length === 0 ? (
            <motion.span key="clear" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 text-sm text-success">
              <CircleCheck className="size-4" /> All clear. Nothing is waiting for you.
            </motion.span>
          ) : (
            items.map((it) => (
              <motion.button
                layout
                key={it.key}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap", toneClass[it.tone])}
              >
                <it.icon className="size-3.5" />
                {it.text}
              </motion.button>
            ))
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
