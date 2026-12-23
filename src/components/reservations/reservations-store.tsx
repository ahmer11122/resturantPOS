"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTables } from "@/components/tables/tables-store";
import { apiGet, apiPatch, apiPost } from "@/lib/api-client";
import {
  fmtMin,
  isActive,
  overlaps,
  type Booking,
  type BookingSource,
  type BookingStatus,
  type Occasion,
} from "@/lib/reservations-data";
import { useSession } from "@/lib/session";
import { toast } from "@/lib/toast";

const HOLD_TABLE_WITHIN_MIN = 90;
const RESERVATIONS_QUERY_KEY = ["reservations"] as const;

export type NewBooking = Omit<Booking, "id" | "status">;

interface ServerReservationDto {
  id: string;
  tableId: string | null;
  tableNo: string | null;
  customerName: string;
  phone: string;
  guests: number;
  startsAt: number;
  endsAt: number;
  status: BookingStatus;
  source: string;
  occasion: string | null;
  note: string;
  depositAmount: number;
  depositPaid: boolean;
}

interface ReservationsState {
  bookings: Booking[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: () => void;
  /** active bookings on the same table + day that overlap the given slot */
  clashes: (b: Pick<Booking, "table" | "day" | "start" | "duration">, ignoreId?: string) => Booking[];
  add: (b: NewBooking, nowMin: number | null) => Booking;
  setStatus: (id: string, status: BookingStatus) => void;
  markDepositPaid: (id: string) => void;
}

const Ctx = createContext<ReservationsState | null>(null);

function startOfLocalDayMs(dayOffset: number): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  return d.getTime();
}

function fromServerReservation(r: ServerReservationDto): Booking {
  const today0 = startOfLocalDayMs(0);
  const startDate = new Date(r.startsAt);
  const bookingDay0 = new Date(startDate);
  bookingDay0.setHours(0, 0, 0, 0);
  const day = Math.round((bookingDay0.getTime() - today0) / 86_400_000);
  const start = startDate.getHours() * 60 + startDate.getMinutes();
  const duration = Math.max(30, Math.round((r.endsAt - r.startsAt) / 60_000));

  return {
    id: r.id,
    name: r.customerName,
    phone: r.phone,
    guests: r.guests,
    day,
    start,
    duration,
    table: r.tableNo ?? "",
    status: r.status,
    source: (r.source as BookingSource) || "Phone",
    occasion: (r.occasion as Occasion | null) ?? undefined,
    note: r.note || undefined,
    deposit: r.depositAmount > 0 ? { amount: r.depositAmount, paid: r.depositPaid } : undefined,
  };
}

