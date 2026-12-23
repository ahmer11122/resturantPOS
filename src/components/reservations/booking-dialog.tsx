"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import {
  Armchair,
  Ban,
  Check,
  Clock3,
  Globe,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  Radio,
  RotateCcw,
  StickyNote,
  UserX,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useTables } from "@/components/tables/tables-store";
import { apiPatch, apiPost } from "@/lib/api-client";
import { cleanMoneyInput, parseMoney, rs } from "@/lib/format";
import { useSettings } from "@/lib/use-settings";
import { BOOKING_STATUS, OCCASION_ICON, OCCASION_TAG, STATUS_ICON, whatsappLink } from "./book-ui";
import { formatBookingSource } from "./booking-form";
import { fmtMin, type Booking, type BookingStatus } from "@/lib/reservations-data";
import { cn } from "@/lib/utils";

type DepositMethod = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank";
const DEPOSIT_METHODS: DepositMethod[] = ["Cash", "Card", "JazzCash", "Easypaisa", "Bank"];

const STEPS: BookingStatus[] = ["booked", "confirmed", "arrived", "completed"];

const AREA_PHOTO: Record<string, string> = {
  main: "/images/categories/curries.webp",
  family: "/images/categories/rice.webp",
  rooftop: "/images/categories/bbq.webp",
};

const OCCASION_PHOTO: Record<string, string> = {
  Birthday: "/images/occasions/birthday.jpg",
  Anniversary: "/images/occasions/anniversary.jpg",
  "Date night": "/images/occasions/date-night.jpg",
  Business: "/images/occasions/business.jpg",
  Family: "/images/occasions/family.jpg",
};

const length = (min: number) => `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ""}`;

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

