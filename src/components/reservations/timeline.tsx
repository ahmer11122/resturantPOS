"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { Plus, Users, Wallet } from "lucide-react";
import { useTables, type LiveTable } from "@/components/tables/tables-store";
import { CLOSE_MIN, OPEN_MIN, SLOT_MIN, fmtMin, isActive, type Booking } from "@/lib/reservations-data";
import { BOOKING_STATUS, GuestAvatar, OCCASION_ICON } from "./book-ui";
import { cn } from "@/lib/utils";

export { BOOKING_STATUS, OCCASION_ICON } from "./book-ui";

export type Shift = "lunch" | "dinner" | "all";
/** The part of the day each shift shows, so the grid isn't mostly empty afternoon. */
export const SHIFT_WINDOW: Record<Shift, [number, number]> = { lunch: [OPEN_MIN, 17 * 60], dinner: [17 * 60, CLOSE_MIN], all: [OPEN_MIN, CLOSE_MIN] };

const LABEL_W = 104;
const GHOST_MIN = 90;

interface TimelineProps {
  tables: LiveTable[];
  bookings: Booking[];
  selectedId: string | null;
  nowMin: number | null;
  shift: Shift;
  onSelect: (id: string) => void;
  onEmptySlot: (table: string, start: number) => void;
}

