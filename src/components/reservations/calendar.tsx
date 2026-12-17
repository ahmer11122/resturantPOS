"use client";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { CalendarDays, ChevronLeft, ChevronRight, Users } from "lucide-react";
import { MonthView } from "./month-view";
import { useTables } from "@/components/tables/tables-store";
import { CLOSE_MIN, OPEN_MIN, SLOT_MIN, fmtMin, isActive, type Booking, type BookingStatus } from "@/lib/reservations-data";
import { BOOKING_STATUS, STATUS_ICON } from "./book-ui";
import { cn } from "@/lib/utils";

export type CalView = "day" | "week" | "month";

const HOUR_H = 60;
const GUTTER = 56;
const HOURS = Array.from({ length: (CLOSE_MIN - OPEN_MIN) / 60 }, (_, i) => OPEN_MIN + i * 60);
const BODY_H = HOURS.length * HOUR_H;
const top = (m: number) => ((m - OPEN_MIN) / 60) * HOUR_H;
const hourLabel = (m: number) => fmtMin(m).replace(":00", "");

interface Props {
  bookings: Booking[];
  now: Date | null;
  nowMin: number | null;
  day: number;
  /** how many days ahead the book reaches */
  days: number;
  view: CalView;
  onView: (v: CalView) => void;
  onDay: (d: number) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEmptySlot: (day: number, start: number, table?: string) => void;
  /** a new booking on a day, no time picked yet */
  onNew: (day: number) => void;
}

/** Puts overlapping bookings side by side (or cascaded), the way calendar apps do. */
function layout(list: Booking[]) {
  const sorted = [...list].sort((a, b) => a.start - b.start || b.duration - a.duration);
  const out = new Map<string, { lane: number; lanes: number }>();
  const clusters: { list: Booking[]; lanes: number }[] = [];
  let cluster: Booking[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    cluster.forEach((b) => (out.get(b.id)!.lanes = laneEnds.length));
    if (cluster.length) clusters.push({ list: cluster, lanes: laneEnds.length });
    cluster = [];
    laneEnds = [];
    clusterEnd = -1;
  };
  for (const b of sorted) {
    if (cluster.length && b.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((e) => e <= b.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = b.start + b.duration;
    out.set(b.id, { lane, lanes: 1 });
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, b.start + b.duration);
  }
  flush();
  return { pos: out, clusters };
}

/** Status words take the status colour inside the calendar. */
const STATUS_TEXT: Record<BookingStatus, string> = {
  booked: "text-info",
  confirmed: "text-brand",
  arrived: "text-success",
  completed: "text-muted-foreground",
  "no-show": "text-destructive",
  cancelled: "text-muted-foreground",
};
const STATUS_ORDER: BookingStatus[] = ["confirmed", "booked", "arrived", "completed", "no-show", "cancelled"];

/** A busy stretch in a narrow week column reads as one card: what state the bookings are in. Opens the day. */
function ClusterCard({ list, onOpen }: { list: Booking[]; onOpen: () => void }) {
  const start = Math.min(...list.map((b) => b.start));
  const end = Math.max(...list.map((b) => b.start + b.duration));
  const t = top(Math.max(OPEN_MIN, start)) + 1;
  const h = top(Math.min(CLOSE_MIN, end)) - t - 2;
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      aria-label={`${list.length} bookings from ${fmtMin(start)}: ${STATUS_ORDER.map((st) => [st, list.filter((b) => b.status === st).length] as const)
        .filter(([, n]) => n)
        .map(([st, n]) => `${n} ${BOOKING_STATUS[st].label}`)
        .join(", ")}. Open the day`}
      title={list.map((b) => `${fmtMin(b.start)} · ${b.name} · ${BOOKING_STATUS[b.status].label}`).join("\n")}
      className="absolute inset-x-[3px] z-[3] flex flex-col items-center justify-center gap-2 overflow-hidden rounded-xl bg-muted/60 py-2 pr-1.5 pl-[9px] text-center shadow-[inset_3px_0_0_var(--color-foreground),0_0_0_2px_var(--card)] ring-1 ring-border ring-inset transition-[box-shadow,transform] hover:-translate-y-px hover:shadow-[inset_3px_0_0_var(--color-foreground),0_0_0_2px_var(--card),0_12px_24px_-12px_rgba(28,25,23,0.5)]"
      style={{ top: t, height: h }}
    >
      <span className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase tabular-nums">{list.length} bookings</span>
      <span className="flex flex-col items-center gap-1">
        {STATUS_ORDER.map((st) => {
          const n = list.filter((b) => b.status === st).length;
          if (!n) return null;
          const Icon = STATUS_ICON[st];
          return (
            <span key={st} className={cn("flex items-center gap-1 rounded-full bg-background/90 px-1.5 py-1 text-[11px] leading-none font-semibold whitespace-nowrap shadow-[0_1px_2px_rgba(28,25,23,0.08)]", STATUS_TEXT[st])}>
              <Icon className="size-3" strokeWidth={2.4} />
              <span className="tabular-nums">{n}</span>
              {BOOKING_STATUS[st].label}
            </span>
          );
        })}
      </span>
      <span className="text-[10.5px] font-semibold text-muted-foreground">Open day →</span>
    </motion.button>
  );
}

