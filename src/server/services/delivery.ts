import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type {
  CreateDeliveryZoneInput,
  DispatchStatus,
  SettleRiderCodInput,
  UpdateDeliveryZoneInput,
  UpdateDispatchInput,
} from "@/lib/validators/delivery";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  cashDrawerMoves,
  deliveryZones,
  kitchenTickets,
  orderLines,
  orderPayments,
  orders,
  riderSettlements,
  settings,
  shifts,
  staffMembers,
  type DeliveryZoneRow,
  type KitchenTicketRow,
  type OrderRow,
  type RiderSettlementRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { buildShiftReport, getOpenShift, requireOpenShift } from "./shifts";
import { deductStockForEvent } from "./stock";

export interface DeliveryZoneDto {
  id: string;
  branchId: string;
  name: string;
  fee: number;
  minOrder: number;
  freeAbove: number | null;
  etaMins: number;
  active: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface DeliveryRiderDto {
  id: string;
  empId: string;
  name: string;
  phone: string;
  activeCount: number;
}

export type KitchenReadinessStatus =
  | "none"
  | "new"
  | "preparing"
  | "ready"
  | "handed"
  | "served";

export interface DeliveryBoardOrderDto {
  id: string;
  billNo: number;
  serviceType: "delivery" | "foodpanda";
  status: OrderRow["status"];
  customerName: string;
  deliveryPhone: string;
  deliveryAddress: string;
  deliveryZoneId: string | null;
  zoneName: string | null;
  deliveryNotes: string;
  riderId: string | null;
  riderName: string | null;
  dispatchStatus: DispatchStatus;
  kitchenStatus: KitchenReadinessStatus;
  kitchenReady: boolean;
  ticketCount: number;
  readyTicketCount: number;
  itemCount: number;
  total: number;
  deliveryFee: number;
  codExpected: number;
  codCollected: number | null;
  prepaid: boolean;
  riderSettlementId: string | null;
  businessDate: string;
  openedAt: number;
  assignedAt: number | null;
  dispatchedAt: number | null;
  deliveredAt: number | null;
  closedAt: number | null;
  updatedAt: number;
}

export interface DeliveryBoardDto {
  businessDate: string;
  orders: DeliveryBoardOrderDto[];
  riders: DeliveryRiderDto[];
}

export interface RiderCodOrderDto {
  id: string;
  billNo: number;
  customerName: string;
  deliveryPhone: string;
  deliveryAddress: string;
  zoneName: string | null;
  total: number;
  codExpected: number;
  codCollected: number | null;
  deliveredAt: number | null;
  openedAt: number;
  businessDate: string;
}

export interface RiderSettlementDto {
  id: string;
  branchId: string;
  shiftId: string;
  riderId: string;
  riderName: string | null;
  businessDate: string;
  orderCount: number;
  expectedCash: number;
  submittedCash: number;
  variance: number;
  cashDrawerMoveId: string | null;
  settledById: string;
  settledByName: string | null;
  note: string;
  settledAt: number;
  createdAt: number;
}

export interface RiderCodSummaryEntryDto {
  riderId: string;
  riderEmpId: string;
  riderName: string;
  riderPhone: string;
  unsettledCount: number;
  expectedCash: number;
  unsettledOrders: RiderCodOrderDto[];
  settledCash: number;
  settlements: RiderSettlementDto[];
}

export interface RiderCodSummaryDto {
  shiftId: string | null;
  shiftStatus: "open" | "closed" | null;
  shiftKind: "day" | "afternoon" | "night" | null;
  shiftBusinessDate: string | null;
  shiftOpenedAt: number | null;
  shiftExpectedCash: number | null;
  riders: RiderCodSummaryEntryDto[];
  totalUnsettledOrders: number;
  totalExpectedCash: number;
  totalSettledCash: number;
  totalVariance: number;
  unassignedCodOrdersCount: number;
  settlements: RiderSettlementDto[];
  recentShifts: Array<{
    id: string;
    shiftKind: "day" | "afternoon" | "night";
    businessDate: string;
    status: "open" | "closed";
    openedAt: number;
  }>;
}

export interface SettleRiderCodResult {
  settlement: RiderSettlementDto;
  orderIds: string[];
  shiftId: string;
  shiftExpectedCash: number;
}

const KITCHEN_STAGE_RANK: Record<KitchenTicketRow["status"], number> = {
  new: 0,
  preparing: 1,
  ready: 2,
  handed: 3,
  served: 4,
};

const DISPATCH_SORT_RANK: Record<DispatchStatus, number> = {
  pending: 0,
  assigned: 1,
  out_for_delivery: 2,
  failed: 3,
  delivered: 4,
};

function toZoneDto(row: DeliveryZoneRow): DeliveryZoneDto {
  return {
    id: row.id,
    branchId: row.branchId,
    name: row.name,
    fee: row.fee,
    minOrder: row.minOrder,
    freeAbove: row.freeAbove,
    etaMins: row.etaMins,
    active: row.active === 1,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function getBranchDayClosesAt(dbOrTx: PosDbOrTx, branchId: string): string {
  const row = dbOrTx
    .select({ dayClosesAt: settings.dayClosesAt })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  return row?.dayClosesAt || "04:00";
}

function loadStaffNameMap(
  dbOrTx: PosDbOrTx,
  ids: ReadonlyArray<string | null | undefined>,
): Map<string, string> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = dbOrTx
    .select({ id: staffMembers.id, name: staffMembers.name })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function loadZoneNameMap(
  dbOrTx: PosDbOrTx,
  branchId: string,
): Map<string, string> {
  const rows = dbOrTx
    .select({ id: deliveryZones.id, name: deliveryZones.name })
    .from(deliveryZones)
    .where(eq(deliveryZones.branchId, branchId))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function toSettlementDto(
  row: RiderSettlementRow,
  staffNames: Map<string, string>,
): RiderSettlementDto {
  return {
    id: row.id,
    branchId: row.branchId,
    shiftId: row.shiftId,
    riderId: row.riderId,
    riderName: staffNames.get(row.riderId) ?? null,
    businessDate: row.businessDate,
    orderCount: row.orderCount,
    expectedCash: row.expectedCash,
    submittedCash: row.submittedCash,
    variance: row.variance,
    cashDrawerMoveId: row.cashDrawerMoveId,
    settledById: row.settledById,
    settledByName: staffNames.get(row.settledById) ?? null,
    note: row.note,
    settledAt: row.settledAt,
    createdAt: row.createdAt,
  };
}

function appendDeliveryNote(existing: string, addition: string): string {
  const cleanAdd = addition.trim();
  if (!cleanAdd) return existing;
  const cleanExisting = existing.trim();
  if (!cleanExisting) return cleanAdd.slice(0, 500);
  if (cleanExisting.includes(cleanAdd)) return cleanExisting.slice(0, 500);
  return `${cleanExisting} · ${cleanAdd}`.slice(0, 500);
}

function summarizeKitchenReadiness(kotTickets: ReadonlyArray<KitchenTicketRow>): {
  kitchenStatus: KitchenReadinessStatus;
  kitchenReady: boolean;
  ticketCount: number;
  readyTicketCount: number;
} {
  if (kotTickets.length === 0) {
    return {
      kitchenStatus: "none",
      kitchenReady: false,
      ticketCount: 0,
      readyTicketCount: 0,
    };
  }
  let lowestStatus: KitchenTicketRow["status"] = kotTickets[0].status;
  let readyTicketCount = 0;
  for (const t of kotTickets) {
    if (KITCHEN_STAGE_RANK[t.status] < KITCHEN_STAGE_RANK[lowestStatus]) {
      lowestStatus = t.status;
    }
    if (t.status === "ready" || t.status === "handed" || t.status === "served") {
      readyTicketCount += 1;
    }
  }
  return {
    kitchenStatus: lowestStatus,
    kitchenReady: readyTicketCount === kotTickets.length,
    ticketCount: kotTickets.length,
    readyTicketCount,
  };
}

function buildBoardOrderDto(
  order: OrderRow,
  opts: {
    zoneNames: Map<string, string>;
    staffNames: Map<string, string>;
    kotTickets: ReadonlyArray<KitchenTicketRow>;
    itemCount: number;
  },
): DeliveryBoardOrderDto {
  const readiness = summarizeKitchenReadiness(opts.kotTickets);
  return {
    id: order.id,
    billNo: order.billNo,
    serviceType: order.serviceType === "foodpanda" ? "foodpanda" : "delivery",
    status: order.status,
    customerName: order.customerName,
    deliveryPhone: order.deliveryPhone,
    deliveryAddress: order.deliveryAddress,
    deliveryZoneId: order.deliveryZoneId,
    zoneName: order.deliveryZoneId
      ? (opts.zoneNames.get(order.deliveryZoneId) ?? null)
      : null,
    deliveryNotes: order.deliveryNotes,
    riderId: order.riderId,
    riderName: order.riderId ? (opts.staffNames.get(order.riderId) ?? null) : null,
    dispatchStatus: order.dispatchStatus ?? "pending",
    kitchenStatus: readiness.kitchenStatus,
    kitchenReady: readiness.kitchenReady,
    ticketCount: readiness.ticketCount,
    readyTicketCount: readiness.readyTicketCount,
    itemCount: opts.itemCount,
    total: order.total,
    deliveryFee: order.deliveryFee,
    codExpected: order.codExpected,
    codCollected: order.codCollected,
    prepaid: order.prepaid === 1,
    riderSettlementId: order.riderSettlementId,
    businessDate: order.businessDate,
    openedAt: order.openedAt,
    assignedAt: order.assignedAt,
    dispatchedAt: order.dispatchedAt,
    deliveredAt: order.deliveredAt,
    closedAt: order.closedAt,
    updatedAt: order.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Delivery Zones CRUD & Pricing Helper
// ---------------------------------------------------------------------------

export function listDeliveryZones(
  dbOrTx: PosDbOrTx,
  branchId: string,
  opts: { activeOnly?: boolean } = {},
): DeliveryZoneDto[] {
  const where = opts.activeOnly
    ? and(eq(deliveryZones.branchId, branchId), eq(deliveryZones.active, 1))
    : eq(deliveryZones.branchId, branchId);
  const rows = dbOrTx
    .select()
    .from(deliveryZones)
    .where(where)
    .orderBy(asc(deliveryZones.sortOrder), asc(deliveryZones.name))
    .all();
  return rows.map(toZoneDto);
}

export function createDeliveryZone(
  db: PosDb,
  opts: { auth: AuthContext; input: CreateDeliveryZoneInput },
): DeliveryZoneDto {
  const { auth, input } = opts;
  return db.transaction((tx) => {
    const duplicate = tx
      .select({ id: deliveryZones.id })
      .from(deliveryZones)
      .where(
        and(
          eq(deliveryZones.branchId, auth.branchId),
          sql`lower(${deliveryZones.name}) = lower(${input.name})`,
        ),
      )
      .get();
    if (duplicate) {
      throw new ApiError(
        409,
        "ZONE_DUPLICATE",
        `A delivery zone named "${input.name}" already exists`,
      );
    }

    const now = Date.now();
    const id = newId();
    tx.insert(deliveryZones)
      .values({
        id,
        branchId: auth.branchId,
        name: input.name,
        fee: input.fee,
        minOrder: input.minOrder,
        freeAbove: input.freeAbove,
        etaMins: input.etaMins,
        active: input.active ? 1 : 0,
        sortOrder: input.sortOrder,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const created = tx
      .select()
      .from(deliveryZones)
      .where(eq(deliveryZones.id, id))
      .get()!;

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "delivery_zone_created",
      entityType: "delivery_zone",
      entityId: id,
      amount: input.fee,
      summary: `Created delivery zone "${input.name}" (Rs ${input.fee})`,
      meta: {
        name: input.name,
        fee: input.fee,
        minOrder: input.minOrder,
        freeAbove: input.freeAbove,
        etaMins: input.etaMins,
        active: input.active,
      },
    });

    return toZoneDto(created);
  });
}

export function updateDeliveryZone(
  db: PosDb,
  opts: { auth: AuthContext; zoneId: string; input: UpdateDeliveryZoneInput },
): DeliveryZoneDto {
  const { auth, zoneId, input } = opts;
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(deliveryZones)
      .where(and(eq(deliveryZones.id, zoneId), eq(deliveryZones.branchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "ZONE_NOT_FOUND", `Delivery zone "${zoneId}" not found`);
    }

    if (input.name !== undefined && input.name.toLowerCase() !== existing.name.toLowerCase()) {
      const duplicate = tx
        .select({ id: deliveryZones.id })
        .from(deliveryZones)
        .where(
          and(
            eq(deliveryZones.branchId, auth.branchId),
            sql`lower(${deliveryZones.name}) = lower(${input.name})`,
          ),
        )
        .get();
      if (duplicate && duplicate.id !== zoneId) {
        throw new ApiError(
          409,
          "ZONE_DUPLICATE",
          `A delivery zone named "${input.name}" already exists`,
        );
      }
    }

    const now = Date.now();
    tx.update(deliveryZones)
      .set({
        name: input.name ?? existing.name,
        fee: input.fee ?? existing.fee,
        minOrder: input.minOrder ?? existing.minOrder,
        freeAbove: input.freeAbove !== undefined ? input.freeAbove : existing.freeAbove,
        etaMins: input.etaMins ?? existing.etaMins,
        active: input.active !== undefined ? (input.active ? 1 : 0) : existing.active,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        updatedAt: now,
      })
      .where(eq(deliveryZones.id, zoneId))
      .run();

    const updated = tx
      .select()
      .from(deliveryZones)
      .where(eq(deliveryZones.id, zoneId))
      .get()!;

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "delivery_zone_updated",
      entityType: "delivery_zone",
      entityId: zoneId,
      amount: updated.fee,
      summary: `Updated delivery zone "${updated.name}"`,
      meta: { changes: input },
    });

    return toZoneDto(updated);
  });
}

export function deleteDeliveryZone(
  db: PosDb,
  opts: { auth: AuthContext; zoneId: string },
): { deletedId: string } {
  const { auth, zoneId } = opts;
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(deliveryZones)
      .where(and(eq(deliveryZones.id, zoneId), eq(deliveryZones.branchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "ZONE_NOT_FOUND", `Delivery zone "${zoneId}" not found`);
    }

    tx.delete(deliveryZones)
      .where(and(eq(deliveryZones.id, zoneId), eq(deliveryZones.branchId, auth.branchId)))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "delivery_zone_deleted",
      entityType: "delivery_zone",
      entityId: zoneId,
      summary: `Deleted delivery zone "${existing.name}"`,
      meta: { name: existing.name, fee: existing.fee },
    });

    return { deletedId: zoneId };
  });
}

