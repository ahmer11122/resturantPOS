"use client";

import { useState } from "react";
import { Popover } from "radix-ui";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY_MS = 86_400_000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** whole days from `from` to `to` (both at midnight; rounding absorbs daylight-saving shifts) */
const daysBetween = (from: Date, to: Date) => Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS);

interface Props {
  /** chosen day, as days from today */
  value: number;
  /** how many days ahead can be booked (today included) */
  days: number;
  /** today's date; until the clock is known the picker uses the browser's date */
  today: Date | null;
  label: string;
  onChange: (day: number) => void;
}

/** The booking date: a field that opens a month calendar. Only the bookable days can be picked. */
export function DatePicker({ value, days, today: todayProp, label, onChange }: Props) {
  const today = startOfDay(todayProp ?? new Date());
  const chosen = new Date(today.getFullYear(), today.getMonth(), today.getDate() + value);
  const lastDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days - 1);

  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date(chosen.getFullYear(), chosen.getMonth(), 1));

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const inMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + inMonth) / 7) * 7 }, (_, i) => {
    const n = i - lead + 1;
    return n >= 1 && n <= inMonth ? new Date(month.getFullYear(), month.getMonth(), n) : null;
  });
  const canPrev = month > new Date(today.getFullYear(), today.getMonth(), 1);
  const canNext = new Date(month.getFullYear(), month.getMonth() + 1, 1) <= lastDay;
  const shift = (by: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + by, 1));

  const pick = (day: number) => {
    onChange(day);
    setOpen(false);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setMonth(new Date(chosen.getFullYear(), chosen.getMonth(), 1));
      }}
    >
      <Popover.Trigger
        aria-label={`Date, ${label}`}
        className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-input bg-transparent px-3 text-left text-[14px] transition-colors outline-none hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=open]:border-foreground/40 dark:bg-input/30"
      >
        <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate">{label}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          collisionPadding={16}
          className="z-[60] w-[max(var(--radix-popover-trigger-width),300px)] rounded-[16px] border bg-popover p-4 text-popover-foreground shadow-[0_18px_44px_-18px_rgba(28,25,23,0.35)] outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <div className="flex items-center justify-between">
            <p className="text-[15px] font-semibold tracking-[-0.01em]">{month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</p>
            <div className="flex gap-1.5">
              <button type="button" onClick={() => shift(-1)} disabled={!canPrev} aria-label="Previous month" className="flex size-8 items-center justify-center rounded-[9px] border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35">
                <ChevronLeft className="size-4" />
              </button>
              <button type="button" onClick={() => shift(1)} disabled={!canNext} aria-label="Next month" className="flex size-8 items-center justify-center rounded-[9px] border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35">
                <ChevronRight className="size-4" />
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-7 gap-1" role="grid" aria-label={month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}>
            {WEEKDAYS.map((w) => (
              <span key={w} className="pb-1.5 text-center text-[11.5px] font-medium text-muted-foreground">
                {w}
              </span>
            ))}
            {cells.map((d, i) => {
              if (!d) return <span key={i} />;
              const off = daysBetween(today, d);
              const bookable = off >= 0 && off < days;
              const isChosen = off === value;
              const isToday = off === 0;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={!bookable}
                  onClick={() => pick(off)}
                  aria-pressed={isChosen}
                  aria-label={d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
                  className={cn(
                    "relative flex h-10 items-center justify-center rounded-[10px] text-[14px] tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand/50",
                    isChosen ? "bg-brand font-semibold text-brand-foreground" : bookable ? "font-medium text-foreground hover:bg-muted" : "text-muted-foreground/40",
                    isToday && !isChosen && "font-semibold text-brand",
                  )}
                >
                  {d.getDate()}
                  {isToday && <span className={cn("absolute bottom-1.5 size-1 rounded-full", isChosen ? "bg-brand-foreground" : "bg-brand")} />}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center gap-1.5 border-t pt-3">
            {[
              { l: "Today", d: 0 },
              { l: "Tomorrow", d: 1 },
            ].map((q) => (
              <button
                key={q.l}
                type="button"
                onClick={() => pick(q.d)}
                className={cn("h-8 rounded-[8px] border px-3 text-[12.5px] font-medium transition-colors", value === q.d ? "border-foreground/30 bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {q.l}
              </button>
            ))}
            <span className="ml-auto text-[12px] whitespace-nowrap text-muted-foreground">{days} days ahead</span>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
