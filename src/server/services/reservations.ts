import { and, asc, eq, gt, inArray, lt, ne } from "drizzle-orm";
import { newId } from "@/lib/id";
import type { CreateReservationInput, UpdateReservationInput } from "@/lib/validators/tables";
import type { PosDb, PosDbOrTx } from "@/server/db";
import { diningTables, reservations, type ReservationRow } from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { findBranchTable } from "./tables";

const ACTIVE_RESERVATION_STATUSES = ["booked", "confirmed", "arrived"] as const;

export interface ReservationDto {
  id: string;
  branchId: string;
  tableId: string | null;
  tableNo: string | null;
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
  createdAt: number;
  updatedAt: number;
}

function toDto(row: ReservationRow, tableNo: string | null): ReservationDto {
  return {
    id: row.id,
    branchId: row.branchId,
    tableId: row.tableId,
    tableNo,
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

export function listReservations(db: PosDb, branchId: string): ReservationDto[] {
  const rows = db
    .select({
      reservation: reservations,
      tableNo: diningTables.tableNo,
    })
    .from(reservations)
    .leftJoin(diningTables, eq(reservations.tableId, diningTables.id))
    .where(eq(reservations.branchId, branchId))
    .orderBy(asc(reservations.startsAt))
    .all();

  return rows.map((r) => toDto(r.reservation, r.tableNo ?? null));
}

export function createReservation(
  db: PosDb,
  opts: { branchId: string; actorId: string; input: CreateReservationInput },
): ReservationDto {
  return db.transaction((tx) => {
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

    const created = tx.select().from(reservations).where(eq(reservations.id, id)).get()!;
    return toDto(created, tableNo);
  });
}

export function updateReservation(
  db: PosDb,
  opts: { branchId: string; actorId: string; id: string; patch: UpdateReservationInput },
): ReservationDto {
  return db.transaction((tx) => {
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
    if (p.depositPaid !== undefined) values.depositPaid = p.depositPaid ? 1 : 0;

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

    const updated = tx.select().from(reservations).where(eq(reservations.id, existing.id)).get()!;
    return toDto(updated, nextTableNo);
  });
}
