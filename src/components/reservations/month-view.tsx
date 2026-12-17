"use client";

import { Plus } from "lucide-react";
import { fmtMin, type Booking, type BookingStatus } from "@/lib/reservations-data";
import { cn } from "@/lib/utils";

/* Month at a glance (Tock-style): each day shows its guests, how full it is and its first bookings; the chosen day opens on the right. */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DINNER_FROM = 17 * 60;

/** Flat fills, same language as the timeline: orange = confirmed, dashed = still to confirm, grey = at the table, pale = over. */
const CHIP: Record<BookingStatus, string> = {
  confirmed: "border-l-[3px] border-brand bg-brand-soft text-[#7c2d12] dark:text-[#f6c3a8]",
  booked: "border-[1.5px] border-dashed border-brand/55 bg-card text-[#9a3412] dark:text-[#f0a983]",
  arrived: "border-l-[3px] border-muted-foreground bg-muted text-foreground",
  completed: "bg-muted/60 text-muted-foreground",
  "no-show": "bg-muted/60 text-muted-foreground line-through",
  cancelled: "bg-muted/60 text-muted-foreground line-through",
};

/** Status in words, coloured ink only. */
function statusWord(b: Booking): { label: string; className: string } {
  switch (b.status) {
    case "arrived":
      return { label: "Seated", className: "text-foreground" };
    case "confirmed":
      return { label: "Confirmed", className: "text-success" };
    case "booked":
      return b.deposit && !b.deposit.paid
        ? { label: "Deposit due", className: "text-brand" }
        : {
            label: "Not confirmed",
            className: "text-[#b45309] dark:text-[#f0b45c]",
          };
    case "completed":
      return { label: "Finished", className: "text-muted-foreground" };
    case "no-show":
      return { label: "No-show", className: "text-destructive" };
    case "cancelled":
      return { label: "Cancelled", className: "text-muted-foreground" };
  }
}

const isLive = (b: Booking) => b.status !== "no-show" && b.status !== "cancelled";
const guestsOf = (list: Booking[]) => list.filter(isLive).reduce((a, b) => a + b.guests, 0);
const shortTime = (m: number) => fmtMin(m).replace(/ [AP]M$/, "");

function Chip({ b }: { b: Booking }) {
  return (
    <span className={cn("block truncate rounded-[6px] px-1.5 py-[2px] text-[11.5px] leading-4", CHIP[b.status])}>
      <b className="font-semibold tabular-nums">{shortTime(b.start)}</b> {b.name}
    </span>
  );
}

interface Props {
  month: { date: Date; offset: number; inMonth: boolean }[];
  /** how many days ahead the book reaches */
  days: number;
  /** chosen day (offset from today) */
  day: number;
  seats: number;
  ofDay: (d: number) => Booking[];
  dayLabel: (d: number) => string;
  shortLabel: (d: number) => string;
  onDay: (d: number) => void;
  onSelect: (id: string) => void;
  onNew: (d: number) => void;
}

