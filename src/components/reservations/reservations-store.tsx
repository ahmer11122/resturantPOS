"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useTables } from "@/components/tables/tables-store";
import { fmtMin, isActive, overlaps, seedBookings, type Booking, type BookingStatus } from "@/lib/reservations-data";

/** A booking within this many minutes of now shows as "Reserved" on the floor plan. */
const HOLD_TABLE_WITHIN_MIN = 90;

export type NewBooking = Omit<Booking, "id" | "status">;

interface ReservationsState {
  bookings: Booking[];
  /** active bookings on the same table + day that overlap the given slot */
  clashes: (b: Pick<Booking, "table" | "day" | "start" | "duration">, ignoreId?: string) => Booking[];
  add: (b: NewBooking, nowMin: number | null) => Booking;
  setStatus: (id: string, status: BookingStatus) => void;
  markDepositPaid: (id: string) => void;
}

const Ctx = createContext<ReservationsState | null>(null);

export function ReservationsProvider({ children }: { children: ReactNode }) {
  const [bookings, setBookings] = useState<Booking[]>(seedBookings);
  const [nextNo, setNextNo] = useState(seedBookings.length + 1);
  const tables = useTables();

  const clashes = useCallback<ReservationsState["clashes"]>(
    (b, ignoreId) => bookings.filter((x) => x.id !== ignoreId && x.table === b.table && x.day === b.day && isActive(x) && overlaps(x, b)),
    [bookings],
  );

  const add = useCallback<ReservationsState["add"]>(
    (b, nowMin) => {
      const booking: Booking = { ...b, id: `R-${String(nextNo).padStart(3, "0")}`, status: "booked" };
      setNextNo((n) => n + 1);
      setBookings((l) => [...l, booking]);
      // a booking for very soon holds the table on the floor plan straight away
      const table = tables.byNo(b.table);
      if (b.day === 0 && nowMin !== null && b.start - nowMin <= HOLD_TABLE_WITHIN_MIN && b.start >= nowMin - 15 && table?.status === "available") {
        tables.reserve(b.table, { name: b.name, at: fmtMin(b.start), guests: b.guests });
      }
      return booking;
    },
    [nextNo, tables],
  );

  const setStatus = useCallback(
    (id: string, status: BookingStatus) => {
      const b = bookings.find((x) => x.id === id);
      if (!b) return;
      setBookings((l) => l.map((x) => (x.id === id ? { ...x, status } : x)));
      if (b.day !== 0) return;
      const table = tables.byNo(b.table);
      if (status === "arrived") tables.seat(b.table, b.guests);
      // releasing a no-show or cancellation frees the table if it was being held for them
      if ((status === "no-show" || status === "cancelled") && table?.status === "reserved" && table.reservation?.name === b.name) {
        tables.cancelReservation(b.table);
      }
    },
    [bookings, tables],
  );

  const markDepositPaid = useCallback(
    (id: string) => setBookings((l) => l.map((x) => (x.id === id && x.deposit ? { ...x, deposit: { ...x.deposit, paid: true }, status: x.status === "booked" ? "confirmed" : x.status } : x))),
    [],
  );

  return <Ctx.Provider value={{ bookings, clashes, add, setStatus, markDepositPaid }}>{children}</Ctx.Provider>;
}

export function useReservations() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useReservations must be used inside <ReservationsProvider>");
  return ctx;
}