function BookingBody({
  b,
  dayLabel,
  onEdit,
  onClose,
}: {
  b: Booking;
  dayLabel: string;
  onEdit?: (booking: Booking) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { byNo, areas } = useTables();
  const settings = useSettings();
  const [busyStatus, setBusyStatus] = useState<BookingStatus | null>(null);
  const [recordingDeposit, setRecordingDeposit] = useState(false);
  const [depositAmount, setDepositAmount] = useState(() =>
    String(b.deposit?.amount || b.guests * (settings.depositPerGuest || 500)),
  );
  const [depositMethod, setDepositMethod] = useState<DepositMethod>("Cash");
  const [savingDeposit, setSavingDeposit] = useState(false);
  const [depositError, setDepositError] = useState<string | null>(null);

  const s = BOOKING_STATUS[b.status];
  const OccIcon = b.occasion ? OCCASION_ICON[b.occasion] : undefined;
  const table = byNo(b.table);
  const area = areas.find((a) => a.id === table?.area);
  const isToday = b.day === 0;
  const closed = b.status === "no-show" || b.status === "cancelled";
  const stepAt = STEPS.indexOf(b.status);
  const depositDue = !!b.deposit && !b.deposit.paid && !closed;
  const holdMins = settings.reservationHold > 0 ? settings.reservationHold : 15;
  const sourceLabel = formatBookingSource(b.source);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["reservations"] }),
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["shift", "current"] }),
    ]);
  };

  const act = async (status: BookingStatus, msg: string) => {
    if (busyStatus) return;
    setBusyStatus(status);
    try {
      await apiPatch(`/api/reservations/${encodeURIComponent(b.id)}`, { status });
      await refresh();
      toast.success(msg);
    } catch (err) {
      toast.error("Could not update booking", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusyStatus(null);
    }
  };

  const submitDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingDeposit) return;
    const amount = parseMoney(depositAmount);
    if (amount <= 0) {
      setDepositError("Enter a deposit amount greater than 0.");
      return;
    }
    setSavingDeposit(true);
    setDepositError(null);
    try {
      await apiPost(`/api/reservations/${encodeURIComponent(b.id)}/deposit`, {
        amount,
        method: depositMethod,
      });
      await refresh();
      setRecordingDeposit(false);
      toast.success(`Deposit ${rs(amount)} recorded (${depositMethod})`, {
        description: b.status === "booked" ? "Booking confirmed" : undefined,
      });
    } catch (err) {
      setDepositError(err instanceof Error ? err.message : "Could not record deposit.");
    } finally {
      setSavingDeposit(false);
    }
  };

  const canStep = (st: BookingStatus) =>
    st !== b.status && (isToday || st === "booked" || st === "confirmed");
  const stepMsg: Record<BookingStatus, string> = {
    booked: `${b.name} moved back to pending`,
    confirmed: `${b.name} confirmed`,
    arrived: `${b.name} seated at ${b.table}`,
    completed: `${b.name}'s visit is done`,
    "no-show": `${b.name} marked as no-show`,
    cancelled: `Booking for ${b.name} cancelled`,
  };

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
        <img
          src={(b.occasion && OCCASION_PHOTO[b.occasion]) || AREA_PHOTO[table?.area ?? "main"] || AREA_PHOTO.main}
          alt=""
          className="size-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0c0a09]/92 via-[#0c0a09]/35 to-[#0c0a09]/10" />

        <div className="absolute top-5 left-5 flex flex-wrap gap-2">
          <span className="flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-[12px] font-semibold text-[#1c1917]">
            <span className={cn("size-1.5 rounded-full", s.dot)} />
            {s.label}
          </span>
        </div>

        <div className="absolute inset-x-6 bottom-6 text-white">
          <DialogTitle className="text-[30px] leading-[1.1] font-semibold tracking-[-0.02em] text-white">
            {b.name}
          </DialogTitle>
          <DialogDescription className="mt-2 text-[13.5px] leading-relaxed text-white/75 tabular-nums">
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
            <p className="mt-0.5 text-[12.5px] text-white/65 tabular-nums">
              Booked via {sourceLabel} · held {holdMins} min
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
            <p className="text-[12.5px] text-muted-foreground tabular-nums">
              {b.id} · {dayLabel}, {fmtMin(b.start)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onEdit && !closed && b.status !== "completed" && (
              <button
                type="button"
                onClick={() => onEdit(b)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
              >
                <Pencil className="size-3.5" />
                Edit booking
              </button>
            )}
            <DialogClose
              className="grid size-9 shrink-0 place-items-center rounded-full border text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.94]"
              aria-label="Close"
            >
              <X className="size-4" />
            </DialogClose>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Section title="Status" hint={closed ? undefined : "Tap to change"}>
            {closed ? (
              <div
                className={cn(
                  "flex items-center justify-between gap-3 rounded-[18px] border-[1.5px] border-dashed px-4 py-3.5",
                  b.status === "no-show" ? "border-destructive/40 bg-destructive/5" : "bg-muted/40",
                )}
              >
                <span
                  className={cn(
                    "flex items-center gap-2.5 text-[14px] font-semibold",
                    b.status === "no-show" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {b.status === "no-show" ? <UserX className="size-5" /> : <Ban className="size-5" />}
                  {b.status === "no-show" ? "The guests didn't come" : "This booking was cancelled"}
                </span>
                <button
                  type="button"
                  disabled={busyStatus !== null}
                  onClick={() => void act("booked", `${b.name} restored as pending`)}
                  className="flex h-8 items-center gap-1.5 rounded-full border bg-background px-3 text-[12.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50"
                >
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
                      disabled={(!on && !allowed) || busyStatus !== null}
                      onClick={() => allowed && void act(st, stepMsg[st])}
                      title={!on && !allowed ? "Can be set on the day of the booking" : undefined}
                      className={cn(
                        "relative flex flex-col items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] px-2 py-3 text-center transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45",
                        on ? "border-brand bg-brand-soft" : "hover:border-foreground/25",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-8 place-items-center rounded-full",
                          on
                            ? "bg-brand text-brand-foreground"
                            : passed
                              ? "bg-foreground text-background"
                              : "bg-muted text-muted-foreground",
                        )}
                      >
                        {passed ? <Check className="size-4" strokeWidth={2.6} /> : <Icon className="size-4" />}
                      </span>
                      <span className={cn("text-[12.5px] font-semibold", !on && !passed && "text-muted-foreground")}>
                        {BOOKING_STATUS[st].label}
                      </span>
                      {on && (
                        <motion.span
                          layoutId="status-check"
                          className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-brand text-brand-foreground ring-2 ring-card"
                        >
                          <Check className="size-3" strokeWidth={3} />
                        </motion.span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </Section>

          <Section title="Visit" hint={`Held ${holdMins} min`}>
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
                    via {sourceLabel}
                  </span>
                }
                action={
                  <a
                    href={`tel:${b.phone.replace(/\s/g, "")}`}
                    aria-label={`Call ${b.name}`}
                    className="grid size-[30px] shrink-0 place-items-center rounded-full bg-muted text-foreground/80 transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-foreground hover:text-background active:scale-[0.94]"
                  >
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

          {(b.deposit || (!closed && b.status !== "completed")) && (
            <Section title="Deposit" hint={b.deposit?.paid ? "Adjusted in the bill" : b.deposit ? "Large party" : "Optional"}>
              <div
                className={cn(
                  "rounded-[18px] border-[1.5px] px-4 py-3.5",
                  b.deposit?.paid
                    ? "border-success/30 bg-success/5"
                    : b.deposit
                      ? "border-warning/50 bg-warning/10"
                      : "border-dashed bg-muted/20",
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-3">
                    <span
                      className={cn(
                        "grid size-9 place-items-center rounded-full",
                        b.deposit?.paid
                          ? "bg-success/15 text-success"
                          : b.deposit
                            ? "bg-warning/25 text-warning-foreground"
                            : "bg-muted text-muted-foreground",
                      )}
                    >
                      <Wallet className="size-4" />
                    </span>
                    <span>
                      <span className="block text-[15px] font-semibold tabular-nums">
                        {b.deposit ? rs(b.deposit.amount) : "No deposit recorded"}
                      </span>
                      <span className="text-[12px] text-muted-foreground">
                        {b.deposit?.paid
                          ? "Received"
                          : b.deposit
                            ? "Not received yet"
                            : "Record an advance payment if collected"}
                      </span>
                    </span>
                  </span>
                  {!b.deposit?.paid && !closed && b.status !== "completed" && !recordingDeposit && (
                    <button
                      type="button"
                      onClick={() => {
                        setDepositAmount(
                          String(b.deposit?.amount || b.guests * (settings.depositPerGuest || 500)),
                        );
                        setDepositError(null);
                        setRecordingDeposit(true);
                      }}
                      className="h-9 rounded-full bg-foreground px-4 text-[13px] font-semibold text-background transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
                    >
                      {depositDue ? "Record payment" : "Add deposit"}
                    </button>
                  )}
                </div>

                {recordingDeposit && !b.deposit?.paid && (
                  <form onSubmit={(e) => void submitDeposit(e)} className="mt-3 space-y-2.5 border-t border-border/60 pt-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[11.5px] font-medium text-muted-foreground">Amount (Rs)</label>
                        <Input
                          value={depositAmount}
                          onChange={(e) => setDepositAmount(cleanMoneyInput(e.target.value, 7))}
                          inputMode="numeric"
                          className="h-9 rounded-[10px] bg-background text-[13px] tabular-nums"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11.5px] font-medium text-muted-foreground">Method</label>
                        <select
                          value={depositMethod}
                          onChange={(e) => setDepositMethod(e.target.value as DepositMethod)}
                          className="h-9 w-full rounded-[10px] border border-input bg-background px-2.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                        >
                          {DEPOSIT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {depositMethod === "Cash" && (
                      <p className="text-[11.5px] text-muted-foreground">
                        Cash deposits require an active open shift.
                      </p>
                    )}
                    {depositError && <p className="text-[12px] font-medium text-destructive">{depositError}</p>}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setRecordingDeposit(false)}
                        className="h-8 rounded-full border bg-background px-3 text-[12px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingDeposit}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-brand px-4 text-[12px] font-semibold text-brand-foreground transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
                      >
                        {savingDeposit && <Loader2 className="size-3.5 animate-spin" />}
                        Confirm received
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </Section>
          )}

          <Section title="Reach the guest">
            <div className="flex flex-wrap gap-2">
              <a
                href={whatsappLink(b.phone)}
                target="_blank"
                rel="noreferrer"
                className="flex h-10 items-center gap-2 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold text-success transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-success/5 active:scale-[0.97]"
              >
                <MessageCircle className="size-4" />
                WhatsApp
              </a>
              <a
                href={`tel:${b.phone.replace(/\s/g, "")}`}
                className="flex h-10 items-center gap-2 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
              >
                <Phone className="size-4" />
                Call
              </a>
            </div>
          </Section>
        </div>

        {/* footer */}
        <div className="flex items-center gap-3 border-t border-border/60 px-6 py-4">
          {!closed && b.status !== "completed" && (
            <div className="flex shrink-0 gap-2">
              {isToday && b.status !== "arrived" && (
                <button
                  type="button"
                  disabled={busyStatus !== null}
                  onClick={() => void act("no-show", stepMsg["no-show"])}
                  className="flex h-[52px] items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold text-muted-foreground transition-[color,transform] duration-150 ease-[var(--ease-out)] hover:text-foreground active:scale-[0.97] disabled:opacity-50"
                >
                  <UserX className="size-4" />
                  No-show
                </button>
              )}
              {b.status !== "arrived" && (
                <button
                  type="button"
                  disabled={busyStatus !== null}
                  onClick={() => void act("cancelled", stepMsg.cancelled)}
                  className="flex h-[52px] items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[13.5px] font-semibold text-destructive transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-destructive/5 active:scale-[0.97] disabled:opacity-50"
                >
                  <Ban className="size-4" />
                  Cancel
                </button>
              )}
            </div>
          )}
          {next ? (
            <button
              type="button"
              disabled={busyStatus !== null}
              onClick={() => void act(next.to, stepMsg[next.to])}
              className="flex h-[52px] flex-1 items-center justify-between gap-3 rounded-full bg-brand px-6 text-brand-foreground shadow-[0_10px_24px_-12px_var(--brand)] transition-[background-color,opacity,transform] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.98] disabled:opacity-60"
            >
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                {busyStatus === next.to ? <Loader2 className="size-[18px] animate-spin" /> : <next.icon className="size-[18px]" />}
                {next.label}
              </span>
              <span className="text-[14.5px] font-semibold tabular-nums opacity-90">{next.meta}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="flex h-[52px] flex-1 items-center justify-center rounded-full bg-foreground text-[15px] font-semibold text-background transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.98]"
            >
              {b.status === "confirmed" ? "Confirmed · seat on the day" : "Close"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Booking details dialog with Edit booking and real Deposit recording. */
export function BookingDialog({
  booking,
  dayLabel,
  onEdit,
  onClose,
}: {
  booking: Booking | undefined;
  dayLabel: string;
  onEdit?: (booking: Booking) => void;
  onClose: () => void;
}) {
  const [last, setLast] = useState<{ b: Booking; dayLabel: string } | null>(null);
  if (booking && (last?.b !== booking || last.dayLabel !== dayLabel)) setLast({ b: booking, dayLabel });
  return (
    <Dialog open={!!booking} onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden rounded-[24px] border-0 p-0 shadow-[0_24px_60px_-20px_rgba(12,10,9,0.45)] sm:max-w-[960px]">
        {last && <BookingBody b={last.b} dayLabel={last.dayLabel} onEdit={onEdit} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