/**
 * Reusable pricing helper for Wave 4b (`orders.ts`).
 * Returns `null` if no zone is specified or if the zone does not exist / is inactive.
 */
export function resolveDeliveryFeeForZone(
  db: PosDbOrTx,
  branchId: string,
  zoneId: string | null | undefined,
  afterDiscount: number,
): { fee: number; minOrder: number; zoneName: string } | null {
  const cleanZoneId = zoneId?.trim();
  if (!cleanZoneId) return null;

  const zone = db
    .select()
    .from(deliveryZones)
    .where(
      and(
        eq(deliveryZones.id, cleanZoneId),
        eq(deliveryZones.branchId, branchId),
        eq(deliveryZones.active, 1),
      ),
    )
    .get();
  if (!zone) return null;

  const isFree =
    zone.freeAbove !== null && zone.freeAbove > 0 && afterDiscount >= zone.freeAbove;

  return {
    fee: isFree ? 0 : zone.fee,
    minOrder: zone.minOrder,
    zoneName: zone.name,
  };
}

// ---------------------------------------------------------------------------
// Dispatch Board & Transitions
// ---------------------------------------------------------------------------

export function listDeliveryBoard(db: PosDb, auth: AuthContext): DeliveryBoardDto {
  const dayClosesAt = getBranchDayClosesAt(db, auth.branchId);
  const businessDate = getBusinessDate(Date.now(), dayClosesAt);
  const riderSelfOnly = auth.member.role === "rider" && !auth.perms.has("orders");

  const filters = [
    eq(orders.branchId, auth.branchId),
    inArray(orders.serviceType, ["delivery", "foodpanda"]),
    or(inArray(orders.status, ["open", "parked"]), eq(orders.businessDate, businessDate))!,
  ];
  if (riderSelfOnly) {
    filters.push(eq(orders.riderId, auth.member.id));
  }

  const orderRows = db
    .select()
    .from(orders)
    .where(and(...filters))
    .orderBy(desc(orders.openedAt))
    .all();

  const orderIds = orderRows.map((o) => o.id);
  const zoneNames = loadZoneNameMap(db, auth.branchId);

  const riderFilters = [
    eq(staffMembers.branchId, auth.branchId),
    eq(staffMembers.role, "rider"),
    eq(staffMembers.active, 1),
    isNull(staffMembers.deletedAt),
  ];
  if (riderSelfOnly) {
    riderFilters.push(eq(staffMembers.id, auth.member.id));
  }
  const activeRiders = db
    .select({
      id: staffMembers.id,
      empId: staffMembers.empId,
      name: staffMembers.name,
      phone: staffMembers.phone,
    })
    .from(staffMembers)
    .where(and(...riderFilters))
    .orderBy(asc(staffMembers.name))
    .all();

  const staffNames = loadStaffNameMap(db, [
    ...activeRiders.map((r) => r.id),
    ...orderRows.map((o) => o.riderId),
  ]);

  const ticketsByOrder = new Map<string, KitchenTicketRow[]>();
  const itemCountByOrder = new Map<string, number>();

  if (orderIds.length > 0) {
    const kotRows = db
      .select()
      .from(kitchenTickets)
      .where(
        and(
          eq(kitchenTickets.branchId, auth.branchId),
          eq(kitchenTickets.kind, "kot"),
          inArray(kitchenTickets.orderId, orderIds),
        ),
      )
      .all();

    for (const t of kotRows) {
      const bucket = ticketsByOrder.get(t.orderId);
      if (bucket) bucket.push(t);
      else ticketsByOrder.set(t.orderId, [t]);
    }

    const lineRows = db
      .select({ orderId: orderLines.orderId, qty: orderLines.qty })
      .from(orderLines)
      .where(inArray(orderLines.orderId, orderIds))
      .all();

    for (const l of lineRows) {
      if (l.qty > 0) {
        itemCountByOrder.set(l.orderId, (itemCountByOrder.get(l.orderId) ?? 0) + l.qty);
      }
    }
  }

  const activeCountByRider = new Map<string, number>();
  const boardOrders = orderRows.map((row) => {
    const dto = buildBoardOrderDto(row, {
      zoneNames,
      staffNames,
      kotTickets: ticketsByOrder.get(row.id) ?? [],
      itemCount: itemCountByOrder.get(row.id) ?? 0,
    });
    if (
      dto.riderId &&
      dto.status !== "cancelled" &&
      dto.status !== "voided" &&
      (dto.dispatchStatus === "assigned" || dto.dispatchStatus === "out_for_delivery")
    ) {
      activeCountByRider.set(dto.riderId, (activeCountByRider.get(dto.riderId) ?? 0) + 1);
    }
    return dto;
  });

  boardOrders.sort((a, b) => {
    const aTerminal = a.status === "cancelled" || a.status === "voided" ? 1 : 0;
    const bTerminal = b.status === "cancelled" || b.status === "voided" ? 1 : 0;
    if (aTerminal !== bTerminal) return aTerminal - bTerminal;
    const aRank = DISPATCH_SORT_RANK[a.dispatchStatus];
    const bRank = DISPATCH_SORT_RANK[b.dispatchStatus];
    if (aRank !== bRank) return aRank - bRank;
    if (a.dispatchStatus === "delivered" || aTerminal === 1) {
      return (b.deliveredAt ?? b.updatedAt) - (a.deliveredAt ?? a.updatedAt);
    }
    return a.openedAt - b.openedAt;
  });

  const riders: DeliveryRiderDto[] = activeRiders.map((r) => ({
    ...r,
    activeCount: activeCountByRider.get(r.id) ?? 0,
  }));

  return {
    businessDate,
    orders: boardOrders,
    riders,
  };
}

