"use client";

import { useState } from "react";
import { Popover } from "radix-ui";
import { Calendar, CalendarRange, ChevronDown } from "lucide-react";
import { dayStartOf, type DayRange, type Period, type PeriodId } from "@/lib/expenses-data";
import { cn } from "@/lib/utils";
import { OUTLINE, POPOVER, PRIMARY } from "./expense-bits";

const DAY = 86_400_000;
const iso = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const DATE =
  "h-11 w-full rounded-xl border border-[#e7e2dd] bg-white px-3 text-[13.5px] outline-none transition-[border-color,box-shadow] focus:border-[#ea580c] focus:shadow-[0_0_0_4px_rgba(234,88,12,0.12)] dark:border-white/10 dark:bg-white/[0.04]";

/** Quick ranges that end today. */
const QUICK: { label: string; days?: number; months?: number }[] = [
  { label: "Today", days: 1 },
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "Last 6 months", months: 6 },
  { label: "Last 12 months", months: 12 },
];

/**
 * The period pill of the Expenses screens. It opens a panel with the ready picks (today, this month,
 * this year ...) and, below them, a From and To date for any range, within a year or from one year to another.
 */
export function PeriodMenu({ period, now, onSelect }: { period: Period; now: number; onSelect: (id: PeriodId, range?: DayRange) => void }) {
  const [open, setOpen] = useState(false);
  const today = iso(now);
  // the dates start from the range in use, or from the first of this month
  const [from, setFrom] = useState(() => (period.id === "custom" ? iso(period.from) : iso(new Date(now).setDate(1))));
  const [to, setTo] = useState(() => (period.id === "custom" ? iso(period.to - DAY) : today));

  const valid = !!from && !!to && from <= to;
  const days = valid ? Math.round((dayStartOf(to) - dayStartOf(from)) / DAY) + 1 : 0;
  const apply = (range: DayRange) => {
    setFrom(range.from);
    setTo(range.to);
    onSelect("custom", range);
    setOpen(false);
  };
  const quick = (q: (typeof QUICK)[number]) => {
    const end = new Date(now);
    const start = new Date(now);
    if (q.days) start.setDate(start.getDate() - (q.days - 1));
    else start.setMonth(start.getMonth() - (q.months ?? 0));
    apply({ from: iso(start.getTime()), to: iso(end.getTime()) });
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        // reopening shows the dates in use
        if (o && period.id === "custom") {
          setFrom(iso(period.from));
          setTo(iso(period.to - DAY));
        }
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" className={OUTLINE} aria-label="Period">
          {period.id === "custom" ? <CalendarRange className="size-[15px] text-[#ea580c]" /> : <Calendar className="size-[15px] text-muted-foreground" />}
          {period.label}
          <span className="font-medium text-muted-foreground">· {period.span}</span>
          <ChevronDown className="size-4 text-muted-foreground" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} className={cn(POPOVER, "w-[min(340px,calc(100vw-1.5rem))] p-0")}>
          <div className="max-h-[min(640px,calc(100dvh-6rem))] overflow-y-auto p-1.5">
            <div className="px-1.5 pt-2 pb-2">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="range-from" className="mb-1.5 block text-[12px] font-medium text-muted-foreground">
                    From
                  </label>
                  <input id="range-from" type="date" value={from} max={to || today} onChange={(ev) => setFrom(ev.target.value)} className={DATE} />
                </div>
                <div>
                  <label htmlFor="range-to" className="mb-1.5 block text-[12px] font-medium text-muted-foreground">
                    To
                  </label>
                  <input id="range-to" type="date" value={to} min={from || undefined} max={today} onChange={(ev) => setTo(ev.target.value)} className={DATE} />
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {QUICK.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => quick(q)}
                    className="h-7 rounded-full border border-[#ece8e4] bg-[#faf8f5] px-2.5 text-[12px] text-[#44403c] transition-colors hover:border-[#f26b2a]/40 hover:bg-[#fff4ed] hover:text-[#9a3412] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75"
                  >
                    {q.label}
                  </button>
                ))}
              </div>

              <div className="mt-3.5 flex items-center gap-3">
                <p className={cn("min-w-0 flex-1 text-[12.5px]", valid ? "text-muted-foreground" : "text-[#b91c1c] dark:text-[#fca5a5]")}>
                  {valid ? `${days.toLocaleString("en-PK")} ${days === 1 ? "day" : "days"} selected` : "Pick a start date that is not after the end date."}
                </p>
                <button type="button" disabled={!valid} onClick={() => apply({ from, to })} className={cn(PRIMARY, "h-10 px-4 text-[13.5px]")}>
                  Apply
                </button>
              </div>
            </div>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
