import { and, asc, eq, inArray, or } from "drizzle-orm";
import { newId } from "@/lib/id";
import type { SaveFloorLayoutInput, UpdateTableStatusInput } from "@/lib/validators/tables";
import type { PosDb, PosDbOrTx } from "@/server/db";
import {
  diningTables,
  floorAreas,
  kitchenTickets,
  orders,
  staffMembers,
  type DiningTableRow,
  type FloorAreaRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";

export interface FloorAreaDto {
  id: string;
  branchId: string;
  name: string;
  prefix: string;
  decor: Array<{ label: string; x: number; y: number; w: number; h: number }>;
  sortOrder: number;
  updatedAt: number;
}

export interface DiningTableDto {
  id: string;
  branchId: string;
  areaId: string;
  tableNo: string;
  seats: number;
  cx: number;
  cy: number;
  status: DiningTableRow["status"];
  activeOrderId: string | null;
  activeOrderBillNo: number | null;
  activeOrderStatus: "open" | "parked" | "closed" | "cancelled" | "voided" | null;
  activeOrderTotal: number | null;
  activeOrderPrepaid: boolean;
  mergedIntoTableId: string | null;
  assignedServerId: string | null;
  assignedServerName: string | null;
  guests: number | null;
  seatedAt: number | null;
  qrToken: string;
  updatedAt: number;
}

function parseDecor(raw: string): FloorAreaDto["decor"] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FloorAreaDto["decor"]) : [];
  } catch {
    return [];
  }
}

function toAreaDto(row: FloorAreaRow): FloorAreaDto {
  return {
    id: row.id,
    branchId: row.branchId,
    name: row.name,
    prefix: row.prefix,
    decor: parseDecor(row.decorJson),
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
  };
}

/** Resolves a branch table by either its primary key `id` OR its `tableNo` (case-insensitive). */
export function findBranchTable(
  tx: PosDbOrTx,
  branchId: string,
  idOrNo: string,
): DiningTableRow | undefined {
  const trimmed = idOrNo.trim();
  const byExact = tx
    .select()
    .from(diningTables)
    .where(
      and(
        eq(diningTables.branchId, branchId),
        or(eq(diningTables.id, trimmed), eq(diningTables.tableNo, trimmed.toUpperCase())),
      ),
    )
    .get();
  if (byExact) return byExact;
  return tx
    .select()
    .from(diningTables)
    .where(and(eq(diningTables.branchId, branchId), eq(diningTables.tableNo, trimmed)))
    .get();
}

export function getFloorLayout(db: PosDb, branchId: string): {
  areas: FloorAreaDto[];
  tables: DiningTableDto[];
} {
  const areaRows = db
    .select()
    .from(floorAreas)
    .where(eq(floorAreas.branchId, branchId))
    .orderBy(asc(floorAreas.sortOrder), asc(floorAreas.name))
    .all();

  const tableRows = db
    .select()
    .from(diningTables)
    .where(eq(diningTables.branchId, branchId))
    .orderBy(asc(diningTables.tableNo))
    .all();

  const orderIds = tableRows.flatMap((t) => (t.activeOrderId ? [t.activeOrderId] : []));
  const openOrders = orderIds.length
    ? db
        .select({
          id: orders.id,
          billNo: orders.billNo,
          status: orders.status,
          total: orders.total,
          prepaid: orders.prepaid,
        })
        .from(orders)
        .where(inArray(orders.id, orderIds))
        .all()
    : [];
  const orderMap = new Map(openOrders.map((o) => [o.id, o]));

  const serverIds = [...new Set(tableRows.flatMap((t) => (t.assignedServerId ? [t.assignedServerId] : [])))];
  const staffRows = serverIds.length
    ? db
        .select({ id: staffMembers.id, name: staffMembers.name })
        .from(staffMembers)
        .where(inArray(staffMembers.id, serverIds))
        .all()
    : [];
  const serverMap = new Map(staffRows.map((s) => [s.id, s.name]));

  return {
    areas: areaRows.map(toAreaDto),
    tables: tableRows.map((t) => {
      const ord = t.activeOrderId ? orderMap.get(t.activeOrderId) : undefined;
      return {
        id: t.id,
        branchId: t.branchId,
        areaId: t.areaId,
        tableNo: t.tableNo,
        seats: t.seats,
        cx: t.cx,
        cy: t.cy,
        status: t.status,
        activeOrderId: t.activeOrderId,
        activeOrderBillNo: ord?.billNo ?? null,
        activeOrderStatus: ord?.status ?? null,
        activeOrderTotal: ord?.total ?? null,
        activeOrderPrepaid: ord ? ord.prepaid === 1 : false,
        mergedIntoTableId: t.mergedIntoTableId,
        assignedServerId: t.assignedServerId,
        assignedServerName: t.assignedServerId ? (serverMap.get(t.assignedServerId) ?? null) : null,
        guests: t.guests,
        seatedAt: t.seatedAt,
        qrToken: t.qrToken,
        updatedAt: t.updatedAt,
      };
    }),
  };
}