export function ReservationsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const enabled = Boolean(session && !session.locked);
  const tables = useTables();

  const query = useQuery({
    queryKey: RESERVATIONS_QUERY_KEY,
    queryFn: () => apiGet<{ reservations: ServerReservationDto[] }>("/api/reservations"),
    enabled,
    staleTime: 15_000,
  });

  const { refetch: queryRefetch } = query;
  const isLoading = enabled && query.isLoading && !query.data;
  const isError = enabled && query.isError && !query.data;
  const error = isError
    ? query.error instanceof Error
      ? query.error
      : new Error("Could not load reservations from the server.")
    : null;
  const refetch = useCallback(() => {
    void queryRefetch();
  }, [queryRefetch]);

  const bookings = useMemo<Booking[]>(
    () => (query.data ? query.data.reservations.map(fromServerReservation) : []),
    [query.data],
  );

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: RESERVATIONS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ["tables"] });
  }, [queryClient]);

  const clashes = useCallback<ReservationsState["clashes"]>(
    (b, ignoreId) =>
      bookings.filter(
        (x) => x.id !== ignoreId && x.table === b.table && x.day === b.day && isActive(x) && overlaps(x, b),
      ),
    [bookings],
  );

  const add = useCallback<ReservationsState["add"]>(
    (b, nowMin) => {
      const startsAt = startOfLocalDayMs(b.day) + b.start * 60_000;
      const endsAt = startsAt + b.duration * 60_000;
      const tempId = `R-${Date.now().toString(36)}`;
      const optimistic: Booking = { ...b, id: tempId, status: "booked" };

      queryClient.setQueryData<{ reservations: ServerReservationDto[] }>(
        RESERVATIONS_QUERY_KEY,
        (prev) =>
          prev
            ? {
                reservations: [
                  ...prev.reservations,
                  {
                    id: tempId,
                    tableId: null,
                    tableNo: b.table,
                    customerName: b.name,
                    phone: b.phone,
                    guests: b.guests,
                    startsAt,
                    endsAt,
                    status: "booked",
                    source: b.source,
                    occasion: b.occasion ?? null,
                    note: b.note ?? "",
                    depositAmount: b.deposit?.amount ?? 0,
                    depositPaid: b.deposit?.paid ?? false,
                  },
                ],
              }
            : prev,
      );

      const table = tables.byNo(b.table);
      if (
        b.day === 0 &&
        nowMin !== null &&
        b.start - nowMin <= HOLD_TABLE_WITHIN_MIN &&
        b.start >= nowMin - 15 &&
        table?.status === "available"
      ) {
        tables.reserve(b.table, { name: b.name, at: fmtMin(b.start), guests: b.guests });
      }

      if (enabled) {
        void apiPost<ServerReservationDto>("/api/reservations", {
          tableNo: b.table || undefined,
          customerName: b.name,
          phone: b.phone,
          guests: b.guests,
          startsAt,
          endsAt,
          source: b.source,
          occasion: b.occasion ?? null,
          note: b.note ?? "",
          depositAmount: b.deposit?.amount ?? 0,
          depositPaid: b.deposit?.paid ?? false,
        })
          .then(() => invalidate())
          .catch((err) => {
            toast.error("Could not save booking", {
              description: err instanceof Error ? err.message : undefined,
            });
            invalidate();
          });
      }

      return optimistic;
    },
    [enabled, invalidate, queryClient, tables],
  );

  const setStatus = useCallback(
    (id: string, status: BookingStatus) => {
      const b = bookings.find((x) => x.id === id);
      if (!b) return;

      queryClient.setQueryData<{ reservations: ServerReservationDto[] }>(
        RESERVATIONS_QUERY_KEY,
        (prev) =>
          prev
            ? {
                reservations: prev.reservations.map((r) => (r.id === id ? { ...r, status } : r)),
              }
            : prev,
      );

      if (b.day === 0) {
        const table = tables.byNo(b.table);
        if (status === "arrived") tables.seat(b.table, b.guests);
        if (
          (status === "no-show" || status === "cancelled") &&
          table?.status === "reserved" &&
          table.reservation?.name === b.name
        ) {
          tables.cancelReservation(b.table);
        }
      }

      if (enabled) {
        void apiPatch(`/api/reservations/${encodeURIComponent(id)}`, { status })
          .then(() => invalidate())
          .catch((err) => {
            toast.error("Could not update reservation", {
              description: err instanceof Error ? err.message : undefined,
            });
            invalidate();
          });
      }
    },
    [bookings, enabled, invalidate, queryClient, tables],
  );

  const markDepositPaid = useCallback(
    (id: string) => {
      const b = bookings.find((x) => x.id === id);
      const nextStatus = b?.status === "booked" ? "confirmed" : b?.status;

      queryClient.setQueryData<{ reservations: ServerReservationDto[] }>(
        RESERVATIONS_QUERY_KEY,
        (prev) =>
          prev
            ? {
                reservations: prev.reservations.map((r) =>
                  r.id === id
                    ? { ...r, depositPaid: true, status: r.status === "booked" ? "confirmed" : r.status }
                    : r,
                ),
              }
            : prev,
      );

      if (enabled) {
        void apiPatch(`/api/reservations/${encodeURIComponent(id)}`, {
          depositPaid: true,
          ...(nextStatus ? { status: nextStatus } : {}),
        })
          .then(() => invalidate())
          .catch((err) => {
            toast.error("Could not mark deposit paid", {
              description: err instanceof Error ? err.message : undefined,
            });
            invalidate();
          });
      }
    },
    [bookings, enabled, invalidate, queryClient],
  );

  return (
    <Ctx.Provider value={{ bookings, isLoading, isError, error, refetch, clashes, add, setStatus, markDepositPaid }}>
      {children}
    </Ctx.Provider>
  );
}

export function useReservations() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useReservations must be used inside <ReservationsProvider>");
  return ctx;
}
