"use client";

import { useState } from "react";
import { Armchair, ChevronDown, Ellipsis, Globe, MessageCircle, StickyNote, Users, Wallet } from "lucide-react";
import { fmtMin, type Booking } from "@/lib/reservations-data";
import { BOOKING_STATUS, GuestAvatar, OCCASION_ICON, OCCASION_TAG, whatsappLink } from "./book-ui";
import { cn } from "@/lib/utils";

type Filter = "all" | "confirm" | "deposit" | "notes";

const FILTERS: { id: Filter; label: string; test: (b: Booking) => boolean; warn?: boolean }[] = [
  { id: "all", label: "All", test: () => true },
  { id: "confirm", label: "Pending", test: (b) => b.status === "booked" },
  { id: "deposit", label: "Deposit due", test: (b) => !!b.deposit && !b.deposit.paid, warn: true },
  { id: "notes", label: "With notes", test: (b) => !!b.note },
];

interface Props {
  bookings: Booking[];
  /** minutes since midnight when the book is today, otherwise null */
  nowMin: number | null;
  title: string;
  dateLabel: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSeat: (b: Booking) => void;
  emptyText: string;
}

function GroupHead({ children, guests, live }: { children: React.ReactNode; guests: number; live?: boolean }) {
  return (
    <div className="flex items-center gap-2 px-5 pt-3.5 pb-2 text-[11.5px] font-semibold tracking-wider text-muted-foreground/70 uppercase">
      {live ? (
        <span className="flex items-center gap-1.5 text-brand">
          <span className="size-[7px] rounded-full bg-brand shadow-[0_0_0_4px_color-mix(in_oklab,var(--brand)_15%,transparent)]" />
          {children}
        </span>
      ) : (
        children
      )}
      <span className="h-px flex-1 bg-border/70" />
      <span className="tabular-nums">{guests} guests</span>
    </div>
  );
}