export function saveFloorLayout(
  db: PosDb,
  opts: { branchId: string; actorId: string; input: SaveFloorLayoutInput },
) {
  return db.transaction((tx) => {
    const now = Date.now();
    const incomingAreaIds = new Set(opts.input.areas.map((a) => a.id));

    for (const [idx, area] of opts.input.areas.entries()) {
      tx.insert(floorAreas)
        .values({
          id: area.id,
          branchId: opts.branchId,
          name: area.name,
          prefix: area.prefix,
          decorJson: JSON.stringify(area.decor),
          sortOrder: idx,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: floorAreas.id,
          set: {
            name: area.name,
            prefix: area.prefix,
            decorJson: JSON.stringify(area.decor),
            sortOrder: idx,
            updatedAt: now,
          },
        })
        .run();
    }

    const existingTables = tx
      .select()
      .from(diningTables)
      .where(eq(diningTables.branchId, opts.branchId))
      .all();
    const existingById = new Map(existingTables.map((t) => [t.id, t]));
    const existingByNo = new Map(existingTables.map((t) => [t.tableNo.toUpperCase(), t]));
    const keptTableIds = new Set<string>();

    for (const t of opts.input.tables) {
      if (!incomingAreaIds.has(t.areaId)) {
        throw new ApiError(400, "INVALID_AREA", `Table "${t.tableNo}" references unknown area "${t.areaId}"`);
      }
      const normNo = t.tableNo.trim().toUpperCase();
      const match = (t.id ? existingById.get(t.id) : undefined) ?? existingByNo.get(normNo);

      if (match) {
        keptTableIds.add(match.id);
        tx.update(diningTables)
          .set({
            areaId: t.areaId,
            tableNo: normNo,
            seats: t.seats,
            cx: t.cx,
            cy: t.cy,
            updatedAt: now,
          })
          .where(eq(diningTables.id, match.id))
          .run();
      } else {
        const id = t.id ?? `${opts.branchId}-${normNo.toLowerCase()}-${newId().slice(0, 6)}`;
        keptTableIds.add(id);
        tx.insert(diningTables)
          .values({
            id,
            branchId: opts.branchId,
            areaId: t.areaId,
            tableNo: normNo,
            seats: t.seats,
            cx: t.cx,
            cy: t.cy,
            status: "available",
            qrToken: `qr-${opts.branchId}-${normNo.toLowerCase()}-${newId().slice(0, 8)}`,
            updatedAt: now,
          })
          .run();
      }
    }

    // Delete removed tables (refuse if occupied with an open order)
    for (const old of existingTables) {
      if (!keptTableIds.has(old.id)) {
        if (old.activeOrderId) {
          throw new ApiError(409, "TABLE_OCCUPIED", `Cannot remove table ${old.tableNo} while it has an open order`);
        }
        tx.delete(diningTables).where(eq(diningTables.id, old.id)).run();
      }
    }

    // Delete removed areas (now that their tables are gone or moved)
    const existingAreas = tx
      .select()
      .from(floorAreas)
      .where(eq(floorAreas.branchId, opts.branchId))
      .all();
    for (const oldArea of existingAreas) {
      if (!incomingAreaIds.has(oldArea.id)) {
        tx.delete(floorAreas).where(eq(floorAreas.id, oldArea.id)).run();
      }
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "floor_layout_saved",
      entityType: "floor_layout",
      summary: `Saved floor layout (${opts.input.areas.length} areas, ${opts.input.tables.length} tables)`,
    });

    return getFloorLayout(tx as unknown as PosDb, opts.branchId);
  });
}

