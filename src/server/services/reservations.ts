import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { newId } from "@/lib/id";
import type { CreateReservationInput, UpdateReservationInput } from "@/lib/validators/tables";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx } from "@/server/db";
import { diningTables, orders, reservations, type ReservationRow } from "@/server/db/schema";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { getOpenShift, requireOpenShift } from "./shifts";
import { findBranchTable } from "./tables";

const ACTIVE_RESERVATION_STATUSES = ["booked", "confirmed", "arrived"] as const;

export const depositMethodSchema = z.enum(["Cash", "Card", "JazzCash", "Easypaisa", "Bank"]);

export const recordReservationDepositSchema = z.object({
  amount: z.number().int().min(1).max(1_000_000),
  method: depositMethodSchema,
});

export type RecordReservationDepositInput = z.infer<typeof recordReservationDepositSchema>;

export interface ReservationDto {
  id: string;
  branchId: string;
  tableId: string | null;
  tableNo: string | null;
  customerId: string | null;
  linkedOrderId: string | null;
  customerName: string;
  phone: string;
  guests: number;
  startsAt: number;
  endsAt: number;
  status: ReservationRow["status"];
  source: string;
  occasion: string | null;
  note: string;
  depositAmount: number;
  depositPaid: boolean;
  depositMethod: ReservationRow["depositMethod"];
  depositPaidAt: number | null;
  depositShiftId: string | null;
  depositAppliedOrderId: string | null;
  depositRefundedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ReservationDepositCredit {
  reservationId: string;
  amount: number;
  method: ReservationRow["depositMethod"];
  paidAt: number | null;
  customerName: string;
}

function toDto(row: ReservationRow, tableNo: string | null): ReservationDto {
  return {
    id: row.id,
    branchId: row.branchId,
    tableId: row.tableId,
    tableNo,
    customerId: row.customerId ?? null,
    linkedOrderId: row.linkedOrderId ?? null,
    customerName: row.customerName,
    phone: row.phone,
    guests: row.guests,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    status: row.status,
    source: row.source,
    occasion: row.occasion,
    note: row.note,
    depositAmount: row.depositAmount,
    depositPaid: row.depositPaid === 1,
    depositMethod: row.depositMethod ?? null,
    depositPaidAt: row.depositPaidAt ?? null,
    depositShiftId: row.depositShiftId ?? null,
    depositAppliedOrderId: row.depositAppliedOrderId ?? null,
    depositRefundedAt: row.depositRefundedAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function assertNoOverlap(
  tx: PosDbOrTx,
  opts: {
    branchId: string;
    tableId: string;
    startsAt: number;
    endsAt: number;
    excludeId?: string;
  },
): void {
  const conditions = [
    eq(reservations.branchId, opts.branchId),
    eq(reservations.tableId, opts.tableId),
    inArray(reservations.status, [...ACTIVE_RESERVATION_STATUSES]),
    lt(reservations.startsAt, opts.endsAt),
    gt(reservations.endsAt, opts.startsAt),
  ];
  if (opts.excludeId) {
    conditions.push(ne(reservations.id, opts.excludeId));
  }

  const clash = tx
    .select({ id: reservations.id, customerName: reservations.customerName })
    .from(reservations)
    .where(and(...conditions))
    .get();

  if (clash) {
    throw new ApiError(
      409,
      "RESERVATION_OVERLAP",
      `This table already has an overlapping booking (${clash.customerName})`,
      { conflictingReservationId: clash.id },
    );
  }
}

export function listReservations(
  db: PosDb,
  branchId: string,
  opts: { from?: number; to?: number } = {},
): ReservationDto[] {
  const conditions = [eq(reservations.branchId, branchId)];
  if (opts.from !== undefined) {
    conditions.push(gte(reservations.startsAt, opts.from));
  }
  if (opts.to !== undefined) {
    conditions.push(lte(reservations.startsAt, opts.to));
  }

  const rows = db
    .select({
      reservation: reservations,
      tableNo: diningTables.tableNo,
    })
    .from(reservations)
    .leftJoin(diningTables, eq(reservations.tableId, diningTables.id))
    .where(and(...conditions))
    .orderBy(asc(reservations.startsAt))
    .all();

  return rows.map((r) => toDto(r.reservation, r.tableNo ?? null));
}

export function createReservation(
  db: PosDb,
  opts: { branchId: string; actorId: string; input: CreateReservationInput },
): ReservationDto {
  const created = db.transaction((tx) => {
    const p = opts.input;
    const tableRef = p.tableId ?? p.tableNo;
    let tableId: string | null = null;
    let tableNo: string | null = null;

    if (tableRef) {
      const table = findBranchTable(tx, opts.branchId, tableRef);
      if (!table) {
        throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${tableRef}" not found`);
      }
      assertNoOverlap(tx, {
        branchId: opts.branchId,
        tableId: table.id,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
      });
      tableId = table.id;
      tableNo = table.tableNo;
    }

    const now = Date.now();
    const id = newId();
    tx.insert(reservations)
      .values({
        id,
        branchId: opts.branchId,
        tableId,
        customerName: p.customerName,
        phone: p.phone,
        guests: p.guests,
        startsAt: p.startsAt,
        endsAt: p.endsAt,
        status: "booked",
        source: p.source,
        occasion: p.occasion ?? null,
        note: p.note,
        depositAmount: p.depositAmount,
        depositPaid: p.depositPaid ? 1 : 0,
        depositPaidAt: p.depositPaid ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // If booking starts within the next 90 minutes and table is free, mark table reserved
    if (tableId && p.startsAt <= now + 90 * 60_000 && p.endsAt >= now) {
      tx.update(diningTables)
        .set({ status: "reserved", updatedAt: now })
        .where(and(eq(diningTables.id, tableId), eq(diningTables.status, "available")))
        .run();
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "reservation_created",
      entityType: "reservation",
      entityId: id,
      summary: `Booked ${tableNo ? `Table ${tableNo} for ` : ""}${p.customerName} (${p.guests} guests)`,
    });

    const row = tx.select().from(reservations).where(eq(reservations.id, id)).get()!;
    return toDto(row, tableNo);
  });

  publishPosEvent(opts.branchId, "reservation.updated", {
    reservationId: created.id,
    action: "created",
    tableId: created.tableId,
  });

  return created;
}

export function updateReservation(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string; patch: UpdateReservationInput },
): ReservationDto {
  const updated = db.transaction((tx) => {
    const existing = tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.id, opts.id), eq(reservations.branchId, opts.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "RESERVATION_NOT_FOUND", `Reservation "${opts.id}" not found`);
    }

    const p = opts.patch;
    let nextTableId = existing.tableId;
    let nextTableNo: string | null = null;

    if (p.tableId !== undefined || p.tableNo !== undefined) {
      const ref = p.tableId ?? p.tableNo;
      if (ref === null || ref === "") {
        nextTableId = null;
      } else if (ref) {
        const table = findBranchTable(tx, opts.branchId, ref);
        if (!table) {
          throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${ref}" not found`);
        }
        nextTableId = table.id;
        nextTableNo = table.tableNo;
      }
    } else if (nextTableId) {
      const existingTable = tx
        .select({ tableNo: diningTables.tableNo })
        .from(diningTables)
        .where(eq(diningTables.id, nextTableId))
        .get();
      nextTableNo = existingTable?.tableNo ?? null;
    }

    const nextStartsAt = p.startsAt ?? existing.startsAt;
    const nextEndsAt = p.endsAt ?? existing.endsAt;
    if (nextEndsAt <= nextStartsAt) {
      throw new ApiError(400, "INVALID_TIME_RANGE", "Reservation end time must be after start time");
    }

    const nextStatus = p.status ?? existing.status;
    const isNextActive = (ACTIVE_RESERVATION_STATUSES as readonly string[]).includes(nextStatus);
    if (nextTableId && isNextActive) {
      assertNoOverlap(tx, {
        branchId: opts.branchId,
        tableId: nextTableId,
        startsAt: nextStartsAt,
        endsAt: nextEndsAt,
        excludeId: existing.id,
      });
    }

    const now = Date.now();
    const values: Partial<typeof reservations.$inferInsert> = {
      tableId: nextTableId,
      startsAt: nextStartsAt,
      endsAt: nextEndsAt,
      status: nextStatus,
      updatedAt: now,
    };
    if (p.customerName !== undefined) values.customerName = p.customerName;
    if (p.phone !== undefined) values.phone = p.phone;
    if (p.guests !== undefined) values.guests = p.guests;
    if (p.source !== undefined) values.source = p.source;
    if (p.occasion !== undefined) values.occasion = p.occasion;
    if (p.note !== undefined) values.note = p.note;
    if (p.depositAmount !== undefined) values.depositAmount = p.depositAmount;
    if (p.depositPaid !== undefined) {
      values.depositPaid = p.depositPaid ? 1 : 0;
      if (p.depositPaid && !existing.depositPaidAt) values.depositPaidAt = now;
    }

    tx.update(reservations).set(values).where(eq(reservations.id, existing.id)).run();

    // Sync table floor state on arrival or cancellation/no-show
    if (nextTableId && nextStatus === "arrived" && existing.status !== "arrived") {
      tx.update(diningTables)
        .set({
          status: "occupied",
          guests: p.guests ?? existing.guests,
          seatedAt: now,
          assignedServerId: opts.actorId,
          updatedAt: now,
        })
        .where(eq(diningTables.id, nextTableId))
        .run();
    } else if (
      nextTableId &&
      (nextStatus === "cancelled" || nextStatus === "no-show") &&
      existing.status !== nextStatus
    ) {
      tx.update(diningTables)
        .set({ status: "available", updatedAt: now })
        .where(and(eq(diningTables.id, nextTableId), eq(diningTables.status, "reserved")))
        .run();
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "reservation_updated",
      entityType: "reservation",
      entityId: existing.id,
      summary: `Updated reservation for ${p.customerName ?? existing.customerName} (${nextStatus})`,
    });

    const row = tx.select().from(reservations).where(eq(reservations.id, existing.id)).get()!;
    return toDto(row, nextTableNo);
  });

