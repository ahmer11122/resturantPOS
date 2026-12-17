"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import { Armchair, Ban, Check, Clock3, Globe, MessageCircle, Phone, Radio, RotateCcw, StickyNote, UserX, Users, Wallet, X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useTables } from "@/components/tables/tables-store";
import { useReservations } from "./reservations-store";
import { BOOKING_STATUS, GuestAvatar, OCCASION_ICON, OCCASION_TAG, STATUS_ICON, whatsappLink } from "./book-ui";
import { fmtMin, type Booking, type BookingStatus } from "@/lib/reservations-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The visit's path. No-show and cancelled sit outside it. */
const STEPS: BookingStatus[] = ["booked", "confirmed", "arrived", "completed"];

/** A backdrop per floor, so the left panel feels like where they'll sit. */
const AREA_PHOTO: Record<string, string> = {
  main: "/images/categories/curries.webp",
  family: "/images/categories/rice.webp",
  rooftop: "/images/categories/bbq.webp",
};

/** The occasion decides the photo; without one, the floor's photo stays. */
const OCCASION_PHOTO: Record<string, string> = {
  Birthday: "/images/occasions/birthday.jpg",
  Anniversary: "/images/occasions/anniversary.jpg",
  "Date night": "/images/occasions/date-night.jpg",
  Business: "/images/occasions/business.jpg",
  Family: "/images/occasions/family.jpg",
};

const length =(min: number) => `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ""}`;