/** A booking in the calendar shows its status only; the name and the rest open with a click. */
function EventCard({ b, style, selected, onSelect }: { b: Booking; style: React.CSSProperties; selected: boolean; onSelect: () => void }) {
  const s = BOOKING_STATUS[b.status];
  const Icon = STATUS_ICON[b.status];
  return (
    <motion.button
      type="button"
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      aria-label={`${s.label}: ${b.name}, ${b.guests} guests, ${fmtMin(b.start)}, table ${b.table}`}
      title={`${s.label} · ${b.name} · ${fmtMin(b.start)} · ${b.guests} guests · ${b.table}`}
      className={cn(
        "@container absolute z-[3] overflow-hidden rounded-xl py-1.5 pr-1.5 pl-[9px] shadow-[inset_3px_0_0_var(--bar),0_0_0_2px_var(--card)] ring-1 ring-inset transition-[box-shadow,transform] hover:z-[6] hover:-translate-y-px hover:shadow-[inset_3px_0_0_var(--bar),0_0_0_2px_var(--card),0_12px_24px_-12px_rgba(28,25,23,0.5)]",
        s.block,
        (b.status === "no-show" || b.status === "cancelled") && "border-[1.5px] border-dashed ring-0",
        b.status === "no-show" && "border-destructive/50",
        b.status === "cancelled" && "border-muted-foreground/30 opacity-80",
        selected && "z-[7] ring-2 ring-brand",
      )}
      style={style}
    >
      {/* the status sits dead centre: icon over word in narrow boxes, side by side once there is room */}
      <span className={cn("flex size-full flex-col items-center justify-center gap-1.5 text-center @[128px]:flex-row @[128px]:gap-2", STATUS_TEXT[b.status])}>
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-background/90 shadow-[0_1px_2px_rgba(28,25,23,0.1),0_0_0_1px_rgba(28,25,23,0.04)]">
          <Icon className="size-[15px]" strokeWidth={2.2} />
        </span>
        <span className="text-[12px] leading-none font-semibold tracking-[-0.01em] whitespace-nowrap">{s.label}</span>
      </span>
    </motion.button>
  );
}