export function updateTableStatus(
  db: PosDb,
  opts: { branchId: string; actorId: string; tableId: string; input: UpdateTableStatusInput },
) {
  return db.transaction((tx) => {
    const table = findBranchTable(tx, opts.branchId, opts.tableId);
    if (!table) {
      throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${opts.tableId}" not found`);
    }

    const now = Date.now();
    const s = opts.input.status;
    const isFree = s === "available" || s === "cleaning";
    if (isFree && table.activeOrderId) {
      const activeOrder = tx
        .select({
          id: orders.id,
          billNo: orders.billNo,
          status: orders.status,
          total: orders.total,
        })
        .from(orders)
        .where(and(eq(orders.id, table.activeOrderId), eq(orders.branchId, opts.branchId)))
        .get();
      if (activeOrder && (activeOrder.status === "open" || activeOrder.status === "parked")) {
        throw new ApiError(
          409,
          "UNPAID_ORDER_EXISTS",
          `Table ${table.tableNo} has an unpaid order (#${activeOrder.billNo}, Rs ${activeOrder.total}). Settle or cancel it before clearing.`,
          {
            orderId: activeOrder.id,
            billNo: activeOrder.billNo,
            total: activeOrder.total,
          },
        );
      }
    }
    const values: Partial<typeof diningTables.$inferInsert> = {
      status: s,
      updatedAt: now,
    };

    if (s === "occupied") {
      values.guests = opts.input.guests ?? table.guests ?? 2;
      values.seatedAt = table.seatedAt ?? now;
      values.assignedServerId = opts.input.assignedServerId ?? table.assignedServerId ?? opts.actorId;
    } else if (isFree) {
      values.guests = null;
      values.seatedAt = null;
      values.assignedServerId = null;
      values.activeOrderId = null;
      values.mergedIntoTableId = null;
    } else {
      if (opts.input.guests !== undefined) values.guests = opts.input.guests;
      if (opts.input.assignedServerId !== undefined) values.assignedServerId = opts.input.assignedServerId;
    }

    tx.update(diningTables).set(values).where(eq(diningTables.id, table.id)).run();

    // Freeing a primary table also unmerges any secondary tables attached to it
    if (isFree) {
      tx.update(diningTables)
        .set({
          status: s,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.mergedIntoTableId, table.id))
        .run();
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "table_status_changed",
      entityType: "dining_table",
      entityId: table.id,
      summary: `Table ${table.tableNo} marked ${s}`,
    });

    return tx.select().from(diningTables).where(eq(diningTables.id, table.id)).get()!;
  });
}