/** Tables down the side, the shift across the top, fitted to the card's width. */
export function Timeline({ tables, bookings, selectedId, nowMin, shift, onSelect, onEmptySlot }: TimelineProps) {
  const { areas } = useTables();
  const [from, to] = SHIFT_WINDOW[shift];
  const span = to - from;
  const pct = (m: number) => ((m - from) / span) * 100;
  const hours = Array.from({ length: span / 60 + 1 }, (_, i) => from + i * 60);
  const [hover, setHover] = useState<{ table: string; start: number } | null>(null);
  const showNow = nowMin !== null && nowMin > from && nowMin < to;

  const slotAt = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const min = from + ((e.clientX - r.left) / r.width) * span;
    return Math.min(to - SLOT_MIN, Math.floor(min / SLOT_MIN) * SLOT_MIN);
  };
  const isFree = (table: string, start: number) =>
    !bookings.some((b) => b.table === table && isActive(b) && start < b.start + b.duration && b.start < start + SLOT_MIN) && (nowMin === null || start >= nowMin - 15);

  return (
    <div className="relative min-w-[640px] select-none">
      {/* hours */}
      <div className="grid h-9 border-b" style={{ gridTemplateColumns: `${LABEL_W}px 1fr` }}>
        <span className="self-end pb-2 text-[11px] font-semibold tracking-wider text-muted-foreground/70 uppercase">Table</span>
        <div className="relative">
          {hours.map((h, i) => (
            <span
              key={h}
              className={cn("absolute bottom-2 text-xs font-medium whitespace-nowrap text-muted-foreground tabular-nums", i === 0 ? "" : i === hours.length - 1 ? "-translate-x-full" : "-translate-x-1/2")}
              style={{ left: `${pct(h)}%` }}
            >
              {h === CLOSE_MIN ? "12 AM" : fmtMin(h).replace(":00", "")}
            </span>
          ))}
        </div>
      </div>

      <div className="relative">
        {/* hour lines, the part of tonight already gone, and now */}
        <div className="pointer-events-none absolute inset-y-0 right-0 z-[1]" style={{ left: LABEL_W }}>
          {hours.slice(1, -1).map((h) => (
            <span key={h} className="absolute inset-y-0 w-px bg-border/60" style={{ left: `${pct(h)}%` }} />
          ))}
          {nowMin !== null && nowMin > from && (
            <span
              className="absolute inset-y-0 left-0 bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--muted-foreground)_9%,transparent)_0_6px,transparent_6px_12px)]"
              style={{ width: `${Math.min(100, pct(nowMin))}%` }}
            />
          )}
        </div>

        {areas.map((area) => {
          const rows = tables.filter((t) => t.area === area.id);
          if (!rows.length) return null;
          const booked = rows.filter((t) => bookings.some((b) => b.table === t.no && isActive(b))).length;
          return (
            <div key={area.id}>
              <div className="flex h-8 items-center text-[11px] font-semibold tracking-wider text-muted-foreground/70 uppercase">
                {area.name}
                <span className="ml-auto text-xs font-normal tracking-normal text-muted-foreground normal-case tabular-nums">
                  {booked} of {rows.length} tables booked
                </span>
              </div>
              {rows.map((t) => {
                const mine = bookings.filter((b) => b.table === t.no && b.start < to && b.start + b.duration > from);
                const ghost = hover?.table === t.no && isFree(t.no, hover.start) ? hover.start : null;
                return (
                  <div key={t.no} className="grid h-[34px]" style={{ gridTemplateColumns: `${LABEL_W}px 1fr` }}>
                    <div className="flex items-center gap-2 text-[13px] font-semibold">
                      {t.no}
                      <span className="flex items-center gap-0.5 text-[11.5px] font-medium text-muted-foreground/70 tabular-nums">
                        <Users className="size-3" />
                        {t.seats}
                      </span>
                    </div>
                    <div
                      className="relative cursor-copy border-t border-dashed"
                      onMouseMove={(e) => {
                        if (e.target !== e.currentTarget) return setHover(null);
                        const start = slotAt(e);
                        if (hover?.table !== t.no || hover.start !== start) setHover({ table: t.no, start });
                      }}
                      onMouseLeave={() => setHover(null)}
                      onClick={(e) => {
                        if (e.target !== e.currentTarget) return;
                        onEmptySlot(t.no, slotAt(e));
                      }}
                      title={`New booking on ${t.no}`}
                    >
                      {ghost !== null && (
                        <span
                          className="pointer-events-none absolute inset-y-[3px] z-[2] flex items-center gap-1.5 overflow-hidden rounded-[9px] border-[1.5px] border-dashed border-muted-foreground/30 bg-background px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground"
                          style={{ left: `${pct(ghost)}%`, width: `${((Math.min(to, ghost + GHOST_MIN) - ghost) / span) * 100}%` }}
                        >
                          <Plus className="size-3.5 shrink-0" />
                          Book {t.no} · {fmtMin(ghost)}
                        </span>
                      )}
                      {mine.map((b) => {
                        const s = BOOKING_STATUS[b.status];
                        const Icon = b.occasion ? OCCASION_ICON[b.occasion] : undefined;
                        const left = pct(Math.max(from, b.start));
                        const width = pct(Math.min(to, b.start + b.duration)) - left;
                        return (
                          <motion.button
                            key={b.id}
                            layout
                            initial={{ opacity: 0, scaleX: 0.92 }}
                            animate={{ opacity: 1, scaleX: 1 }}
                            transition={{ type: "spring", stiffness: 420, damping: 32 }}
                            onClick={() => onSelect(b.id)}
                            className={cn(
                              "absolute inset-y-[3px] z-[3] flex origin-left items-center gap-1.5 overflow-hidden rounded-[9px] pr-2 pl-1.5 text-left text-xs whitespace-nowrap shadow-[inset_3px_0_0_var(--bar)] ring-1 ring-inset transition-shadow hover:shadow-[inset_3px_0_0_var(--bar),0_6px_14px_-8px_rgba(28,25,23,0.45)]",
                              s.block,
                              b.status === "no-show" && "border-[1.5px] border-dashed border-destructive/50 ring-0",
                              selectedId === b.id && "ring-2 ring-brand",
                            )}
                            style={{ left: `${left}%`, width: `calc(${width}% - 2px)` }}
                            aria-label={`${b.name}, ${b.guests} guests, ${fmtMin(b.start)}, ${s.label}`}
                          >
                            <GuestAvatar booking={b} className="size-5 text-[9px]" />
                            <span className={cn("min-w-0 truncate font-semibold", b.status === "no-show" && "line-through")}>{b.name}</span>
                            <span className="min-w-0 shrink-[4] truncate opacity-70 tabular-nums">
                              {b.guests} · {fmtMin(b.start)}
                            </span>
                            {Icon && <Icon className="size-3 shrink-0 opacity-80" />}
                            {b.deposit && !b.deposit.paid && isActive(b) && <Wallet className="size-3 shrink-0 text-destructive" />}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {showNow && nowMin !== null && (
        <div className="pointer-events-none absolute top-[26px] bottom-0 z-[5] w-0.5 bg-brand" style={{ left: `calc(${LABEL_W}px + (100% - ${LABEL_W}px) * ${(nowMin - from) / span})` }}>
          <span className="absolute -top-px left-1/2 -translate-x-1/2 -translate-y-full rounded-md bg-brand px-1.5 py-px text-[11px] font-semibold whitespace-nowrap text-brand-foreground tabular-nums">{fmtMin(nowMin)}</span>
          <span className="absolute -top-px -left-[3px] size-2 rounded-full bg-brand" />
        </div>
      )}
    </div>
  );
}