  publishPosEvent(opts.branchId, "reservation.updated", {
    reservationId: updated.id,
    action: "updated",
    status: updated.status,
    tableId: updated.tableId,
  });

  return updated;
}

/**
 * Records a verified deposit payment on a reservation.
 * Cash deposits strictly require an open shift so drawer cash reconciles in the Z-report.
 */
export function recordReservationDeposit(
  db: PosDb,
  opts: { auth: AuthContext; id: string; input: RecordReservationDepositInput },
): ReservationDto {
  const updated = db.transaction((tx) => {
    const { auth, id, input } = opts;
    const existing = tx
      .select()
      .from(reservations)
      .where(and(eq(reservations.id, id), eq(reservations.branchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "RESERVATION_NOT_FOUND", `Reservation "${id}" not found`);
    }
    if (existing.status === "cancelled" || existing.status === "no-show") {
      throw new ApiError(
        409,
        "RESERVATION_CLOSED",
        "Cannot record a deposit for a cancelled or no-show reservation",
      );
    }
    if (existing.depositPaid === 1 && existing.depositPaidAt !== null) {
      throw new ApiError(
        409,
        "DEPOSIT_ALREADY_PAID",
        "Deposit has already been recorded for this reservation",
      );
    }

    const openShift =
      input.method === "Cash"
        ? requireOpenShift(tx, auth.branchId)
        : getOpenShift(tx, auth.branchId);

    const now = Date.now();
    const nextStatus = existing.status === "booked" ? "confirmed" : existing.status;

    tx.update(reservations)
      .set({
        depositAmount: input.amount,
        depositPaid: 1,
        depositMethod: input.method,
        depositPaidAt: now,
        depositShiftId: openShift?.id ?? null,
        status: nextStatus,
        updatedAt: now,
      })
      .where(eq(reservations.id, existing.id))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "reservation_deposit_paid",
      entityType: "reservation",
      entityId: existing.id,
      amount: input.amount,
      summary: `Recorded Rs ${input.amount} (${input.method}) deposit for ${existing.customerName}`,
      meta: {
        method: input.method,
        shiftId: openShift?.id ?? null,
        previousStatus: existing.status,
        nextStatus,
      },
    });

    const row = tx.select().from(reservations).where(eq(reservations.id, existing.id)).get()!;
    const tableNo = row.tableId
      ? (tx
          .select({ tableNo: diningTables.tableNo })
          .from(diningTables)
          .where(eq(diningTables.id, row.tableId))
          .get()?.tableNo ?? null)
      : null;

    return toDto(row, tableNo);
  });

  publishPosEvent(opts.auth.branchId, "reservation.updated", {
    reservationId: updated.id,
    action: "deposit",
    tableId: updated.tableId,
    depositAmount: updated.depositAmount,
    depositMethod: updated.depositMethod,
  });

  return updated;
}