function assertValidActiveRider(tx: PosTx, branchId: string, riderId: string) {
  const rider = tx
    .select({
      id: staffMembers.id,
      name: staffMembers.name,
      role: staffMembers.role,
      active: staffMembers.active,
      deletedAt: staffMembers.deletedAt,
    })
    .from(staffMembers)
    .where(and(eq(staffMembers.id, riderId), eq(staffMembers.branchId, branchId)))
    .get();
  if (!rider || rider.deletedAt !== null) {
    throw new ApiError(404, "RIDER_NOT_FOUND", `Rider "${riderId}" not found`);
  }
  if (rider.role !== "rider") {
    throw new ApiError(400, "INVALID_RIDER", `"${rider.name}" is not assigned the rider role`);
  }
  if (rider.active !== 1) {
    throw new ApiError(409, "RIDER_INACTIVE", `Rider "${rider.name}" is currently inactive`);
  }
  return rider;
}

export function updateDeliveryDispatch(
  db: PosDb,
  opts: { auth: AuthContext; orderId: string; input: UpdateDispatchInput },
): { order: DeliveryBoardOrderDto } {
  const { auth, orderId, input } = opts;
  return db.transaction((tx) => {
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.branchId, auth.branchId)))
      .get();
    if (!order) {
      throw new ApiError(404, "ORDER_NOT_FOUND", `Order "${orderId}" not found`);
    }
    if (order.serviceType !== "delivery" && order.serviceType !== "foodpanda") {
      throw new ApiError(
        409,
        "NOT_DELIVERY_ORDER",
        `Order #${order.billNo} is a ${order.serviceType} order, not a delivery order`,
      );
    }

    const hasOrdersPerm = auth.perms.has("orders");
    const isAssignedRider =
      auth.member.role === "rider" && order.riderId !== null && order.riderId === auth.member.id;
    if (!hasOrdersPerm && !isAssignedRider) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" is required to dispatch this order");
    }

    if (order.status === "cancelled" || order.status === "voided") {
      throw new ApiError(
        409,
        "ORDER_CLOSED",
        `Cannot update dispatch for ${order.status} order #${order.billNo}`,
      );
    }
    if (order.riderSettlementId !== null) {
      throw new ApiError(
        409,
        "ORDER_ALREADY_SETTLED",
        `Order #${order.billNo} has already been settled in rider COD reconciliation`,
      );
    }

    const now = Date.now();
    let nextRiderId = order.riderId;
    let nextAssignedAt = order.assignedAt;
    let nextDispatchedAt = order.dispatchedAt;
    let nextDeliveredAt = order.deliveredAt;
    let nextCodCollected = order.codCollected;
    let nextNotes = order.deliveryNotes;
    let riderNameForLog: string | null = null;

    if (input.status === "assigned") {
      if (!hasOrdersPerm) {
        throw new ApiError(403, "FORBIDDEN", "Only dispatch staff can assign or reassign riders");
      }
      const rider = assertValidActiveRider(tx, auth.branchId, input.riderId!);
      nextRiderId = rider.id;
      riderNameForLog = rider.name;
      nextAssignedAt = now;
      if (input.note?.trim()) {
        nextNotes = appendDeliveryNote(nextNotes, input.note);
      }
    } else if (input.status === "out_for_delivery") {
      if (input.riderId && input.riderId !== order.riderId) {
        if (!hasOrdersPerm) {
          throw new ApiError(403, "FORBIDDEN", "Only dispatch staff can change the assigned rider");
        }
        const rider = assertValidActiveRider(tx, auth.branchId, input.riderId);
        nextRiderId = rider.id;
        riderNameForLog = rider.name;
        nextAssignedAt = now;
      }
      if (!nextRiderId) {
        throw new ApiError(
          409,
          "RIDER_REQUIRED",
          "Assign a rider before marking the order out for delivery",
        );
      }
      nextAssignedAt = nextAssignedAt ?? now;
      nextDispatchedAt = now;
      if (input.note?.trim()) {
        nextNotes = appendDeliveryNote(nextNotes, input.note);
      }
    } else if (input.status === "delivered") {
      if (input.riderId && input.riderId !== order.riderId) {
        if (!hasOrdersPerm) {
          throw new ApiError(403, "FORBIDDEN", "Only dispatch staff can change the assigned rider");
        }
        const rider = assertValidActiveRider(tx, auth.branchId, input.riderId);
        nextRiderId = rider.id;
        riderNameForLog = rider.name;
        nextAssignedAt = now;
      }
      if (order.codExpected > 0 && !nextRiderId) {
        throw new ApiError(
          409,
          "RIDER_REQUIRED",
          "Assign a rider before marking a COD order delivered",
        );
      }
      nextAssignedAt = nextAssignedAt ?? (nextRiderId ? now : null);
      nextDispatchedAt = nextDispatchedAt ?? now;
      nextDeliveredAt = now;
      if (input.codCollected !== undefined) {
        nextCodCollected = input.codCollected;
      } else if (order.codExpected > 0 && nextCodCollected === null) {
        nextCodCollected = order.codExpected;
      }
      if (input.note?.trim()) {
        nextNotes = appendDeliveryNote(nextNotes, input.note);
      }
    } else {
      // failed
      const failureDetail = (input.reason?.trim() || input.note?.trim() || "");
      if (!failureDetail) {
        throw new ApiError(400, "VALIDATION_ERROR", "Enter a reason or note for the failed delivery");
      }
      nextNotes = appendDeliveryNote(nextNotes, `[Failed] ${failureDetail}`);
    }

    tx.update(orders)
      .set({
        riderId: nextRiderId,
        dispatchStatus: input.status,
        assignedAt: nextAssignedAt,
        dispatchedAt: nextDispatchedAt,
        deliveredAt: nextDeliveredAt,
        codCollected: nextCodCollected,
        deliveryNotes: nextNotes,
        updatedAt: now,
      })
      .where(eq(orders.id, orderId))
      .run();

    const updated = tx.select().from(orders).where(eq(orders.id, orderId)).get()!;
    const zoneNames = loadZoneNameMap(tx, auth.branchId);
    const staffNames = loadStaffNameMap(tx, [updated.riderId]);
    const kotRows = tx
      .select()
      .from(kitchenTickets)
      .where(
        and(
          eq(kitchenTickets.branchId, auth.branchId),
          eq(kitchenTickets.kind, "kot"),
          eq(kitchenTickets.orderId, orderId),
        ),
      )
      .all();
    const lineRows = tx
      .select({ qty: orderLines.qty })
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId))
      .all();
    const itemCount = lineRows.reduce((sum, l) => sum + (l.qty > 0 ? l.qty : 0), 0);

    const statusLabel = input.status.replaceAll("_", " ");
    const riderLabel = riderNameForLog ?? (updated.riderId ? staffNames.get(updated.riderId) : null);
    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "delivery_dispatch_updated",
      entityType: "order",
      entityId: orderId,
      amount: nextCodCollected ?? undefined,
      reason: input.reason?.trim() || null,
      summary: `Delivery #${order.billNo} marked ${statusLabel}${riderLabel ? ` (${riderLabel})` : ""}`,
      meta: {
        billNo: order.billNo,
        previousStatus: order.dispatchStatus ?? "pending",
        dispatchStatus: input.status,
        riderId: updated.riderId,
        codExpected: updated.codExpected,
        codCollected: updated.codCollected,
      },
    });

    return {
      order: buildBoardOrderDto(updated, {
        zoneNames,
        staffNames,
        kotTickets: kotRows,
        itemCount,
      }),
    };
  });
}