export function transferTable(
  db: PosDb,
  opts: { branchId: string; actorId: string; fromTableId: string; toTableId: string },
) {
  return db.transaction((tx) => {
    const src = findBranchTable(tx, opts.branchId, opts.fromTableId);
    const dst = findBranchTable(tx, opts.branchId, opts.toTableId);
    if (!src) throw new ApiError(404, "TABLE_NOT_FOUND", `Source table "${opts.fromTableId}" not found`);
    if (!dst) throw new ApiError(404, "TABLE_NOT_FOUND", `Target table "${opts.toTableId}" not found`);
    if (src.id === dst.id) {
      throw new ApiError(400, "SAME_TABLE", "Source and destination tables must be different");
    }
    if (dst.activeOrderId || dst.status === "occupied" || dst.status === "billing") {
      throw new ApiError(409, "TARGET_TABLE_OCCUPIED", `Table ${dst.tableNo} is already occupied`);
    }

    const now = Date.now();
    tx.update(diningTables)
      .set({
        status: src.status === "billing" ? "billing" : "occupied",
        activeOrderId: src.activeOrderId,
        guests: src.guests,
        seatedAt: src.seatedAt ?? now,
        assignedServerId: src.assignedServerId,
        mergedIntoTableId: null,
        updatedAt: now,
      })
      .where(eq(diningTables.id, dst.id))
      .run();

    tx.update(diningTables)
      .set({
        status: "cleaning",
        activeOrderId: null,
        guests: null,
        seatedAt: null,
        assignedServerId: null,
        mergedIntoTableId: null,
        updatedAt: now,
      })
      .where(eq(diningTables.id, src.id))
      .run();

    // Repoint any tables merged into src to dst
    tx.update(diningTables)
      .set({ mergedIntoTableId: dst.id, updatedAt: now })
      .where(eq(diningTables.mergedIntoTableId, src.id))
      .run();

    if (src.activeOrderId) {
      tx.update(orders)
        .set({ tableId: dst.id, tableNo: dst.tableNo, updatedAt: now })
        .where(eq(orders.id, src.activeOrderId))
        .run();

      tx.update(kitchenTickets)
        .set({ sourceLabel: `Dine-in · ${dst.tableNo}` })
        .where(eq(kitchenTickets.orderId, src.activeOrderId))
        .run();
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "table_transferred",
      entityType: "dining_table",
      entityId: dst.id,
      summary: `Transferred Table ${src.tableNo} -> Table ${dst.tableNo}`,
      meta: { fromTableId: src.id, toTableId: dst.id, orderId: src.activeOrderId },
    });

    return {
      fromTableId: src.id,
      fromTableNo: src.tableNo,
      toTableId: dst.id,
      toTableNo: dst.tableNo,
      orderId: src.activeOrderId,
    };
  });
}

export function mergeTables(
  db: PosDb,
  opts: { branchId: string; actorId: string; primaryTableId: string; secondaryTableIds: string[] },
) {
  return db.transaction((tx) => {
    const primary = findBranchTable(tx, opts.branchId, opts.primaryTableId);
    if (!primary) {
      throw new ApiError(404, "TABLE_NOT_FOUND", `Primary table "${opts.primaryTableId}" not found`);
    }

    const now = Date.now();
    const merged: Array<{ id: string; tableNo: string }> = [];

    for (const secRef of opts.secondaryTableIds) {
      const sec = findBranchTable(tx, opts.branchId, secRef);
      if (!sec) {
        throw new ApiError(404, "TABLE_NOT_FOUND", `Table "${secRef}" not found`);
      }
      if (sec.id === primary.id) continue;
      if (sec.activeOrderId) {
        throw new ApiError(
          409,
          "TABLE_HAS_OPEN_ORDER",
          `Table ${sec.tableNo} already has its own open order and cannot be merged`,
        );
      }

      tx.update(diningTables)
        .set({
          mergedIntoTableId: primary.id,
          status: primary.status === "billing" ? "billing" : "occupied",
          seatedAt: primary.seatedAt ?? now,
          assignedServerId: primary.assignedServerId,
          updatedAt: now,
        })
        .where(eq(diningTables.id, sec.id))
        .run();

      merged.push({ id: sec.id, tableNo: sec.tableNo });
    }

    if (primary.status === "available" || primary.status === "reserved" || primary.status === "cleaning") {
      tx.update(diningTables)
        .set({ status: "occupied", seatedAt: primary.seatedAt ?? now, updatedAt: now })
        .where(eq(diningTables.id, primary.id))
        .run();
    }

    writeAuditLog(tx, {
      branchId: opts.branchId,
      actorId: opts.actorId,
      kind: "tables_merged",
      entityType: "dining_table",
      entityId: primary.id,
      summary: `Merged ${merged.map((m) => m.tableNo).join(", ")} into Table ${primary.tableNo}`,
      meta: { primaryTableId: primary.id, secondaryTableIds: merged.map((m) => m.id) },
    });

    return {
      primaryTableId: primary.id,
      primaryTableNo: primary.tableNo,
      mergedTables: merged,
    };
  });
}
