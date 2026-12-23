"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import { AlertCircle, Armchair, CalendarDays, GanttChart, PanelsLeftBottom, Plus, RefreshCw, Search } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { STAT_GRID } from "@/components/stat-card-style";
import { useDashboard } from "@/components/dashboard/dashboard-context";
import { useTables } from "@/components/tables/tables-store";
import { apiPatch } from "@/lib/api-client";
import { useReservations } from "./reservations-store";
import { BOOKING_STATUS } from "./book-ui";
import { Timeline, type Shift } from "./timeline";
import { BookingDialog } from "./booking-dialog";
import { NewBookingDialog, type BookingDialogRequest, type FormSeed } from "./booking-form";
import { ReservationStatCards } from "./reservation-stat-cards";
import { BookList } from "./book-list";
import { ReservationCalendar, type CalView } from "./calendar";
import { isActive, type Booking } from "@/lib/reservations-data";
import { cn } from "@/lib/utils";
import { SEARCH_FIELD, SEARCH_FIELD_ICON } from "@/lib/search-style";
import { ScreenHeading } from "@/components/screen-heading";

type Panel =
  | { kind: "none" }
  | { kind: "view"; id: string }
  | { kind: "new"; seed: FormSeed; key: number }
  | { kind: "edit"; booking: Booking; key: number };
type View = "book" | "timeline";

const STRIP_DAYS = 7;
const ADVANCE_BOOKING_DAYS = 365;
const SHIFTS: { id: Shift; label: string }[] = [
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "all", label: "All day" },
];
const SHIFT_LABEL: Record<Shift, string> = {
  lunch: "Lunch, 12 – 5 PM",
  dinner: "Dinner, 5 PM – 12 AM",
  all: "All day, 12 PM – 12 AM",
};