// ---------------------------------------------------------------------------
// Rider COD Reconciliation
// ---------------------------------------------------------------------------

export function getRiderCodSummary(
  db: PosDb,
  auth: AuthContext,
  shiftId?: string | null,
): RiderCodSummaryDto {
  const recentShiftRows = db
    .select({
      id: shifts.id,
      shiftKind: shifts.shiftKind,
      businessDate: shifts.businessDate,
      status: shifts.status,
      openedAt: shifts.openedAt,
    })
    .from(shifts)
    .where(eq(shifts.branchId, auth.branchId))
    .orderBy(desc(shifts.openedAt))
    .limit(20)
    .all();

  const targetShift = shiftId?.trim()
    ? db
        .select()
        .from(shifts)
        .where(and(eq(shifts.id, shiftId.trim()), eq(shifts.branchId, auth.branchId)))
        .get()
    : getOpenShift(db, auth.branchId);

  if (shiftId?.trim() && !targetShift) {
    throw new ApiError(404, "SHIFT_NOT_FOUND", `Shift "${shiftId}" not found`);
  }

  const shiftExpectedCash = targetShift
    ? buildShiftReport(db, auth.branchId, targetShift.id).expectedCash
    : null;

  const settlementRows = targetShift
    ? db
        .select()
        .from(riderSettlements)
        .where(
          and(
            eq(riderSettlements.branchId, auth.branchId),
            eq(riderSettlements.shiftId, targetShift.id),
          ),
        )
        .orderBy(desc(riderSettlements.settledAt))
        .all()
    : [];

  // Only list currently unsettled delivered COD orders on the live open shift (or when no shift is open yet).
  const includeUnsettled = !shiftId?.trim() || targetShift?.status === "open";
  const unsettledRows = includeUnsettled
    ? db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.branchId, auth.branchId),
            eq(orders.dispatchStatus, "delivered"),
            sql`${orders.codExpected} > 0`,
            isNull(orders.riderSettlementId),
            inArray(orders.status, ["open", "parked"]),
          ),
        )
        .orderBy(asc(orders.deliveredAt), asc(orders.openedAt))
        .all()
    : [];

  const zoneNames = loadZoneNameMap(db, auth.branchId);
  const unassignedCodOrdersCount = unsettledRows.filter((o) => !o.riderId).length;

  const riderIdsNeeded = new Set<string>();
  for (const s of settlementRows) riderIdsNeeded.add(s.riderId);
  for (const o of unsettledRows) {
    if (o.riderId) riderIdsNeeded.add(o.riderId);
  }

  const activeRiders = db
    .select({
      id: staffMembers.id,
      empId: staffMembers.empId,
      name: staffMembers.name,
      phone: staffMembers.phone,
    })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, auth.branchId),
        eq(staffMembers.role, "rider"),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
      ),
    )
    .orderBy(asc(staffMembers.name))
    .all();

  for (const r of activeRiders) riderIdsNeeded.add(r.id);

  const staffRows =
    riderIdsNeeded.size > 0
      ? db
          .select({
            id: staffMembers.id,
            empId: staffMembers.empId,
            name: staffMembers.name,
            phone: staffMembers.phone,
          })
          .from(staffMembers)
          .where(inArray(staffMembers.id, [...riderIdsNeeded]))
          .all()
      : [];
  const staffById = new Map(staffRows.map((r) => [r.id, r]));

  const staffNames = loadStaffNameMap(db, [
    ...riderIdsNeeded,
    ...settlementRows.map((s) => s.settledById),
  ]);

  const settlementDtos = settlementRows.map((row) => toSettlementDto(row, staffNames));

  const entryMap = new Map<string, RiderCodSummaryEntryDto>();
  const ensureEntry = (riderId: string): RiderCodSummaryEntryDto => {
    const existing = entryMap.get(riderId);
    if (existing) return existing;
    const member = staffById.get(riderId);
    const created: RiderCodSummaryEntryDto = {
      riderId,
      riderEmpId: member?.empId ?? "—",
      riderName: member?.name ?? "Unknown rider",
      riderPhone: member?.phone ?? "",
      unsettledCount: 0,
      expectedCash: 0,
      unsettledOrders: [],
      settledCash: 0,
      settlements: [],
    };
    entryMap.set(riderId, created);
    return created;
  };

  for (const r of activeRiders) {
    ensureEntry(r.id);
  }

  for (const o of unsettledRows) {
    if (!o.riderId) continue;
    const entry = ensureEntry(o.riderId);
    entry.unsettledOrders.push({
      id: o.id,
      billNo: o.billNo,
      customerName: o.customerName,
      deliveryPhone: o.deliveryPhone,
      deliveryAddress: o.deliveryAddress,
      zoneName: o.deliveryZoneId ? (zoneNames.get(o.deliveryZoneId) ?? null) : null,
      total: o.total,
      codExpected: o.codExpected,
      codCollected: o.codCollected,
      deliveredAt: o.deliveredAt,
      openedAt: o.openedAt,
      businessDate: o.businessDate,
    });
    entry.unsettledCount += 1;
    entry.expectedCash += o.total;
  }

  for (const s of settlementDtos) {
    const entry = ensureEntry(s.riderId);
    entry.settlements.push(s);
    entry.settledCash += s.submittedCash;
  }

  const riders = [...entryMap.values()].sort((a, b) => {
    if ((a.unsettledCount > 0 ? 0 : 1) !== (b.unsettledCount > 0 ? 0 : 1)) {
      return a.unsettledCount > 0 ? -1 : 1;
    }
    if (b.expectedCash !== a.expectedCash) return b.expectedCash - a.expectedCash;
    return a.riderName.localeCompare(b.riderName);
  });

  return {
    shiftId: targetShift?.id ?? null,
    shiftStatus: targetShift?.status ?? null,
    shiftKind: targetShift?.shiftKind ?? null,
    shiftBusinessDate: targetShift?.businessDate ?? null,
    shiftOpenedAt: targetShift?.openedAt ?? null,
    shiftExpectedCash,
    riders,
    totalUnsettledOrders: unsettledRows.filter((o) => Boolean(o.riderId)).length,
    totalExpectedCash: riders.reduce((s, r) => s + r.expectedCash, 0),
    totalSettledCash: settlementDtos.reduce((s, x) => s + x.submittedCash, 0),
    totalVariance: settlementDtos.reduce((s, x) => s + x.variance, 0),
    unassignedCodOrdersCount,
    settlements: settlementDtos,
    recentShifts: recentShiftRows,
  };
}