/** Hours down the side, one column per day (week) or per floor (day), like any calendar app. */
function TimeGrid({
  columns,
  nowLine,
  shadeUntil,
  cascade,
  selectedId,
  onSelect,
  onEmpty,
}: {
  columns: {
    key: string;
    list: Booking[];
    today?: boolean;
    onEmpty?: (start: number) => void;
    onOpen?: () => void;
  }[];
  nowLine: number | null;
  shadeUntil: number | null;
  cascade?: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEmpty?: boolean;
}) {
  const [hover, setHover] = useState<{ key: string; start: number } | null>(null);
  const slotAt = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const m = OPEN_MIN + ((e.clientY - r.top) / HOUR_H) * 60;
    return Math.min(CLOSE_MIN - 120, Math.floor(m / SLOT_MIN) * SLOT_MIN);
  };
  return (
    <div className="relative flex" style={{ height: BODY_H }}>
      <div className="relative shrink-0" style={{ width: GUTTER }}>
        {HOURS.map((h, i) =>
          i === 0 ? null : (
            <span key={h} className="absolute right-3 -translate-y-1/2 text-[11px] font-medium whitespace-nowrap text-muted-foreground/80 tabular-nums" style={{ top: top(h) }}>
              {hourLabel(h)}
            </span>
          ),
        )}
      </div>
      <div className="relative flex flex-1 border-l">
        {/* hour and half-hour lines */}
        <div className="pointer-events-none absolute inset-0">
          {HOURS.map((h) => (
            <span key={h} className="absolute inset-x-0 border-t border-border/70" style={{ top: top(h) }} />
          ))}
          {HOURS.map((h) => (
            <span key={`h${h}`} className="absolute inset-x-0 border-t border-dashed border-border/40" style={{ top: top(h + 30) }} />
          ))}
        </div>
        {columns.map((c) => {
          const { pos, clusters } = layout(c.list);
          // in a narrow week column, three or more parties at once fold into one card
          const folded = cascade && c.onOpen ? clusters.filter((k) => k.lanes >= 3) : [];
          const hidden = new Set(folded.flatMap((k) => k.list.map((b) => b.id)));
          const ghost = hover?.key === c.key ? hover.start : null;
          const ghostFree = ghost !== null && !c.list.some((b) => isActive(b) && ghost < b.start + b.duration && b.start < ghost + SLOT_MIN) && (!c.today || shadeUntil === null || ghost >= shadeUntil - 15);
          return (
            <div
              key={c.key}
              className={cn("relative min-w-0 flex-1 border-r last:border-r-0", c.today && "bg-brand/[0.025]", c.onEmpty && "cursor-copy")}
              onMouseMove={(e) => {
                if (!c.onEmpty || e.target !== e.currentTarget) return setHover(null);
                const start = slotAt(e);
                if (hover?.key !== c.key || hover.start !== start) setHover({ key: c.key, start });
              }}
              onMouseLeave={() => setHover(null)}
              onClick={(e) => {
                if (!c.onEmpty || e.target !== e.currentTarget) return;
                c.onEmpty(slotAt(e));
              }}
            >
              {c.today && shadeUntil !== null && shadeUntil > OPEN_MIN && (
                <span
                  className="pointer-events-none absolute inset-x-0 top-0 bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--muted-foreground)_8%,transparent)_0_6px,transparent_6px_12px)]"
                  style={{ height: Math.min(BODY_H, top(shadeUntil)) }}
                />
              )}
              {ghost !== null && ghostFree && onEmpty && (
                <span
                  className="pointer-events-none absolute inset-x-1 z-[2] flex items-start rounded-[10px] border-[1.5px] border-dashed border-brand/40 bg-brand/[0.04] px-2 py-1 text-[11px] font-semibold whitespace-nowrap text-brand"
                  style={{ top: top(ghost) + 1, height: HOUR_H * 1.5 - 2 }}
                >
                  + {fmtMin(ghost)}
                </span>
              )}
              {folded.map((k) => (
                <ClusterCard key={k.list[0].id} list={k.list} onOpen={c.onOpen!} />
              ))}
              {c.list
                .filter((b) => !hidden.has(b.id))
                .map((b) => {
                  const p = pos.get(b.id)!;
                  const t = top(Math.max(OPEN_MIN, b.start)) + 1;
                  const h = Math.max(26, top(Math.min(CLOSE_MIN, b.start + b.duration)) - t - 2);
                  const style: React.CSSProperties = cascade
                    ? {
                        top: t,
                        height: h,
                        left: `calc(${p.lane} * 14px + 3px)`,
                        right: 3,
                        zIndex: 3 + p.lane,
                      }
                    : {
                        top: t,
                        height: h,
                        left: `calc(${(p.lane / p.lanes) * 100}% + 3px)`,
                        width: `calc(${100 / p.lanes}% - 6px)`,
                      };
                  return <EventCard key={b.id} b={b} style={style} selected={selectedId === b.id} onSelect={() => onSelect(b.id)} />;
                })}
            </div>
          );
        })}
        {nowLine !== null && nowLine > OPEN_MIN && nowLine < CLOSE_MIN && (
          <div className="pointer-events-none absolute inset-x-0 z-[8]" style={{ top: top(nowLine) }}>
            <span className="absolute inset-x-0 border-t-2 border-brand" />
            <span className="absolute -top-[5px] -left-[5px] size-2.5 rounded-full bg-brand" />
          </div>
        )}
      </div>
      {nowLine !== null && nowLine > OPEN_MIN && nowLine < CLOSE_MIN && (
        <span className="absolute z-[9] -translate-y-1/2 rounded-md bg-brand px-1 py-px text-[10px] font-bold whitespace-nowrap text-brand-foreground tabular-nums" style={{ top: top(nowLine), left: 2 }}>
          {fmtMin(nowLine).replace(" ", "")}
        </span>
      )}
    </div>
  );
}