export function MonthView({ month, days, day, seats, ofDay, dayLabel, shortLabel, onDay, onSelect, onNew }: Props) {
  const rows = Math.max(5, month.length / 7);
  return (
    <div className="flex min-w-0 flex-col lg:flex-row">
      <div className="min-w-0 flex-1">
        <div className="grid grid-cols-7 border-b border-border/60">
          {WEEKDAYS.map((d) => (
            <span key={d} className="py-2.5 pl-3 text-[11.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
              <span className="sm:hidden">{d.slice(0, 1)}</span>
              <span className="max-sm:hidden">{d}</span>
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7" style={{ gridTemplateRows: `repeat(${rows}, minmax(112px, auto))` }}>
          {month.map(({ date, offset, inMonth }, i) => {
            const inBook = offset >= 0 && offset < days;
            const past = offset < 0;
            const today = offset === 0;
            const picked = inBook && offset === day;
            const list = inBook ? [...ofDay(offset)].sort((a, b) => a.start - b.start) : [];
            const guests = guestsOf(list);
            // today leads with what is still ahead
            const ahead = today ? list.filter((b) => b.status === "booked" || b.status === "confirmed" || b.status === "arrived") : list;
            const show = (ahead.length ? ahead : list).slice(0, 2);
            const label = date.toLocaleDateString("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
            });
            return (
              <button
                key={date.toISOString()}
                type="button"
                disabled={!inBook}
                onClick={() => onDay(offset)}
                aria-pressed={picked}
                aria-label={`${label}${today ? ", today" : ""}${inBook ? `: ${list.length} bookings, ${guests} guests` : ""}`}
                className={cn(
                  "relative flex min-w-0 flex-col gap-1 border-b border-border/60 px-1.5 pt-1.5 pb-2 text-left transition-colors sm:px-2",
                  i % 7 !== 0 && "border-l",
                  inBook && "hover:bg-muted/40",
                  today && "bg-brand/[0.04] hover:bg-brand/[0.06]",
                  picked && "z-[1] outline outline-[1.5px] -outline-offset-1 outline-brand",
                )}
              >
                <span className="flex items-center justify-between gap-1">
                  <span
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold tabular-nums",
                      today && "bg-brand text-brand-foreground",
                      !today && (!inMonth || past) && "text-muted-foreground/45",
                      !today && inMonth && !past && !inBook && "text-foreground/80",
                    )}
                  >
                    {date.getDate()}
                  </span>
                  {guests > 0 && <span className="truncate text-[11.5px] text-muted-foreground tabular-nums max-sm:hidden">{guests} guests</span>}
                </span>
                {guests > 0 && (
                  <span className="block h-1 overflow-hidden rounded-full bg-muted" title={`${guests} of ${seats} seats booked`}>
                    <span
                      className="block h-full rounded-full bg-brand"
                      style={{
                        width: `${Math.min(100, (guests / seats) * 100)}%`,
                      }}
                    />
                  </span>
                )}
                <span className="mt-0.5 flex min-w-0 flex-col gap-1 max-sm:hidden">
                  {show.map((b) => (
                    <Chip key={b.id} b={b} />
                  ))}
                  {list.length > show.length && <span className="px-1 text-[11.5px] font-medium text-muted-foreground">+{list.length - show.length} more</span>}
                </span>
                {list.length > 0 && <span className="mt-auto text-[11px] font-semibold text-muted-foreground tabular-nums sm:hidden">{guests}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <DayPanel day={day} list={ofDay(day)} seats={seats} label={dayLabel(day)} shortDate={shortLabel(day)} onSelect={onSelect} onNew={() => onNew(day)} />
    </div>
  );
}

function Group({ title, list, onSelect }: { title: string; list: Booking[]; onSelect: (id: string) => void }) {
  if (!list.length) return null;
  return (
    <div className="mt-4">
      <p className="text-[12px] font-semibold text-muted-foreground">
        {title}{" "}
        <span className="ml-1 font-normal text-muted-foreground/70 tabular-nums">
          {list.length} · {guestsOf(list)} guests
        </span>
      </p>
      <div className="mt-1">
        {list.map((b) => {
          const s = statusWord(b);
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => onSelect(b.id)}
              className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg border-b border-border/50 px-2 py-2 text-left text-[12.5px] transition-colors last:border-b-0 hover:bg-muted/50"
            >
              <span className="w-[62px] shrink-0 font-semibold tabular-nums">{fmtMin(b.start)}</span>
              <span className={cn("min-w-0 flex-1 truncate", (b.status === "no-show" || b.status === "cancelled") && "text-muted-foreground line-through")}>{b.name}</span>
              <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">{b.guests}</span>
              <span className={cn("w-[86px] shrink-0 text-right font-medium", s.className)}>{s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function DayPanel({ day, list, seats, label, shortDate, onSelect, onNew }: { day: number; list: Booking[]; seats: number; label: string; shortDate: string; onSelect: (id: string) => void; onNew: () => void }) {
  const sorted = [...list].sort((a, b) => a.start - b.start);
  const guests = guestsOf(sorted);
  const live = sorted.filter(isLive).length;
  return (
    <aside className="flex shrink-0 flex-col border-t border-border/60 px-5 py-4 lg:w-[330px] lg:border-t-0 lg:border-l">
      <p className="text-[12px] font-medium text-brand">{day === 0 ? "Today" : day === 1 ? "Tomorrow" : "Selected day"}</p>
      <h3 className="text-[18px] leading-tight font-semibold tracking-[-0.02em]">{label}</h3>
      <p className="mt-0.5 text-[12.5px] text-muted-foreground tabular-nums">
        {live} {live === 1 ? "booking" : "bookings"} · {guests} guests
      </p>
      <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.min(100, (guests / seats) * 100)}%` }} />
      </span>
      <p className="mt-1.5 text-[12px] text-muted-foreground tabular-nums">
        {guests} of {seats} seats booked {day === 0 ? "today" : "this day"}
      </p>
      {sorted.length ? (
        <>
          <Group title="Dinner" list={sorted.filter((b) => b.start >= DINNER_FROM)} onSelect={onSelect} />
          <Group title="Lunch" list={sorted.filter((b) => b.start < DINNER_FROM)} onSelect={onSelect} />
        </>
      ) : (
        <p className="mt-6 text-[13px] text-muted-foreground">No bookings on this day yet.</p>
      )}
      <button type="button" onClick={onNew} className="mt-6 flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full border text-[13.5px] font-medium transition-colors hover:bg-muted lg:mt-auto">
        <Plus className="size-4" /> New booking on {shortDate}
      </button>
    </aside>
  );
}