/**
 * Synchronously settles all delivered unsettled COD orders for a rider against the open shift.
 * Designed to run inside `withIdempotency` so retries replay cleanly without double-paying.
 */
export function settleRiderCodTx(
  tx: PosTx,
  opts: { auth: AuthContext; riderId: string; submittedCash: number; note?: string },
): SettleRiderCodResult {
  const { auth, riderId, submittedCash } = opts;
  const note = opts.note?.trim() ?? "";

  const shift = requireOpenShift(tx, auth.branchId);

  const rider = tx
    .select({ id: staffMembers.id, name: staffMembers.name, role: staffMembers.role })
    .from(staffMembers)
    .where(and(eq(staffMembers.id, riderId), eq(staffMembers.branchId, auth.branchId)))
    .get();
  if (!rider) {
    throw new ApiError(404, "RIDER_NOT_FOUND", `Rider "${riderId}" not found`);
  }

  const unsettled = tx
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.branchId, auth.branchId),
        eq(orders.riderId, riderId),
        eq(orders.dispatchStatus, "delivered"),
        sql`${orders.codExpected} > 0`,
        isNull(orders.riderSettlementId),
        inArray(orders.status, ["open", "parked"]),
      ),
    )
    .orderBy(asc(orders.deliveredAt), asc(orders.openedAt))
    .all();

  if (unsettled.length === 0) {
    throw new ApiError(
      409,
      "NO_UNSETTLED_COD",
      `No delivered unsettled COD orders found for ${rider.name}`,
    );
  }

  const now = Date.now();
  const settlementId = newId();
  const orderIds = unsettled.map((o) => o.id);
  const expectedCash = unsettled.reduce((sum, o) => sum + o.total, 0);
  const variance = submittedCash - expectedCash;

  for (const order of unsettled) {
    tx.insert(orderPayments)
      .values({
        id: newId(),
        orderId: order.id,
        branchId: auth.branchId,
        shiftId: shift.id,
        method: "Cash",
        voucherCode: null,
        amount: order.total,
        tendered: order.total,
        referenceNo: "COD",
        createdAt: now,
      })
      .run();

    tx.update(orders)
      .set({
        shiftId: shift.id,
        status: "closed",
        cashierId: auth.member.id,
        riderSettlementId: settlementId,
        codCollected: order.codCollected ?? order.total,
        closedAt: now,
        updatedAt: now,
      })
      .where(eq(orders.id, order.id))
      .run();
  }

  // Contract #7: deduct stock if settings.deduct_on === "paid"
  const allOrderLines = tx
    .select()
    .from(orderLines)
    .where(inArray(orderLines.orderId, orderIds))
    .all();
  const deductItems = allOrderLines
    .filter((line) => line.qty > 0)
    .map((line) => ({ line, qty: line.qty, roundNo: 0 }));
  if (deductItems.length > 0) {
    deductStockForEvent(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      trigger: "paid",
      items: deductItems,
    });
  }

  let cashDrawerMoveId: string | null = null;
  if (variance !== 0) {
    cashDrawerMoveId = newId();
    tx.insert(cashDrawerMoves)
      .values({
        id: cashDrawerMoveId,
        branchId: auth.branchId,
        shiftId: shift.id,
        kind: variance < 0 ? "cash_out" : "cash_in",
        amount: Math.abs(variance),
        reason: `Rider COD variance · ${rider.name}`,
        expenseId: null,
        actorId: auth.member.id,
        approvedById: null,
        createdAt: now,
      })
      .run();
  }

  tx.insert(riderSettlements)
    .values({
      id: settlementId,
      branchId: auth.branchId,
      shiftId: shift.id,
      riderId: rider.id,
      businessDate: shift.businessDate,
      orderCount: unsettled.length,
      expectedCash,
      submittedCash,
      variance,
      cashDrawerMoveId,
      settledById: auth.member.id,
      note,
      settledAt: now,
      createdAt: now,
    })
    .run();

  const row = tx
    .select()
    .from(riderSettlements)
    .where(eq(riderSettlements.id, settlementId))
    .get()!;

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "rider_cod_settled",
    entityType: "rider_settlement",
    entityId: settlementId,
    amount: submittedCash,
    reason: variance !== 0 ? note || `Rider COD variance (${variance > 0 ? "+" : ""}${variance})` : note || null,
    summary: `Settled ${unsettled.length} COD order${unsettled.length === 1 ? "" : "s"} for ${rider.name}: expected Rs ${expectedCash}, submitted Rs ${submittedCash}${variance !== 0 ? ` (variance ${variance > 0 ? "+" : ""}${variance})` : ""}`,
    meta: {
      shiftId: shift.id,
      riderId: rider.id,
      riderName: rider.name,
      orderIds,
      orderCount: unsettled.length,
      expectedCash,
      submittedCash,
      variance,
      codExpectedSum: unsettled.reduce((sum, o) => sum + o.codExpected, 0),
      cashDrawerMoveId,
    },
  });

  const shiftExpectedCash = buildShiftReport(tx, auth.branchId, shift.id).expectedCash;
  const staffNames = loadStaffNameMap(tx, [rider.id, auth.member.id]);

  return {
    settlement: toSettlementDto(row, staffNames),
    orderIds,
    shiftId: shift.id,
    shiftExpectedCash,
  };
}

export type { SettleRiderCodInput };
