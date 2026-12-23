"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { Clock3, Loader2, Minus, Phone, Plus, Timer, UserRound, UsersRound, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTables, type LiveTable } from "@/components/tables/tables-store";
import { Chair, STATUS, chairs } from "@/components/tables/floor-plan";
import { apiPatch, apiPost } from "@/lib/api-client";
import { tableSize } from "@/lib/floor-layout";
import { FLOOR_H, FLOOR_W, type Area } from "@/lib/pos-data";
import { useServerSettings, useSettings } from "@/lib/use-settings";
import { useReservations } from "./reservations-store";
import { DatePicker } from "./date-picker";
import {
  CLOSE_MIN,
  DURATIONS,
  OCCASIONS,
  OPEN_MIN,
  SLOT_MIN,
  fmtMin,
  isActive,
  type Booking,
  type BookingSource,
  type Occasion,
} from "@/lib/reservations-data";
import { rs } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface FormSeed {
  day: number;
  start?: number;
  table?: string;
}

export type BookingDialogRequest =
  | { mode: "create"; seed: FormSeed; key: number }
  | { mode: "edit"; booking: Booking; key: number };

type DepositMethod = "Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank";
const DEPOSIT_METHODS: DepositMethod[] = ["Cash", "Card", "JazzCash", "Easypaisa", "Bank"];

const SOURCE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "Phone", label: "Phone" },
  { value: "Walk-in", label: "Walk-in" },
  { value: "WhatsApp", label: "WhatsApp (manual)" },
  { value: "Instagram", label: "Instagram (manual)" },
];

export function formatBookingSource(source: string): string {
  if (source === "WhatsApp") return "WhatsApp (manual)";
  if (source === "Instagram") return "Instagram (manual)";
  return source;
}

function parseClockMinutes(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  return h * 60 + m;
}

function startOfLocalDayMs(dayOffset: number): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}