function Section({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-baseline gap-2.5">
        <h3 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h3>
        {hint && <span className="ml-auto text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function Fact({ icon: Icon, label, value, sub, action }: { icon: typeof Clock3; label: string; value: React.ReactNode; sub?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[76px] items-center justify-between gap-2 rounded-[18px] border-[1.5px] px-3.5 py-3">
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <span className="mt-1 block truncate text-[15px] font-semibold tracking-[-0.01em] tabular-nums">{value}</span>
        {sub && <span className="block truncate text-[12px] text-muted-foreground">{sub}</span>}
      </span>
      {action}
    </div>
  );
}

function BookingBody({ b, dayLabel, onClose }: { b: Booking; dayLabel: string; onClose: () => void }) {
  const { setStatus, markDepositPaid } = useReservations();
  const { byNo, areas } = useTables();
  const s = BOOKING_STATUS[b.status];
  const OccIcon = b.occasion ? OCCASION_ICON[b.occasion] : undefined;
  const table = byNo(b.table);
  const area = areas.find((a) => a.id === table?.area);
  const isToday = b.day === 0;
  const closed = b.status === "no-show" || b.status === "cancelled";
  const stepAt = STEPS.indexOf(b.status);
  const depositDue = !!b.deposit && !b.deposit.paid && !closed;

  const act = (status: BookingStatus, msg: string) => {
    setStatus(b.id, status);
    toast.success(msg);
  };
  // seating and finishing only make sense on the day itself
  const canStep = (st: BookingStatus) => st !== b.status && (isToday || st === "booked" || st === "confirmed");
  const stepMsg: Record<BookingStatus, string> = {
    booked: `${b.name} moved back to pending`,
    confirmed: `${b.name} confirmed`,
    arrived: `${b.name} seated at ${b.table}`,
    completed: `${b.name}'s visit is done`,
    "no-show": `${b.name} marked as no-show`,
    cancelled: `Booking for ${b.name} cancelled`,
  };

  // the footer's main button moves the visit one step on
  const next =
    b.status === "booked"
      ? { label: "Confirm booking", icon: Check, to: "confirmed" as const, meta: `${b.guests} guests` }
      : b.status === "confirmed" && isToday
        ? { label: `Seat guests at ${b.table}`, icon: Armchair, to: "arrived" as const, meta: fmtMin(b.start) }
        : b.status === "arrived"
          ? { label: "Mark visit done", icon: Check, to: "completed" as const, meta: `${b.guests} guests` }
          : null;

  return (
    <div className="grid h-[min(90svh,700px)] md:grid-cols-[minmax(0,41fr)_minmax(0,59fr)]">
      {/* the visit at a glance */}
      <div className="relative hidden min-h-0 overflow-hidden md:block">
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed local artwork */}
        <img src={(b.occasion && OCCASION_PHOTO[b.occasion]) || AREA_PHOTO[table?.area ?? "main"] || AREA_PHOTO.main} alt="" className="size-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0c0a09]/92 via-[#0c0a09]/35 to-[#0c0a09]/10" />

        <div className="absolute top-5 left-5 flex flex-wrap gap-2">
          <span className="flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-[12px] font-semibold text-[#1c1917]">
            <span className={cn("size-1.5 rounded-full", s.dot)} />
            {s.label}
          </span>
        </div>

        <div className="absolute inset-x-6 bottom-6 text-white">
          <DialogTitle className="text-[30px] leading-[1.1] font-semibold tracking-[-0.02em] text-white">{b.name}</DialogTitle>
          <DialogDescription className="mt-2 text-[13.5px] leading-relaxed text-white/75">
            Table {b.table}
            {area ? ` · ${area.name}` : ""} · {b.guests} guests
          </DialogDescription>
          <div className="mt-3 flex items-center gap-3 text-[13px] text-white/70">
            <span className="text-[22px] font-semibold text-white tabular-nums">{fmtMin(b.start)}</span>
            <span className="h-3.5 w-px bg-white/30" />
            <span>{dayLabel}</span>
          </div>

          <div className="mt-4 border-t border-white/15 pt-3.5">
            <p className="text-[11px] font-medium tracking-[0.08em] text-white/55 uppercase">This visit</p>
            <p className="mt-1 text-[13.5px] leading-snug text-white tabular-nums">
              {fmtMin(b.start)} – {fmtMin((b.start + b.duration) % (24 * 60))} · {length(b.duration)}
            </p>
            <p className="mt-0.5 text-[12.5px] text-white/65">
              Booked via {b.source}
              {b.deposit ? ` · deposit ${b.deposit.paid ? "received" : "due"}` : ""}
            </p>
          </div>
        </div>
      </div>

      {/* details and actions */}
      <div className="flex min-h-0 flex-col bg-card">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] font-semibold tracking-[-0.01em]">
              <span className="md:hidden">{b.name}</span>
              <span className="hidden md:inline">Booking details</span>
            </h2>
            <p className="text-[12.5px] text-muted-foreground">
              {b.id} · {dayLabel}, {fmtMin(b.start)}
            </p>
          </div>
          <DialogClose className="grid size-9 shrink-0 place-items-center rounded-full border text-muted-foreground transition-colors hover:bg-muted" aria-label="Close">
            <X className="size-4" />
          </DialogClose>
        </div>

        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Section title="Status" hint={closed ? undefined : "Tap to change"}>
            {closed ? (
              <div className={cn("flex items-center justify-between gap-3 rounded-[18px] border-[1.5px] border-dashed px-4 py-3.5", b.status === "no-show" ? "border-destructive/40 bg-destructive/5" : "bg-muted/40")}>
                <span className={cn("flex items-center gap-2.5 text-[14px] font-semibold", b.status === "no-show" ? "text-destructive" : "text-muted-foreground")}>
                  {b.status === "no-show" ? <UserX className="size-5" /> : <Ban className="size-5" />}
                  {b.status === "no-show" ? "The guests didn't come" : "This booking was cancelled"}
                </span>
                <button type="button" onClick={() => act("booked", `${b.name} restored as pending`)} className="flex h-8 items-center gap-1.5 rounded-full border bg-background px-3 text-[12.5px] font-semibold transition-colors hover:bg-muted">
                  <RotateCcw className="size-3.5" />
                  Restore
                </button>
              </div>
            ) : (
              <div role="radiogroup" aria-label="Booking status" className="grid grid-cols-4 gap-2">
                {STEPS.map((st, i) => {
                  const Icon = STATUS_ICON[st];
                  const on = st === b.status;
                  const passed = i < stepAt;
                  const allowed = canStep(st);
                  return (
                    <button
                      key={st}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!on && !allowed}
                      onClick={() => allowed && act(st, stepMsg[st])}
                      title={!on && !allowed ? "Can be set on the day of the booking" : undefined}
                      className={cn(
                        "relative flex flex-col items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] px-2 py-3 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                        on ? "border-brand bg-brand-soft" : "hover:border-foreground/25",
                      )}
                    >
                      <span className={cn("grid size-8 place-items-center rounded-full", on ? "bg-brand text-brand-foreground" : passed ? "bg-foreground text-background" : "bg-muted text-muted-foreground")}>
                        {passed ? <Check className="size-4" strokeWidth={2.6} /> : <Icon className="size-4" />}
                      </span>
                      <span className={cn("text-[12.5px] font-semibold", !on && !passed && "text-muted-foreground")}>{BOOKING_STATUS[st].label}</span>
                      {on && (
                        <motion.span layoutId="status-check" className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-brand text-brand-foreground ring-2 ring-card">
                          <Check className="size-3" strokeWidth={3} />
                        </motion.span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Section>

          <Section title="Visit">
            <div className="grid grid-cols-2 gap-2.5">
              <Fact icon={Clock3} label="Arrives" value={fmtMin(b.start)} sub={`until ${fmtMin((b.start + b.duration) % (24 * 60))} · ${length(b.duration)}`} />
              <Fact icon={Users} label="Party" value={`${b.guests} guests`} sub={table ? `${table.seats} seats at the table` : undefined} />
              <Fact icon={Armchair} label="Table" value={b.table} sub={area?.name} />
              <Fact
                icon={Phone}
                label="Phone"
                value={b.phone}
                sub={
                  <span className="flex items-center gap-1">
                    {b.source === "Website" ? <Globe className="size-3" /> : b.source === "WhatsApp" ? <MessageCircle className="size-3" /> : <Radio className="size-3" />}
                    via {b.source}
                  </span>
                }
                action={
                  <a href={`tel:${b.phone.replace(/\s/g, "")}`} aria-label={`Call ${b.name}`} className="grid size-[30px] shrink-0 place-items-center rounded-full bg-muted text-foreground/80 transition-colors hover:bg-foreground hover:text-background">
                    <Phone className="size-4" />
                  </a>
                }
              />
            </div>
          </Section>

          {(b.occasion || b.note) && (
            <Section title="Occasion & notes" hint="For the floor team">
              {b.occasion && (
                <span className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold", OCCASION_TAG[b.occasion])}>
                  {OccIcon && <OccIcon className="size-4" />}
                  {b.occasion}
                </span>
              )}
              {b.note && (
                <div className="flex gap-3 rounded-[18px] border border-amber-200 bg-amber-50 px-4 py-3.5 text-[13.5px] leading-relaxed text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">
                  <StickyNote className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  {b.note}
                </div>
              )}
            </Section>
          )}

          {b.deposit && (
            <Section title="Deposit" hint={b.deposit.paid ? "Adjusted in the bill" : "Large party"}>
              <div className={cn("flex items-center justify-between gap-3 rounded-[18px] border-[1.5px] px-4 py-3.5", b.deposit.paid ? "border-success/30 bg-success/5" : "border-warning/50 bg-warning/10")}>
                <span className="flex items-center gap-3">
                  <span className={cn("grid size-9 place-items-center rounded-full", b.deposit.paid ? "bg-success/15 text-success" : "bg-warning/25 text-warning-foreground")}>
                    <Wallet className="size-4" />
                  </span>
                  <span>
                    <span className="block text-[15px] font-semibold tabular-nums">{rs(b.deposit.amount)}</span>
                    <span className="text-[12px] text-muted-foreground">{b.deposit.paid ? "Received" : "Not received yet"}</span>
                  </span>
                </span>
                {depositDue && (
                  <button
                    type="button"
                    onClick={() => {
                      markDepositPaid(b.id);
                      toast.success(`Deposit received from ${b.name}`, { description: "Booking confirmed" });
                    }}
                    className="h-9 rounded-full bg-foreground px-4 text-[13px] font-semibold text-background transition-opacity hover:opacity-90"
                  >
                    Mark received
                  </button>
                )}
              </div>
            </Section>
          )}

          <Section title="Reach the guest">
            <div className="flex flex-wrap gap-2">
              <a href={whatsappLink(b.phone)} target="_blank" rel="noreferrer" className="flex h-10 items-center gap-2 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold text-success transition-colors hover:bg-success/5">
                <MessageCircle className="size-4" />
                WhatsApp
              </a>
              <a href={`tel:${b.phone.replace(/\s/g, "")}`} className="flex h-10 items-center gap-2 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold transition-colors hover:bg-muted">
                <Phone className="size-4" />
                Call
              </a>
            </div>
          </Section>
        </div>

        {/* footer: step the visit on, or set it aside */}
        <div className="flex items-center gap-3 border-t border-border/60 px-6 py-4">
          {!closed && b.status !== "completed" && (
            <div className="flex shrink-0 gap-2">
              {isToday && b.status !== "arrived" && (
                <button type="button" onClick={() => act("no-show", stepMsg["no-show"])} className="flex h-[52px] items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold text-muted-foreground transition-colors hover:text-foreground">
                  <UserX className="size-4" />
                  No-show
                </button>
              )}
              {b.status !== "arrived" && (
                <button type="button" onClick={() => act("cancelled", stepMsg.cancelled)} className="flex h-[52px] items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold text-destructive transition-colors hover:bg-destructive/5">
                  <Ban className="size-4" />
                  Cancel
                </button>
              )}
            </div>
          )}
          {next ? (
            <button
              type="button"
              onClick={() => act(next.to, stepMsg[next.to])}
              className="flex h-[52px] flex-1 items-center justify-between gap-3 rounded-full bg-brand px-6 text-brand-foreground shadow-[0_10px_24px_-12px_var(--brand)] transition-colors hover:bg-brand/90"
            >
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <next.icon className="size-[18px]" />
                {next.label}
              </span>
              <span className="text-[14.5px] font-semibold tabular-nums opacity-90">{next.meta}</span>
            </button>
          ) : (
            <button type="button" onClick={onClose} className="flex h-[52px] flex-1 items-center justify-center rounded-full bg-foreground text-[15px] font-semibold text-background transition-opacity hover:opacity-90">
              {b.status === "confirmed" ? "Confirmed · seat on the day" : "Close"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Booking details in the same split window as the terminal's add-to-cart: the visit on the left, everything to act on at the right. */
export function BookingDialog({ booking, dayLabel, onClose }: { booking: Booking | undefined; dayLabel: string; onClose: () => void }) {
  // keep showing the last booking while the window fades out, so it never flashes empty
  const [last, setLast] = useState<{ b: Booking; dayLabel: string } | null>(null);
  if (booking && (last?.b !== booking || last.dayLabel !== dayLabel)) setLast({ b: booking, dayLabel });
  return (
    <Dialog open={!!booking} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden rounded-[24px] border-0 p-0 shadow-[0_24px_60px_-20px_rgba(12,10,9,0.45)] sm:max-w-[960px]">
        {last && <BookingBody b={last.b} dayLabel={last.dayLabel} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