function BookCard({ b, focus, actions, selected, onSelect, onSeat }: { b: Booking; focus?: boolean; actions?: boolean; selected: boolean; onSelect: () => void; onSeat: () => void }) {
  const [t, ap] = fmtMin(b.start).split(" ");
  const Icon = b.occasion ? OCCASION_ICON[b.occasion] : undefined;
  const s = BOOKING_STATUS[b.status];
  const status = s.label;
  const note = b.note && (b.note.length > 22 ? `${b.note.slice(0, 22).trim()}…` : b.note);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect())}
      className={cn(
        "mx-3 mb-1.5 grid cursor-pointer grid-cols-[52px_40px_1fr_auto] items-center gap-x-3 rounded-2xl px-3 py-[11px] transition-colors outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring",
        focus && "bg-[linear-gradient(180deg,color-mix(in_oklab,var(--brand)_7%,var(--card)),var(--card))] shadow-[0_0_0_1.5px_color-mix(in_oklab,var(--brand)_45%,transparent),0_10px_22px_-16px_color-mix(in_oklab,var(--brand)_70%,transparent)] hover:bg-transparent",
        selected && !focus && "bg-muted/70",
      )}
    >
      <div className="text-[17px] leading-none font-semibold tracking-[-0.02em] tabular-nums">
        {t}
        <small className="mt-1 block text-[11px] font-medium tracking-normal text-muted-foreground">{ap}</small>
      </div>
      <GuestAvatar booking={b} className="size-10 text-sm" />
      <div className="min-w-0">
        <p className="truncate text-[15px] font-semibold tracking-[-0.01em]">{b.name}</p>
        <div className="mt-1 flex items-center gap-2.5 text-[12.5px] text-muted-foreground tabular-nums">
          <span className="flex items-center gap-1">
            <Users className="size-3.5" />
            {b.guests}
          </span>
          <span className="rounded-md border bg-muted/50 px-1.5 text-[11.5px] leading-[18px] font-semibold text-foreground">{b.table}</span>
          {b.source === "WhatsApp" && (
            <span className="flex items-center gap-1">
              <MessageCircle className="size-3.5" />
              WhatsApp
            </span>
          )}
          {b.source === "Website" && (
            <span className="flex items-center gap-1">
              <Globe className="size-3.5" />
              Online
            </span>
          )}
        </div>
        {(b.occasion || note || (b.deposit && !b.deposit.paid)) && (
          <div className="mt-[7px] flex flex-wrap gap-[5px]">
            {b.occasion && (
              <span className={cn("flex items-center gap-1 rounded-[7px] px-2 py-[3px] text-[11.5px] font-medium whitespace-nowrap", OCCASION_TAG[b.occasion])}>
                {Icon && <Icon className="size-3" />}
                {b.occasion}
              </span>
            )}
            {b.deposit && !b.deposit.paid && (
              <span className="flex items-center gap-1 rounded-[7px] bg-destructive/10 px-2 py-[3px] text-[11.5px] font-medium whitespace-nowrap text-destructive">
                <Wallet className="size-3" />
                Rs {b.deposit.amount.toLocaleString()} due
              </span>
            )}
            {note && (
              <span className="flex items-center gap-1 rounded-[7px] bg-amber-50 px-2 py-[3px] text-[11.5px] font-medium whitespace-nowrap text-amber-800 dark:bg-amber-500/10 dark:text-amber-200" title={b.note}>
                <StickyNote className="size-3" />
                {note}
              </span>
            )}
          </div>
        )}
      </div>
      <span className={cn("flex items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-[11.5px] font-semibold whitespace-nowrap", s.chip)}>
        <span className={cn("size-1.5 rounded-full", s.dot)} />
        {status}
      </span>

      {actions && (
        <div className="col-span-2 col-start-3 mt-3 flex gap-2" onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={onSeat} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[11px] bg-foreground text-[13px] font-semibold text-background transition-opacity hover:opacity-90">
            <Armchair className="size-4" />
            Seat at {b.table}
          </button>
          <a
            href={whatsappLink(b.phone)}
            target="_blank"
            rel="noreferrer"
            className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[11px] border bg-card text-[13px] font-semibold text-success transition-colors hover:bg-success/5"
          >
            <MessageCircle className="size-4" />
            WhatsApp
          </a>
          <button type="button" onClick={onSelect} aria-label={`More for ${b.name}`} className="grid size-9 place-items-center rounded-[11px] border bg-card transition-colors hover:bg-muted">
            <Ellipsis className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/** The host's book: who is coming, in the order they arrive, with the next party up front. */
export function BookList({ bookings, nowMin, title, dateLabel, selectedId, onSelect, onSeat, emptyText }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [showDone, setShowDone] = useState(false);

  const byTime = [...bookings].sort((a, b) => a.start - b.start);
  const open = byTime.filter((b) => b.status === "booked" || b.status === "confirmed");
  const seated = byTime.filter((b) => b.status === "arrived");
  const closed = byTime.filter((b) => b.status === "completed" || b.status === "no-show");
  const current = [...open, ...seated];
  const test = FILTERS.find((f) => f.id === filter)!.test;

  // the next party (and anyone else due within the hour) leads the book on the day itself
  let next: Booking[] = [];
  if (nowMin !== null) {
    const soon = nowMin + 60;
    next = open.filter((b) => b.start <= soon);
    if (!next.length && open.length) next = [open[0]];
  }
  const later = open.filter((b) => !next.includes(b));
  const hourGroups = later.reduce<Booking[][]>((g, b) => {
    const last = g[g.length - 1];
    if (last && Math.floor(last[0].start / 60) === Math.floor(b.start / 60)) last.push(b);
    else g.push([b]);
    return g;
  }, []);

  const nextIn = next.length && nowMin !== null ? next[0].start - nowMin : 0;
  const nextLabel =
    nextIn >= 60 ? `Up next · in ${Math.floor(nextIn / 60)}h${nextIn % 60 ? ` ${nextIn % 60}m` : ""}` : nextIn > 1 ? `Arriving next · in ${nextIn} min` : nextIn < -5 ? `Running late · ${-nextIn} min` : "Arriving now";
  const range = (g: Booking[]) => (g[0].start === g[g.length - 1].start ? fmtMin(g[0].start) : `${fmtMin(g[0].start).replace(/ [AP]M/, "")} – ${fmtMin(g[g.length - 1].start)}`);

  const shownNext = next.filter(test);
  const groups = hourGroups.map((g) => g.filter(test)).filter((g) => g.length);
  const shownSeated = seated.filter(test);
  const guests = (l: Booking[]) => l.reduce((a, b) => a + b.guests, 0);
  const card = (b: Booking, opts: { focus?: boolean; actions?: boolean } = {}) => (
    <BookCard key={b.id} b={b} {...opts} selected={selectedId === b.id} onSelect={() => onSelect(b.id)} onSeat={() => onSeat(b)} />
  );

  return (
    <div className="flex min-w-0 flex-col rounded-[22px] border bg-card shadow-[0_10px_30px_-24px_rgba(28,25,23,0.35)]">
      <div className="flex items-baseline gap-2 px-5 pt-[18px] pb-3.5">
        <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{title}</h2>
        <span className="text-[12.5px] text-muted-foreground">· {dateLabel}</span>
        <span className="ml-auto text-[12.5px] text-muted-foreground">Sorted by arrival</span>
      </div>
      <div className="flex gap-1.5 overflow-x-auto border-b border-border/60 px-5 pb-3.5 [scrollbar-width:none]" role="tablist" aria-label="Filter bookings">
        {FILTERS.map((f) => {
          const n = current.filter(f.test).length;
          const on = filter === f.id;
          return (
            <button
              key={f.id}
              role="tab"
              aria-selected={on}
              onClick={() => setFilter(f.id)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors",
                on ? "border-foreground bg-foreground text-background" : "bg-muted/40 text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
              <em className={cn("rounded-full px-1.5 text-[11px] not-italic tabular-nums", on ? "bg-background/20" : f.warn && n ? "bg-destructive/10 text-destructive" : "bg-muted-foreground/15")}>{n}</em>
            </button>
          );
        })}
      </div>

      <div className="flex-1 pb-1">
        {shownNext.length > 0 && (
          <>
            <GroupHead guests={guests(shownNext)} live>
              {nextLabel}
            </GroupHead>
            {shownNext.map((b, i) => card(b, { focus: i === 0, actions: true }))}
          </>
        )}
        {shownSeated.length > 0 && (
          <>
            <GroupHead guests={guests(shownSeated)}>Seated now</GroupHead>
            {shownSeated.map((b) => card(b))}
          </>
        )}
        {groups.map((g) => (
          <div key={g[0].id}>
            <GroupHead guests={guests(g)}>{range(g)}</GroupHead>
            {g.map((b) => card(b))}
          </div>
        ))}
        {!shownNext.length && !shownSeated.length && !groups.length && (
          <p className="px-6 py-12 text-center text-sm text-muted-foreground">{filter === "all" ? emptyText : "Nothing here for this filter."}</p>
        )}
      </div>

      {closed.length > 0 && (
        <div className="mx-3 mt-1 mb-3.5 rounded-2xl bg-muted/50">
          <button type="button" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone} className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-[13px] text-muted-foreground">
            <span>
              Finished · <b className="font-semibold text-foreground">{closed.filter((b) => b.status === "completed").length} completed</b>
              {closed.some((b) => b.status === "no-show") && (
                <>
                  {" "}
                  · {closed.filter((b) => b.status === "no-show").length} no-show ({closed.filter((b) => b.status === "no-show").map((b) => b.name).join(", ")})
                </>
              )}
            </span>
            <ChevronDown className={cn("ml-auto size-4 shrink-0 transition-transform", showDone && "rotate-180")} />
          </button>
          {showDone && (
            <div className="pb-2">
              {closed.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelect(b.id)}
                  className="flex w-full items-center gap-3 px-3.5 py-2 text-left text-[13px] transition-colors hover:bg-muted"
                >
                  <span className="w-16 font-semibold tabular-nums">{fmtMin(b.start)}</span>
                  <GuestAvatar booking={b} className="size-7 text-[10px]" />
                  <span className={cn("min-w-0 flex-1 truncate font-medium", b.status === "no-show" && "text-muted-foreground line-through")}>{b.name}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", BOOKING_STATUS[b.status].chip)}>{BOOKING_STATUS[b.status].label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