const stay = (min: number) => (min % 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min / 60}h`);
const NO_OCCASION = "none";
const MAX_GUESTS = 40;

const FIELD = "h-10! w-full rounded-[10px] px-3 text-[14px] *:data-[slot=select-value]:flex-1 *:data-[slot=select-value]:text-left";

function Field({ label, htmlFor, children, className }: { label: string; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-[12.5px] font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ table picker */

type PickState = "free" | "picked" | "booked";

const FREE = STATUS.available;
const PICKED = STATUS.billing;
const BOOKED = STATUS.occupied;

function PickTable({ t, state, clash, dim, onPick }: { t: LiveTable; state: PickState; clash?: Booking; dim?: boolean; onPick: () => void }) {
  const { w, h } = tableSize(t.seats);
  const blocked = state === "booked";
  const label =
    state === "booked" && clash
      ? `${t.no}, booked by ${clash.name} ${fmtMin(clash.start)} to ${fmtMin(clash.start + clash.duration)}`
      : `${t.no}, ${t.seats} seats${state === "picked" ? ", selected" : ""}`;
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={blocked}
      title={label}
      aria-label={label}
      aria-pressed={state === "picked"}
      className={cn("group absolute outline-none transition-opacity duration-200 disabled:cursor-not-allowed", dim && "opacity-30 hover:opacity-70")}
      style={{ left: t.cx - w / 2, top: t.cy - h / 2, width: w, height: h }}
    >
      {chairs(t.seats, w, h).map((c, i) => (
        <Chair key={i} {...c} filled={state === "picked" || state === "booked"} color={state === "picked" ? PICKED.chair : BOOKED.chair} />
      ))}
      <span
        className={cn(
          "absolute inset-0 grid place-content-center gap-1.5 rounded-[12px] text-center transition-colors group-focus-visible:outline-[3px] group-focus-visible:outline-offset-4 group-focus-visible:outline-brand",
          state === "free" && cn(FREE.table, FREE.ink, "group-hover:shadow-[0_10px_22px_-14px_rgba(0,0,0,0.35)]"),
          state === "picked" && cn(PICKED.table, PICKED.ink, "shadow-[0_12px_26px_-14px_rgba(180,83,9,0.55)]"),
          state === "booked" && cn(BOOKED.table, BOOKED.ink),
        )}
      >
        <span className="text-[18px] leading-none font-semibold">{t.no}</span>
        <span className={cn("flex items-center justify-center gap-1 leading-none font-medium whitespace-nowrap tabular-nums", state === "booked" ? "text-[13px]" : "text-[14.5px]")}>
          {state === "booked" && clash ? (
            <>
              <Clock3 className="size-[15px]" strokeWidth={1.8} /> {fmtMin(clash.start)}
            </>
          ) : (
            <>
              <UsersRound className="size-[15px]" strokeWidth={1.8} /> {t.seats}
            </>
          )}
        </span>
      </span>
    </button>
  );
}

function PickFloor({ area, tables, stateOf, onPick }: { area: Area | undefined; tables: LiveTable[]; stateOf: (t: LiveTable) => { s: PickState; clash?: Booking; dim: boolean }; onPick: (no: string) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.7);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setK(Math.min(1, e.contentRect.width / FLOOR_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={wrap} className="relative w-full overflow-hidden rounded-[14px] border bg-card" style={{ height: FLOOR_H * k + 2 }}>
      <div className="absolute top-0 left-0 origin-top-left select-none" style={{ width: FLOOR_W, height: FLOOR_H, transform: `scale(${k})` }}>
        {area?.decor.map((d) => (
          <div
            key={d.label}
            aria-hidden
            className="absolute flex items-center justify-center bg-muted/70 text-[13px] font-medium tracking-[0.08em] text-muted-foreground/80 uppercase"
            style={{ left: d.x, top: d.y, width: d.w, height: d.h, writingMode: d.h > d.w ? "vertical-rl" : undefined }}
          >
            {d.label}
          </div>
        ))}
        {tables.map((t) => {
          const { s, clash, dim } = stateOf(t);
          return <PickTable key={t.no} t={t} state={s} clash={clash} dim={dim} onPick={() => onPick(t.no)} />;
        })}
        {!tables.length && <p className="absolute inset-0 grid place-content-center text-[18px] text-muted-foreground">No tables on this floor yet</p>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the form */

interface FormProps {
  mode: "create" | "edit";
  seed: FormSeed;
  editing?: Booking;
  days: number;
  today: Date | null;
  dayLabel: (d: number) => string;
  nowMin: number | null;
  onDone: (id: string, day: number) => void;
  onCancel: () => void;
}

function BookingForm({ mode, seed, editing, days, today, dayLabel, nowMin, onDone, onCancel }: FormProps) {
  const queryClient = useQueryClient();
  const { tables, areas } = useTables();
  const { bookings, clashes } = useReservations();
  const settings = useSettings();
  const serverSettings = useServerSettings();

  const isEdit = mode === "edit" && Boolean(editing);

  // Branch opening hours from live settings
  const openMin = parseClockMinutes(serverSettings.data?.branch?.opensAt, OPEN_MIN);
  const rawCloseMin = parseClockMinutes(serverSettings.data?.branch?.closesAt, CLOSE_MIN);
  const closeMin = rawCloseMin <= openMin ? rawCloseMin + 24 * 60 : rawCloseMin;
  const lastSeatingMin = Math.max(openMin, closeMin - 120);

  const slots = useMemo(() => {
    const out: number[] = [];
    for (let m = openMin; m <= lastSeatingMin; m += SLOT_MIN) {
      out.push(m);
    }
    if (out.length === 0) out.push(openMin);
    if (isEdit && editing && !out.includes(editing.start)) {
      out.push(editing.start);
      out.sort((a, b) => a - b);
    }
    return out;
  }, [openMin, lastSeatingMin, isEdit, editing]);

  const depositFromGuests = settings.depositFromGuests > 0 ? settings.depositFromGuests : 8;
  const depositPerGuest = settings.depositPerGuest >= 0 ? settings.depositPerGuest : 500;
  const reservationHold = settings.reservationHold > 0 ? settings.reservationHold : 15;

  const [day, setDay] = useState(editing ? editing.day : seed.day);
  const defaultStart =
    editing?.start ??
    seed.start ??
    (seed.day === 0 && nowMin !== null
      ? Math.max(openMin, Math.ceil((nowMin + 30) / SLOT_MIN) * SLOT_MIN)
      : Math.min(20 * 60, slots[slots.length - 1] ?? openMin));
  const [start, setStart] = useState(() =>
    isEdit && editing ? editing.start : Math.min(defaultStart, slots[slots.length - 1] ?? defaultStart),
  );
  const [guests, setGuests] = useState(() =>
    editing ? editing.guests : (tables.find((t) => t.no === seed.table)?.seats ?? 1),
  );
  const [guestsByHost, setGuestsByHost] = useState(isEdit);
  const hostSetsGuests = (v: number | ((g: number) => number)) => {
    setGuestsByHost(true);
    setGuests(v);
  };
  const [guestDraft, setGuestDraft] = useState<string | null>(null);
  const [duration, setDuration] = useState(() => editing?.duration ?? (guests >= 6 ? 120 : 90));
  const [name, setName] = useState(editing?.name ?? "");
  const [phone, setPhone] = useState(editing?.phone ?? "");
  const [source, setSource] = useState<string>(editing?.source ?? "Phone");
  const [occasion, setOccasion] = useState<Occasion | null>(editing?.occasion ?? null);
  const [note, setNote] = useState(editing?.note ?? "");
  const [depositPaidNow, setDepositPaidNow] = useState(false);
  const [depositMethod, setDepositMethod] = useState<DepositMethod>("Cash");
  const [table, setTable] = useState<string | null>(editing?.table || seed.table || null);
  const [submitting, setSubmitting] = useState(false);
  const [floorPick, setFloorPick] = useState<{ id: string | undefined; fit?: number }>(() => ({
    id: tables.find((t) => t.no === (editing?.table || seed.table))?.area ?? areas[0]?.id,
  }));

  const sourceChoices = useMemo(() => {
    if (source && !SOURCE_OPTIONS.some((o) => o.value === source)) {
      return [...SOURCE_OPTIONS, { value: source, label: formatBookingSource(source) }];
    }
    return SOURCE_OPTIONS;
  }, [source]);

  const slot = { day, start, duration };
  const ignoreId = editing?.id;
  const free = tables.filter((t) => !clashes({ ...slot, table: t.no }, ignoreId).length);
  const options = tables
    .filter((t) => t.seats >= guests && !clashes({ ...slot, table: t.no }, ignoreId).length)
    .sort((a, b) => a.seats - b.seats || a.no.localeCompare(b.no, undefined, { numeric: true }));
  const chosen = table && free.some((t) => t.no === table) ? table : null;
  const chosenTable = tables.find((t) => t.no === chosen);
  const fitSeats = guests > 1 ? options[0]?.seats : undefined;
  const fits = free.filter((t) => t.seats === fitSeats);
  const fitsOn = (areaId: string) => fits.filter((t) => t.area === areaId).length;
  const keepFloor = chosen !== null || floorPick.fit === fitSeats || fits.some((t) => t.area === floorPick.id);
  const floor = keepFloor ? floorPick.id : (fits[0]?.area ?? floorPick.id);
  const setFloor = (id: string) => setFloorPick({ id, fit: fitSeats });

  const stateOf = (t: LiveTable): { s: PickState; clash?: Booking; dim: boolean } => {
    const clash = clashes({ ...slot, table: t.no }, ignoreId).sort((a, b) => a.start - b.start)[0];
    const s: PickState = clash ? "booked" : t.no === chosen ? "picked" : "free";
    return { s, clash, dim: fitSeats !== undefined && s !== "picked" && !(s === "free" && t.seats === fitSeats) };
  };

  const nextBooking = chosen
    ? bookings
        .filter((b) => b.id !== ignoreId && b.table === chosen && b.day === day && isActive(b) && b.start >= start + duration)
        .sort((a, b) => a.start - b.start)[0]
    : undefined;

  const tooEarly = !isEdit && day === 0 && nowMin !== null && start < nowMin - reservationHold;
  const needsDeposit = guests >= depositFromGuests && depositPerGuest > 0;
  const expectedDeposit = needsDeposit ? guests * depositPerGuest : (editing?.deposit?.amount ?? 0);

  const save = async () => {
    if (submitting) return;
    if (!name.trim()) {
      toast.error("Add the guest's name.");
      return;
    }
    if (phone.replace(/\D/g, "").length < 10) {
      toast.error("Add a valid phone number.");
      return;
    }
    if (!chosen) {
      toast.error("Choose a free table.");
      return;
    }

    const startsAt = startOfLocalDayMs(day) + start * 60_000;
    const endsAt = startsAt + duration * 60_000;

    setSubmitting(true);
    try {
      if (isEdit && editing) {
        await apiPatch(`/api/reservations/${encodeURIComponent(editing.id)}`, {
          tableNo: chosen,
          customerName: name.trim(),
          phone: phone.trim(),
          guests,
          startsAt,
          endsAt,
          source: source as BookingSource,
          occasion: occasion ?? null,
          note: note.trim(),
          ...(editing.deposit?.paid ? {} : { depositAmount: expectedDeposit }),
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["reservations"] }),
          queryClient.invalidateQueries({ queryKey: ["tables"] }),
        ]);
        toast.success(`Updated booking for ${name.trim()}`, {
          description: `${chosen} · ${dayLabel(day)} · ${fmtMin(start)} · ${guests} guests`,
        });
        onDone(editing.id, day);
        return;
      }

      const created = await apiPost<{ id: string }>("/api/reservations", {
        tableNo: chosen,
        customerName: name.trim(),
        phone: phone.trim(),
        guests,
        startsAt,
        endsAt,
        source,
        occasion: occasion ?? null,
        note: note.trim(),
        depositAmount: needsDeposit ? expectedDeposit : 0,
        depositPaid: false,
      });

      let depositFailedMsg: string | null = null;
      if (needsDeposit && depositPaidNow && expectedDeposit > 0) {
        try {
          await apiPost(`/api/reservations/${encodeURIComponent(created.id)}/deposit`, {
            amount: expectedDeposit,
            method: depositMethod,
          });
        } catch (depErr) {
          depositFailedMsg = depErr instanceof Error ? depErr.message : "Could not record deposit payment.";
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["reservations"] }),
        queryClient.invalidateQueries({ queryKey: ["tables"] }),
        queryClient.invalidateQueries({ queryKey: ["shift", "current"] }),
      ]);

      if (depositFailedMsg) {
        toast.warning(`Booking saved for ${name.trim()}, deposit still unpaid`, {
          description: depositFailedMsg,
        });
      } else {
        toast.success(`Booked ${chosen} for ${name.trim()}`, {
          description: `${dayLabel(day)} · ${fmtMin(start)} · ${guests} guests`,
        });
      }
      onDone(created.id, day);
    } catch (err) {
      toast.error(isEdit ? "Could not update booking" : "Could not save booking", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-col lg:flex-row">
      {/* left: the booking */}
      <div className="flex shrink-0 flex-col px-6 pt-6 pb-5 lg:w-[360px] lg:overflow-y-auto">
        <DialogTitle className="text-[19px] font-semibold tracking-[-0.02em]">
          {isEdit ? "Edit booking" : "New booking"}
        </DialogTitle>
        <DialogDescription className="mt-0.5 text-[13px] text-muted-foreground tabular-nums">
          {dayLabel(day)} · {fmtMin(start)} to {fmtMin(start + duration)}
        </DialogDescription>

        <div className="mt-5 space-y-3.5">
          <Field label="Date">
            <DatePicker value={day} days={days} today={today} label={dayLabel(day)} onChange={setDay} />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Time">
              <Select value={String(start)} onValueChange={(v) => setStart(Number(v))}>
                <SelectTrigger className={FIELD} aria-label="Time">
                  <Clock3 className="text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72 rounded-xl">
                  {slots.map((m) => (
                    <SelectItem
                      key={m}
                      value={String(m)}
                      disabled={!isEdit && day === 0 && nowMin !== null && m < nowMin - reservationHold}
                    >
                      {fmtMin(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Stay">
              <Select value={String(duration)} onValueChange={(v) => setDuration(Number(v))}>
                <SelectTrigger className={FIELD} aria-label="Length of stay">
                  <Timer className="text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {DURATIONS.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {stay(d)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          {tooEarly && <p className="-mt-2 text-xs text-destructive">That time has already passed today.</p>}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Guests">
              <div className="flex h-10 items-center justify-between rounded-[10px] border border-input px-1 dark:bg-input/30">
                <button
                  type="button"
                  onClick={() => hostSetsGuests((g) => Math.max(1, g - 1))}
                  disabled={guests <= 1}
                  aria-label="Fewer guests"
                  className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.94] disabled:opacity-40"
                >
                  <Minus className="size-4" />
                </button>
                <input
                  value={guestDraft ?? String(guests)}
                  onFocus={(e) => {
                    setGuestDraft(String(guests));
                    e.currentTarget.select();
                  }}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, "").slice(0, 2);
                    setGuestDraft(v);
                    const n = Number(v);
                    if (n >= 1) hostSetsGuests(Math.min(MAX_GUESTS, n));
                  }}
                  onBlur={() => setGuestDraft(null)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                      e.preventDefault();
                      hostSetsGuests((g) => (e.key === "ArrowUp" ? Math.min(MAX_GUESTS, g + 1) : Math.max(1, g - 1)));
                      setGuestDraft(null);
                    }
                  }}
                  inputMode="numeric"
                  aria-label="Number of guests"
                  className="h-8 w-12 rounded-md bg-transparent text-center text-[14px] font-semibold tabular-nums outline-none focus:bg-muted"
                />
                <button
                  type="button"
                  onClick={() => hostSetsGuests((g) => Math.min(MAX_GUESTS, g + 1))}
                  disabled={guests >= MAX_GUESTS}
                  aria-label="More guests"
                  className="flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.94] disabled:opacity-40"
                >
                  <Plus className="size-4" />
                </button>
              </div>
            </Field>
            <Field label="Booked via">
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger className={FIELD} aria-label="Booked via">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {sourceChoices.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          {needsDeposit && !isEdit && (
            <div className="space-y-2.5 rounded-[10px] border border-input px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-medium tabular-nums">Deposit {rs(expectedDeposit)}</p>
                  <p className="text-[12px] text-muted-foreground tabular-nums">
                    Rs {depositPerGuest} a guest for {depositFromGuests}+ · {depositPaidNow ? "record payment now" : "not received yet"}
                  </p>
                </div>
                <Switch checked={depositPaidNow} onCheckedChange={setDepositPaidNow} aria-label="Record deposit received" />
              </div>
              {depositPaidNow && (
                <div className="flex items-center gap-2 border-t pt-2">
                  <span className="text-[12px] font-medium text-muted-foreground">Method</span>
                  <select
                    value={depositMethod}
                    onChange={(e) => setDepositMethod(e.target.value as DepositMethod)}
                    className="ml-auto h-8 rounded-[8px] border border-input bg-background px-2.5 text-[12.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                  >
                    {DEPOSIT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {isEdit && editing?.deposit && (
            <div className="rounded-[10px] border border-dashed px-3 py-2 text-[12px] text-muted-foreground tabular-nums">
              Deposit: <span className="font-semibold text-foreground">{rs(editing.deposit.paid ? editing.deposit.amount : expectedDeposit)}</span>{" "}
              · {editing.deposit.paid ? "received" : "unpaid (record from booking details)"}
            </div>
          )}

          <Field label="Full name" htmlFor="bk-name">
            <div className="relative">
              <UserRound className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="bk-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ali Raza" autoComplete="off" className="h-10 rounded-[10px] pl-9 text-[14px]" />
            </div>
          </Field>

          <Field label="Phone number" htmlFor="bk-phone">
            <div className="relative">
              <Phone className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="bk-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="03xx xxxxxxx" autoComplete="off" className="h-10 rounded-[10px] pl-9 text-[14px] tabular-nums" />
            </div>
          </Field>

          <Field label="Occasion">
            <Select value={occasion ?? NO_OCCASION} onValueChange={(v) => setOccasion(v === NO_OCCASION ? null : (v as Occasion))}>
              <SelectTrigger className={FIELD} aria-label="Occasion">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-xl">
                <SelectItem value={NO_OCCASION}>None</SelectItem>
                {OCCASIONS.map((o) => (
                  <SelectItem key={o} value={o}>
                    {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label="Note" htmlFor="bk-note">
            <Textarea id="bk-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="High chair, birthday cake, allergies…" className="min-h-[64px] resize-none rounded-[10px] text-[14px]" />
          </Field>

          <p className="text-[11.5px] text-muted-foreground tabular-nums">
            Hold policy: tables held {reservationHold} min past arrival time.
          </p>
        </div>
      </div>

      {/* right: choose the table on the floor */}
      <div className="flex min-w-0 flex-1 flex-col border-t bg-muted/50 px-6 pt-6 pb-5 lg:border-t-0 lg:border-l">
        <div className="flex flex-wrap items-baseline gap-x-2 pr-10">
          <h3 className="text-[15px] font-semibold">Select table</h3>
          <p className="text-[12.5px] text-muted-foreground tabular-nums">
            {fitSeats !== undefined ? `Best fit for ${guests}: ${fitSeats}-seat tables · ${fits.length} free at ${fmtMin(start)}` : `${free.length} free at ${fmtMin(start)}`}
          </p>
        </div>

        <div className="mt-3 flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-muted p-[3px] [scrollbar-width:none]" role="tablist" aria-label="Floor">
          {areas.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={floor === a.id}
              onClick={() => setFloor(a.id)}
              className={cn(
                "rounded-[8px] px-3 py-1.5 text-[13px] whitespace-nowrap transition-[color,background-color,box-shadow] duration-150 ease-[var(--ease-out)]",
                floor === a.id ? "bg-background font-semibold text-foreground shadow-[0_1px_2px_rgba(28,25,23,0.12)]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {a.name}{" "}
              <span className="font-normal text-muted-foreground tabular-nums">
                {fitSeats !== undefined ? fitsOn(a.id) : free.filter((t) => t.area === a.id).length}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-4">
          <PickFloor
            area={areas.find((a) => a.id === floor)}
            tables={tables.filter((t) => t.area === floor)}
            stateOf={stateOf}
            onPick={(no) => {
              const off = table === no;
              setTable(off ? null : no);
              if (!guestsByHost) setGuests(off ? 1 : (tables.find((t) => t.no === no)?.seats ?? guests));
            }}
          />
        </div>

        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-muted-foreground">
          {[
            ["Free", FREE.dot],
            ["Selected", PICKED.dot],
            ["Booked", BOOKED.dot],
          ].map(([l, c]) => (
            <span key={l} className="flex items-center gap-1.5">
              <span className={cn("size-3 rounded-[3px]", c)} />
              {l}
            </span>
          ))}
        </div>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
          {chosenTable ? (
            <p className="text-[13px] text-muted-foreground tabular-nums">
              <span className="font-semibold text-foreground">{chosenTable.no}</span> · {areas.find((a) => a.id === chosenTable.area)?.name} · {chosenTable.seats} seats · free until {nextBooking ? fmtMin(nextBooking.start) : "close"}
              {chosenTable.seats < guests && <span className="block text-[#b45309] dark:text-[#fcd34d]">Seats {chosenTable.seats}, party of {guests}: add chairs or pick a bigger table.</span>}
            </p>
          ) : free.length ? (
            <p className="text-[13px] text-muted-foreground">
              {fitSeats !== undefined
                ? `The ${fitSeats}-seat tables are highlighted. Tap one to select it.`
                : options.length
                  ? "Tap a free table on the floor to select it."
                  : `No free table seats ${guests}. Pick one and add chairs, or try another time.`}
            </p>
          ) : (
            <p className="text-[13px] text-destructive">
              No table is free at {fmtMin(start)}. Try another time or a shorter stay.
            </p>
          )}
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="h-10 rounded-[10px] border bg-background px-4 text-[14px] font-medium transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!chosen || tooEarly || submitting}
              className="inline-flex h-10 items-center gap-1.5 rounded-[10px] bg-brand px-4 text-[14px] font-semibold text-brand-foreground transition-[background-color,opacity,transform] duration-150 ease-[var(--ease-out)] hover:bg-brand/90 active:scale-[0.97] disabled:opacity-50"
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              {isEdit ? "Save changes" : "Confirm booking"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** New or edit booking dialog. */
export function NewBookingDialog({
  request,
  days,
  today,
  dayLabel,
  nowMin,
  onDone,
  onClose,
}: {
  request: BookingDialogRequest | null;
  days: number;
  today: Date | null;
  dayLabel: (d: number) => string;
  nowMin: number | null;
  onDone: (id: string, day: number) => void;
  onClose: () => void;
}) {
  const [last, setLast] = useState<BookingDialogRequest | null>(request);
  if (request && request.key !== last?.key) setLast(request);

  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          document.getElementById("bk-name")?.focus();
        }}
        className="flex max-h-[calc(100svh-2rem)] w-[calc(100vw-2rem)] flex-col gap-0 overflow-y-auto rounded-[24px] border-0 p-0 shadow-[0_24px_60px_-20px_rgba(12,10,9,0.45)] sm:max-w-[1120px] lg:overflow-hidden"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close booking form"
          className="absolute top-4 right-4 z-10 flex size-8 items-center justify-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-muted hover:text-foreground active:scale-[0.94]"
        >
          <X className="size-[18px]" />
        </button>
        {last && (
          <BookingForm
            key={last.key}
            mode={last.mode}
            seed={last.mode === "create" ? last.seed : { day: last.booking.day, start: last.booking.start, table: last.booking.table }}
            editing={last.mode === "edit" ? last.booking : undefined}
            days={days}
            today={today}
            dayLabel={dayLabel}
            nowMin={nowMin}
            onDone={onDone}
            onCancel={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