/**
 * Looks up an unapplied, unrefunded paid reservation deposit applicable to an order.
 * Checks explicit `linkedOrderId` first, then falls back to an `arrived` reservation on the same table.
 */
export function getReservationDepositCreditForOrder(
  dbOrTx: PosDbOrTx,
  branchId: string,
  orderId: string,
): ReservationDepositCredit | null {
  const direct = dbOrTx
    .select({
      id: reservations.id,
      depositAmount: reservations.depositAmount,
      depositMethod: reservations.depositMethod,
      depositPaidAt: reservations.depositPaidAt,
      customerName: reservations.customerName,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.branchId, branchId),
        eq(reservations.linkedOrderId, orderId),
        eq(reservations.depositPaid, 1),
        gt(reservations.depositAmount, 0),
        isNull(reservations.depositAppliedOrderId),
        isNull(reservations.depositRefundedAt),
      ),
    )
    .orderBy(desc(reservations.depositPaidAt))
    .get();

  if (direct) {
    return {
      reservationId: direct.id,
      amount: direct.depositAmount,
      method: direct.depositMethod ?? null,
      paidAt: direct.depositPaidAt ?? null,
      customerName: direct.customerName,
    };
  }

  const orderRow = dbOrTx
    .select({ tableId: orders.tableId })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.branchId, branchId)))
    .get();

  if (!orderRow?.tableId) {
    return null;
  }

  const byTable = dbOrTx
    .select({
      id: reservations.id,
      depositAmount: reservations.depositAmount,
      depositMethod: reservations.depositMethod,
      depositPaidAt: reservations.depositPaidAt,
      customerName: reservations.customerName,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.branchId, branchId),
        eq(reservations.tableId, orderRow.tableId),
        eq(reservations.status, "arrived"),
        eq(reservations.depositPaid, 1),
        gt(reservations.depositAmount, 0),
        isNull(reservations.depositAppliedOrderId),
        isNull(reservations.depositRefundedAt),
      ),
    )
    .orderBy(desc(reservations.depositPaidAt))
    .get();

  if (!byTable) return null;

  return {
    reservationId: byTable.id,
    amount: byTable.depositAmount,
    method: byTable.depositMethod ?? null,
    paidAt: byTable.depositPaidAt ?? null,
    customerName: byTable.customerName,
  };
}