function Segmented<T extends string>({ value, options, onChange, label, id }: { value: T; options: { id: T; label: string; icon?: typeof Search }[]; onChange: (v: T) => void; label: string; id: string }) {
  return (
    <div className="inline-flex shrink-0 rounded-xl border bg-muted/40 p-1" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn("relative inline-flex h-8 items-center gap-1.5 rounded-[9px] px-3 text-[13.5px] font-medium whitespace-nowrap text-muted-foreground transition-colors", value === o.id && "text-foreground")}
        >
          {value === o.id && <motion.span layoutId={id} className="absolute inset-0 rounded-[9px] bg-background shadow-[0_1px_3px_rgba(28,25,23,0.12),0_0_0_1px_rgba(28,25,23,0.04)]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
          {o.icon && <o.icon className="relative size-4" />}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function ReservationsScreen() {
  const queryClient = useQueryClient();
  const { branch, now } = useDashboard();
  const { tables } = useTables();
  const { bookings, isLoading, isError, error, refetch } = useReservations();

  const [day, setDay] = useState(0);
  const [view, setView] = useState<View>("book");
  const [panel, setPanel] = useState<Panel>({ kind: "none" });
  const [calView, setCalView] = useState<CalView>("week");
  const [query, setQuery] = useState("");
  const nowMin = now ? now.getHours() * 60 + now.getMinutes() : null;
  const todayNow = day === 0 ? nowMin : null;
  const [chosenShift, setShift] = useState<Shift | null>(null);
  const shift: Shift = chosenShift ?? (todayNow !== null && todayNow < 16 * 60 ? "lunch" : "dinner");

  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable]") !== null;
      if (e.key === "/" && !typing) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const dateOf = (d: number) => (now ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + d) : null);
  const shortDay = (d: number) => (d === 0 ? "Today" : d === 1 ? "Tomorrow" : (dateOf(d)?.toLocaleDateString("en-GB", { weekday: "short" }) ?? ""));
  const longLabel = (d: number) => {
    const date = dateOf(d)?.toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    return d < 2 && d >= 0 && date ? `${shortDay(d)}, ${date}` : (date ?? shortDay(d));
  };
  const fullDate =
    dateOf(day)?.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "short",
    }) ?? "";

  const q = query.trim().toLowerCase();
  const ofDay = bookings.filter((b) => b.day === day && b.status !== "cancelled");
  const matches = (b: Booking) => !q || b.name.toLowerCase().includes(q) || b.phone.replace(/\s/g, "").includes(q.replace(/\s/g, "")) || b.table.toLowerCase() === q;
  const shown = ofDay.filter(matches);
  const weekShown = bookings.filter((b) => b.day >= 0 && b.day < ADVANCE_BOOKING_DAYS && matches(b));

  const week = Array.from({ length: STRIP_DAYS }, (_, d) => bookings.filter((b) => b.day === d && isActive(b)).reduce((a, b) => a + b.guests, 0));
  const weekTop = Math.max(1, ...week);

  const openNew = (seed: FormSeed) => setPanel({ kind: "new", seed, key: Date.now() });
  const openEdit = (booking: Booking) => setPanel({ kind: "edit", booking, key: Date.now() });
  const selected = panel.kind === "view" ? bookings.find((b) => b.id === panel.id) : undefined;

  const dialogRequest: BookingDialogRequest | null =
    panel.kind === "new"
      ? { mode: "create", seed: panel.seed, key: panel.key }
      : panel.kind === "edit"
        ? { mode: "edit", booking: panel.booking, key: panel.key }
        : null;

  const seat = async (b: Booking) => {
    try {
      await apiPatch(`/api/reservations/${encodeURIComponent(b.id)}`, { status: "arrived" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["reservations"] }),
        queryClient.invalidateQueries({ queryKey: ["tables"] }),
      ]);
      toast.success(`${b.name} seated at ${b.table}`);
    } catch (err) {
      toast.error("Could not seat guests", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    }
  };

  const timelineCard = (
    <div className="flex min-w-0 flex-col rounded-[22px] border bg-card shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 pt-4 pb-3">
        <h2 className="text-[17px] font-semibold tracking-[-0.02em]">Tables</h2>
        <span className="text-[12.5px] text-muted-foreground">· {SHIFT_LABEL[shift]}</span>
        <Segmented id="resv-shift" label="Shift" value={shift} options={SHIFTS} onChange={setShift} />
        <div className="ml-auto flex flex-wrap gap-3.5 text-xs text-muted-foreground">
          {(["booked", "confirmed", "arrived", "completed"] as const).map((st) => (
            <span key={st} className="flex items-center gap-1.5">
              <span className={cn("size-[9px] rounded-[3px]", BOOKING_STATUS[st].dot)} />
              {BOOKING_STATUS[st].label}
            </span>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto px-5 pb-4 [scrollbar-width:thin]">
        <Timeline
          tables={tables}
          bookings={shown}
          shift={shift}
          selectedId={selected?.id ?? null}
          nowMin={todayNow}
          onSelect={(id) => setPanel({ kind: "view", id })}
          onEmptySlot={(table, start) => {
            if (day === 0 && todayNow !== null && start < todayNow - 15) return toast.info("That slot has already passed.");
            openNew({ day, table, start });
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="h-[calc(100svh-4rem)] min-h-0 overflow-y-auto md:h-[calc(100svh-1.25rem)] md:pt-[5.5rem] md:scroll-pt-[5.5rem]">
      <div className="space-y-5 p-4 sm:p-6 md:px-px md:pt-px">
        <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-4">
          <ScreenHeading className="shrink-0" trail={[{ label: "Restaurant" }, { label: "Reservations" }]} title="Reservations" description={`${branch.name} · reservation book`} />

          <div className="order-last flex max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border bg-muted/40 p-[5px] [scrollbar-width:none] min-[1760px]:order-none" role="tablist" aria-label="Day">
            {Array.from({ length: STRIP_DAYS }, (_, d) => (
              <button
                key={d}
                role="tab"
                aria-selected={day === d}
                onClick={() => {
                  setDay(d);
                  setPanel({ kind: "none" });
                }}
                className={cn(
                  "w-[84px] shrink-0 rounded-xl px-2.5 pt-[7px] pb-2 text-left text-xs transition-[color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                  day === d ? "bg-foreground text-background/70 shadow-[0_6px_14px_-8px_rgba(28,25,23,0.6)]" : "text-muted-foreground hover:bg-background/70",
                )}
              >
                {shortDay(d)}
                <b className={cn("mt-px mb-1 block text-lg leading-tight font-semibold tracking-[-0.02em] tabular-nums", day === d ? "text-background" : "text-foreground")}>{dateOf(d)?.getDate() ?? "·"}</b>
                <span className={cn("block h-1 overflow-hidden rounded-full", day === d ? "bg-background/20" : "bg-muted-foreground/15")} title={`${week[d]} guests booked`}>
                  <span
                    className={cn("block h-full rounded-full", day === d ? "bg-brand" : "bg-muted-foreground/30")}
                    style={{
                      width: `${week[d] ? Math.max(8, (week[d] / weekTop) * 100) : 0}%`,
                    }}
                  />
                </span>
              </button>
            ))}
            {(day < 0 || day >= STRIP_DAYS) && (
              <span className="inline-flex h-[58px] shrink-0 flex-col justify-center rounded-xl bg-foreground px-3 text-left text-xs text-background/75 shadow-[0_6px_14px_-8px_rgba(28,25,23,0.6)]">
                <span className="flex items-center gap-1 font-medium">
                  <CalendarDays className="size-3" /> Selected
                </span>
                <b className="mt-0.5 text-[14px] font-semibold text-background tabular-nums">{longLabel(day)}</b>
              </span>
            )}
          </div>

          <div className="ml-auto flex flex-wrap items-center justify-end gap-2.5 sm:flex-nowrap">
            <label className="relative w-full sm:w-64">
              <Search className={`${SEARCH_FIELD_ICON}`} />
              <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find guest, phone or table" className={`${SEARCH_FIELD} h-10 pr-10`} />
              <kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded-md border bg-background px-1.5 text-[11px] font-medium text-muted-foreground">/</kbd>
            </label>
            <Segmented
              id="resv-view"
              label="View"
              value={view}
              onChange={setView}
              options={[
                { id: "book", label: "Book", icon: PanelsLeftBottom },
                { id: "timeline", label: "Timeline", icon: GanttChart },
              ]}
            />
            <Link href="/tables" className="inline-flex h-[42px] items-center gap-1.5 rounded-xl border px-3.5 text-[13.5px] font-medium text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:text-foreground active:scale-[0.97]">
              <Armchair className="size-4" />
              Floor
            </Link>
            <button
              type="button"
              onClick={() => openNew({ day })}
              className="inline-flex h-[42px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold whitespace-nowrap text-brand-foreground shadow-[0_8px_18px_-10px_var(--brand)] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.97]"
            >
              <Plus className="size-4" />
              New booking
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-5" aria-busy="true" aria-label="Loading reservations">
            <div className={STAT_GRID}>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-[140px] rounded-[23px]" />
              ))}
            </div>
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(380px,480px)_1fr]">
              <Skeleton className="h-[520px] rounded-[22px]" />
              <Skeleton className="h-[520px] rounded-[22px]" />
            </div>
          </div>
        ) : isError ? (
          <div className="grid place-items-center gap-3 rounded-[22px] border bg-card px-6 py-20 text-center">
            <span className="grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="size-6" />
            </span>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">Unable to load reservations</h2>
              <p className="max-w-sm text-sm text-muted-foreground">
                {error?.message || "Check your connection and try again. Bookings will appear once the server responds."}
              </p>
            </div>
            <button
              type="button"
              onClick={refetch}
              className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-foreground px-5 text-sm font-semibold text-background transition-[transform,opacity] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
            >
              <RefreshCw className="size-4" /> Retry
            </button>
          </div>
        ) : (
        <>
        <ReservationStatCards bookings={ofDay} today={day === 0} />

        {view === "book" ? (
          <div className={cn("grid items-start gap-5", calView === "month" ? "grid-cols-1" : "lg:grid-cols-[minmax(380px,480px)_1fr]")}>
            {calView !== "month" && (
              <BookList
                bookings={shown}
                nowMin={todayNow}
                title={day === 0 ? "Tonight's book" : `${shortDay(day)}'s book`}
                dateLabel={fullDate}
                selectedId={selected?.id ?? null}
                onSelect={(id) => setPanel({ kind: "view", id })}
                onSeat={(b) => void seat(b)}
                emptyText={q ? "No booking matches your search." : "No bookings for this day yet."}
              />
            )}
            <div className="min-w-0">
              <ReservationCalendar
                bookings={weekShown}
                now={now}
                nowMin={nowMin}
                day={day}
                days={STRIP_DAYS}
                view={calView}
                onView={setCalView}
                onDay={(d) => {
                  setDay(d);
                  setPanel({ kind: "none" });
                }}
                selectedId={selected?.id ?? null}
                onSelect={(id) => setPanel({ kind: "view", id })}
                onEmptySlot={(d, start, table) => {
                  if (d === 0 && nowMin !== null && start < nowMin - 15) return toast.info("That slot has already passed.");
                  openNew({ day: d, start, table });
                }}
                onNew={(d) => openNew({ day: d })}
              />
            </div>
          </div>
        ) : (
          timelineCard
        )}
        </>
        )}
      </div>

      <BookingDialog
        booking={selected}
        dayLabel={selected ? longLabel(selected.day) : ""}
        onEdit={openEdit}
        onClose={() => setPanel({ kind: "none" })}
      />

      <NewBookingDialog
        request={dialogRequest}
        days={ADVANCE_BOOKING_DAYS}
        today={dateOf(0)}
        dayLabel={longLabel}
        nowMin={nowMin}
        onDone={(id, targetDay) => {
          setDay(targetDay);
          setPanel({ kind: "view", id });
        }}
        onClose={() => setPanel({ kind: "none" })}
      />
    </div>
  );
}