export function ReservationCalendar({ bookings, now, nowMin, day, days, view, onView, onDay, selectedId, onSelect, onEmptySlot, onNew }: Props) {
  const { tables, areas } = useTables();
  const seats = Math.max(
    1,
    tables.reduce((a, t) => a + t.seats, 0),
  );
  const dateOf = (d: number) => (now ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + d) : null);
  const ofDay = (d: number) => bookings.filter((b) => b.day === d);
  const guests = (l: Booking[]) => l.filter((b) => b.status !== "no-show").reduce((a, b) => a + b.guests, 0);
  const fmt = (d: number, o: Intl.DateTimeFormatOptions) => dateOf(d)?.toLocaleDateString("en-GB", o) ?? "";

  // month view can step forward while the book still reaches into the next month
  const [monthShift, setMonthShift] = useState(0);
  const dayKey = now?.toDateString() ?? "";
  const lastBookDay = dateOf(days - 1);
  const maxShift = now && lastBookDay ? (lastBookDay.getFullYear() - now.getFullYear()) * 12 + lastBookDay.getMonth() - now.getMonth() : 0;
  const monthBase = now ? new Date(now.getFullYear(), now.getMonth() + monthShift, 1) : null;

  const title =
    view === "day"
      ? fmt(day, { weekday: "long", day: "numeric", month: "long" })
      : view === "week"
        ? `${fmt(0, { day: "numeric", month: "short" })} – ${fmt(days - 1, { day: "numeric", month: "short", year: "numeric" })}`
        : (monthBase?.toLocaleDateString("en-GB", {
            month: "long",
            year: "numeric",
          }) ?? "");

  // month grid: whole weeks (Mon–Sun) covering the shown month
  const month = useMemo(() => {
    if (!now) return [];
    const first = new Date(now.getFullYear(), now.getMonth() + monthShift, 1);
    const lead = (first.getDay() + 6) % 7;
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - lead);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const cells = Math.ceil((lead + last.getDate()) / 7) * 7;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return Array.from({ length: Math.max(cells, 35) }, (_, i) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return {
        date,
        offset: Math.round((date.getTime() - today) / 86400000),
        inMonth: date.getMonth() === first.getMonth(),
      };
    });
    // the grid only changes when the date or the shown month does, not every clock tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey, monthShift]);

  // day view: one column per table that has a booking, in floor order
  const dayTables = areas.flatMap((a) => tables.filter((t) => t.area === a.id)).filter((t) => ofDay(day).some((b) => b.table === t.no));
  const areaName = (id: string) => areas.find((a) => a.id === id)?.name ?? "";
  const step =
    view === "month"
      ? {
          prev: monthShift > 0,
          next: monthShift < maxShift,
          go: (n: number) => setMonthShift((s) => s + n),
        }
      : {
          prev: day > 0,
          next: day < days - 1,
          go: (n: number) => onDay(day + n),
        };

  return (
    <div className="flex min-w-0 flex-col rounded-[22px] border bg-card shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)]">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-5 py-3.5">
        <span className="grid size-9 place-items-center rounded-xl bg-brand-soft text-brand">
          <CalendarDays className="size-[18px]" />
        </span>
        <div className="mr-1">
          <h2 className="text-[17px] leading-tight font-semibold tracking-[-0.02em]">{title}</h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {view === "day"
              ? `${ofDay(day).filter((b) => b.status !== "no-show").length} bookings · ${guests(ofDay(day))} guests`
              : `${bookings.filter((b) => b.status !== "no-show").length} bookings · ${guests(bookings)} guests in the next ${days} days`}
          </p>
        </div>
        {view !== "week" && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={view === "month" ? "Previous month" : "Previous day"}
              disabled={!step.prev}
              onClick={() => step.go(-1)}
              className="grid size-8 place-items-center rounded-lg border transition-colors hover:bg-muted disabled:opacity-40"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              aria-label={view === "month" ? "Next month" : "Next day"}
              disabled={!step.next}
              onClick={() => step.go(1)}
              className="grid size-8 place-items-center rounded-lg border transition-colors hover:bg-muted disabled:opacity-40"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            onDay(0);
            setMonthShift(0);
          }}
          className={cn("h-8 rounded-lg border px-3 text-[13px] font-medium transition-colors hover:bg-muted", day === 0 && monthShift === 0 && "text-muted-foreground")}
        >
          Today
        </button>
        <div className="ml-auto inline-flex rounded-xl border bg-muted/40 p-1" role="tablist" aria-label="Calendar view">
          {(["day", "week", "month"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => onView(v)} className={cn("relative h-7 rounded-[8px] px-3 text-[13px] font-medium text-muted-foreground capitalize transition-colors", view === v && "text-foreground")}>
              {view === v && (
                <motion.span layoutId="cal-view" className="absolute inset-0 rounded-[8px] bg-background shadow-[0_1px_3px_rgba(28,25,23,0.12),0_0_0_1px_rgba(28,25,23,0.04)]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />
              )}
              <span className="relative">{v}</span>
            </button>
          ))}
        </div>
      </div>

      {view === "month" ? (
        <MonthView
          month={month}
          days={days}
          day={day}
          seats={seats}
          ofDay={ofDay}
          dayLabel={(d) => `${fmt(d, { weekday: "long" })}, ${fmt(d, { day: "numeric", month: "long" })}`}
          shortLabel={(d) => fmt(d, { day: "numeric", month: "short" })}
          onDay={onDay}
          onSelect={onSelect}
          onNew={onNew}
        />
      ) : (
        <div className="overflow-x-auto px-3 pb-3 [scrollbar-width:thin]">
          <div className="min-w-[680px]">
            {/* column heads */}
            <div className="sticky top-0 z-10 flex bg-card pt-3 pb-2">
              <div className="shrink-0" style={{ width: GUTTER }} />
              {view === "week" ? (
                Array.from({ length: days }, (_, d) => {
                  const list = ofDay(d);
                  return (
                    <button key={d} type="button" onClick={() => onDay(d)} className={cn("group flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 transition-colors hover:bg-muted/50", d === day && "bg-muted/60")}>
                      <span className={cn("text-[11px] font-semibold tracking-wider uppercase", d === 0 ? "text-brand" : "text-muted-foreground/80")}>{fmt(d, { weekday: "short" })}</span>
                      <span className={cn("grid size-8 place-items-center rounded-full text-[17px] font-semibold tabular-nums", d === 0 && "bg-brand text-brand-foreground")}>{dateOf(d)?.getDate()}</span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">{list.length ? `${list.filter((b) => b.status !== "no-show").length} · ${guests(list)} guests` : "free"}</span>
                    </button>
                  );
                })
              ) : dayTables.length === 0 ? (
                <p className="flex-1 py-3 text-center text-[13px] text-muted-foreground">No bookings on this day yet · click a time to add one</p>
              ) : (
                dayTables.map((t) => (
                  <div key={t.no} className="min-w-0 flex-1 px-1 py-1.5 text-center">
                    <p className="text-[15px] font-semibold">{t.no}</p>
                    <p className="flex items-center justify-center gap-1 truncate text-[11px] text-muted-foreground tabular-nums">
                      {areaName(t.area)} · <Users className="size-3" />
                      {t.seats}
                    </p>
                  </div>
                ))
              )}
            </div>
            <TimeGrid
              cascade={view === "week"}
              selectedId={selectedId}
              onSelect={onSelect}
              onEmpty
              nowLine={view === "day" ? (day === 0 ? nowMin : null) : null}
              shadeUntil={nowMin}
              columns={
                view === "week"
                  ? Array.from({ length: days }, (_, d) => ({
                      key: `d${d}`,
                      list: ofDay(d),
                      today: d === 0,
                      onEmpty: (start: number) => onEmptySlot(d, start),
                      onOpen: () => {
                        onDay(d);
                        onView("day");
                      },
                    }))
                  : dayTables.length === 0
                    ? [
                        {
                          key: "free",
                          list: [],
                          today: day === 0,
                          onEmpty: (start: number) => onEmptySlot(day, start),
                        },
                      ]
                    : dayTables.map((t) => ({
                        key: t.no,
                        list: ofDay(day).filter((b) => b.table === t.no),
                        today: day === 0,
                        onEmpty: (start: number) => onEmptySlot(day, start, t.no),
                      }))
              }
            />
            {view === "week" && nowMin !== null && <WeekNow nowMin={nowMin} days={days} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** In the week view the now line only crosses today's column, like Google Calendar. */
function WeekNow({ nowMin, days }: { nowMin: number; days: number }) {
  if (nowMin <= OPEN_MIN || nowMin >= CLOSE_MIN) return null;
  return (
    <div className="pointer-events-none relative -mt-px h-0">
      <div
        className="absolute z-[8] flex items-center"
        style={{
          top: -(BODY_H - top(nowMin)),
          left: GUTTER,
          width: `calc((100% - ${GUTTER}px) / ${days})`,
        }}
      >
        <span className="absolute -left-[5px] size-2.5 rounded-full bg-brand" />
        <span className="w-full border-t-2 border-brand" />
      </div>
      <span className="absolute z-[9] -translate-y-1/2 rounded-md bg-brand px-1 py-px text-[10px] font-bold whitespace-nowrap text-brand-foreground tabular-nums" style={{ top: -(BODY_H - top(nowMin)), left: 2 }}>
        {fmtMin(nowMin).replace(" ", "")}
      </span>
    </div>
  );
}
