import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import { ORDER_PAYMENT_METHODS, type OrderPaymentMethod } from "@/lib/pricing";
import type {
  CashDrawerMoveInput,
  CloseShiftInput,
  OpenShiftInput,
} from "@/lib/validators/payments";
import { consumeApprovalToken, type AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx } from "@/server/db";
import {
  cashDrawerMoves,
  customerCreditPayments,
  orderPayments,
  orderRefunds,
  orders,
  reservations,
  settings,
  shifts,
  staffMembers,
  type CashDrawerMoveRow,
  type OrderRow,
  type ShiftRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { publishPosEvent } from "@/server/events/bus";
import { writeAuditLog } from "./audit";
import { getBranchSecurityConfig } from "./settings";

export interface ShiftDto {
  id: string;
  branchId: string;
  shiftKind: ShiftRow["shiftKind"];
  businessDate: string;
  openedById: string;
  openedByName: string | null;
  closedById: string | null;
  closedByName: string | null;
  openedAt: number;
  closedAt: number | null;
  openingFloat: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  status: ShiftRow["status"];
  notes: string;
}

export interface CashDrawerMoveDto {
  id: string;
  branchId: string;
  shiftId: string;
  kind: CashDrawerMoveRow["kind"];
  amount: number;
  reason: string;
  expenseId: string | null;
  actorId: string;
  actorName: string | null;
  approvedById: string | null;
  createdAt: number;
}

export interface MethodTotals {
  count: number;
  total: number;
}

export interface OpenShiftOrderDto {
  id: string;
  billNo: number;
  serviceType: OrderRow["serviceType"];
  tableNo: string | null;
  total: number;
}

export interface ShiftReportDto {
  shift: ShiftDto;
  orders: {
    closedCount: number;
    voidedCount: number;
    grossSales: number;
    totalDiscounts: number;
    totalServiceCharge: number;
    totalPackaging: number;
    totalDelivery: number;
    totalTax: number;
    totalRoundOff: number;
    netSales: number;
    totalTips: number;
  };
  paymentsByMethod: Record<OrderPaymentMethod, MethodTotals>;
  totalCollected: number;
  refundsByMethod: Record<OrderPaymentMethod, MethodTotals>;
  totalRefunds: number;
  refundCount: number;
  creditCollectionsByMethod: Record<"Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank", MethodTotals>;
  totalCreditCollections: number;
  cashDeposits: number;
  drawerMoves: {
    cashIn: number;
    cashOut: number;
    noSaleCount: number;
    moves: CashDrawerMoveDto[];
  };
  openingFloat: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  openOrders: OpenShiftOrderDto[];
}

function emptyPaymentMap(): Record<OrderPaymentMethod, MethodTotals> {
  const out = {} as Record<OrderPaymentMethod, MethodTotals>;
  for (const m of ORDER_PAYMENT_METHODS) {
    out[m] = { count: 0, total: 0 };
  }
  return out;
}

function emptyCreditMap(): Record<"Cash" | "Card" | "JazzCash" | "Easypaisa" | "Bank", MethodTotals> {
  return {
    Cash: { count: 0, total: 0 },
    Card: { count: 0, total: 0 },
    JazzCash: { count: 0, total: 0 },
    Easypaisa: { count: 0, total: 0 },
    Bank: { count: 0, total: 0 },
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(e.code ?? e.cause?.code ?? "");
  const msg = String(e.message ?? e.cause?.message ?? "");
  return code === "SQLITE_CONSTRAINT_UNIQUE" || msg.includes("UNIQUE constraint failed");
}

function loadStaffNameMap(tx: PosDbOrTx, ids: Array<string | null | undefined>): Map<string, string> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = tx
    .select({ id: staffMembers.id, name: staffMembers.name })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function toShiftDto(row: ShiftRow, staffNames: Map<string, string>, liveExpectedCash?: number): ShiftDto {
  return {
    id: row.id,
    branchId: row.branchId,
    shiftKind: row.shiftKind,
    businessDate: row.businessDate,
    openedById: row.openedById,
    openedByName: staffNames.get(row.openedById) ?? null,
    closedById: row.closedById,
    closedByName: row.closedById ? (staffNames.get(row.closedById) ?? null) : null,
    openedAt: row.openedAt,
    closedAt: row.closedAt,
    openingFloat: row.openingFloat,
    expectedCash: liveExpectedCash ?? row.expectedCash,
    countedCash: row.countedCash,
    variance: row.variance,
    status: row.status,
    notes: row.notes,
  };
}

/** Returns the active open shift for a branch, or `null` if no shift is open. */
export function getOpenShift(tx: PosDbOrTx, branchId: string): ShiftRow | null {
  return (
    tx
      .select()
      .from(shifts)
      .where(and(eq(shifts.branchId, branchId), eq(shifts.status, "open")))
      .get() ?? null
  );
}

/** Returns the active open shift for a branch, or throws `409 SHIFT_REQUIRED`. */
export function requireOpenShift(tx: PosDbOrTx, branchId: string): ShiftRow {
  const shift = getOpenShift(tx, branchId);
  if (!shift) {
    throw new ApiError(
      409,
      "SHIFT_REQUIRED",
      "An active shift must be opened before taking payments or refunds",
    );
  }
  return shift;
}

/**
 * Computes the complete X-report (open shift) or Z-report (closed shift) directly from
 * immutable `order_payments`, `order_refunds`, `customer_credit_payments`, and `cash_drawer_moves`.
 */
export function buildShiftReport(tx: PosDbOrTx, branchId: string, shiftId: string): ShiftReportDto {
  const shift = tx
    .select()
    .from(shifts)
    .where(and(eq(shifts.id, shiftId), eq(shifts.branchId, branchId)))
    .get();
  if (!shift) {
    throw new ApiError(404, "SHIFT_NOT_FOUND", `Shift "${shiftId}" not found`);
  }

  const paymentRows = tx
    .select()
    .from(orderPayments)
    .where(and(eq(orderPayments.branchId, branchId), eq(orderPayments.shiftId, shiftId)))
    .all();

  const paymentsByMethod = emptyPaymentMap();
  let totalCollected = 0;
  for (const p of paymentRows) {
    paymentsByMethod[p.method].count += 1;
    paymentsByMethod[p.method].total += p.amount;
    totalCollected += p.amount;
  }

  const refundRows = tx
    .select()
    .from(orderRefunds)
    .where(and(eq(orderRefunds.branchId, branchId), eq(orderRefunds.shiftId, shiftId)))
    .all();

  const refundsByMethod = emptyPaymentMap();
  let totalRefunds = 0;
  for (const r of refundRows) {
    refundsByMethod[r.method].count += 1;
    refundsByMethod[r.method].total += r.amount;
    totalRefunds += r.amount;
  }

  const creditRows = tx
    .select()
    .from(customerCreditPayments)
    .where(
      and(
        eq(customerCreditPayments.branchId, branchId),
        eq(customerCreditPayments.shiftId, shiftId),
      ),
    )
    .all();

  const creditCollectionsByMethod = emptyCreditMap();
  let totalCreditCollections = 0;
  for (const c of creditRows) {
    creditCollectionsByMethod[c.method].count += 1;
    creditCollectionsByMethod[c.method].total += c.amount;
    totalCreditCollections += c.amount;
  }

  const moveRows = tx
    .select()
    .from(cashDrawerMoves)
    .where(and(eq(cashDrawerMoves.branchId, branchId), eq(cashDrawerMoves.shiftId, shiftId)))
    .orderBy(asc(cashDrawerMoves.createdAt))
    .all();

  let cashIn = 0;
  let cashOut = 0;
  let noSaleCount = 0;
  for (const m of moveRows) {
    if (m.kind === "cash_in") cashIn += m.amount;
    else if (m.kind === "cash_out") cashOut += m.amount;
    else noSaleCount += 1;
  }

  const closedOrders = tx
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.shiftId, shiftId),
        eq(orders.status, "closed"),
      ),
    )
    .all();

  let grossSales = 0;
  let totalDiscounts = 0;
  let totalServiceCharge = 0;
  let totalPackaging = 0;
  let totalDelivery = 0;
  let totalTax = 0;
  let totalRoundOff = 0;
  let netSales = 0;
  let totalTips = 0;
  for (const o of closedOrders) {
    grossSales += o.subtotal;
    totalDiscounts += o.discountAmount;
    totalServiceCharge += o.serviceCharge;
    totalPackaging += o.packagingFee;
    totalDelivery += o.deliveryFee;
    totalTax += o.taxAmount;
    totalRoundOff += o.roundOff;
    netSales += o.total;
    totalTips += o.tipAmount;
  }

  const voidFilters = [
    eq(orders.branchId, branchId),
    inArray(orders.status, ["voided", "cancelled"]),
    gte(orders.closedAt, shift.openedAt),
  ];
  if (shift.closedAt !== null) {
    voidFilters.push(lte(orders.closedAt, shift.closedAt));
  }
  const voidedCount = tx
    .select({ id: orders.id })
    .from(orders)
    .where(and(...voidFilters))
    .all().length;

  const depositRows = tx
    .select({
      depositAmount: reservations.depositAmount,
    })
    .from(reservations)
    .where(
      and(
        eq(reservations.branchId, branchId),
        eq(reservations.depositShiftId, shiftId),
        eq(reservations.depositPaid, 1),
        eq(reservations.depositMethod, "Cash"),
        isNull(reservations.depositRefundedAt),
      ),
    )
    .all();

  const cashDeposits = depositRows.reduce((sum, r) => sum + r.depositAmount, 0);

  const expectedCash =
    shift.openingFloat +
    paymentsByMethod.Cash.total +
    creditCollectionsByMethod.Cash.total +
    cashDeposits +
    cashIn -
    cashOut -
    refundsByMethod.Cash.total;

  const staffNames = loadStaffNameMap(tx, [
    shift.openedById,
    shift.closedById,
    ...moveRows.map((m) => m.actorId),
  ]);

  const openOrders: OpenShiftOrderDto[] = tx
    .select({
      id: orders.id,
      billNo: orders.billNo,
      serviceType: orders.serviceType,
      tableNo: orders.tableNo,
      total: orders.total,
    })
    .from(orders)
    .where(and(eq(orders.branchId, branchId), inArray(orders.status, ["open", "parked"])))
    .orderBy(asc(orders.openedAt))
    .all();

  const shiftDto = toShiftDto(shift, staffNames, expectedCash);

  return {
    shift: shiftDto,
    orders: {
      closedCount: closedOrders.length,
      voidedCount,
      grossSales,
      totalDiscounts,
      totalServiceCharge,
      totalPackaging,
      totalDelivery,
      totalTax,
      totalRoundOff,
      netSales,
      totalTips,
    },
    paymentsByMethod,
    totalCollected,
    refundsByMethod,
    totalRefunds,
    refundCount: refundRows.length,
    creditCollectionsByMethod,
    totalCreditCollections,
    cashDeposits,
    drawerMoves: {
      cashIn,
      cashOut,
      noSaleCount,
      moves: moveRows.map((m) => ({
        id: m.id,
        branchId: m.branchId,
        shiftId: m.shiftId,
        kind: m.kind,
        amount: m.amount,
        reason: m.reason,
        expenseId: m.expenseId,
        actorId: m.actorId,
        actorName: staffNames.get(m.actorId) ?? null,
        approvedById: m.approvedById,
        createdAt: m.createdAt,
      })),
    },
    openingFloat: shift.openingFloat,
    expectedCash,
    countedCash: shift.countedCash,
    variance: shift.countedCash !== null ? shift.countedCash - expectedCash : null,
    openOrders,
  };
}

export function getCurrentShift(
  db: PosDb,
  branchId: string,
): { shift: ShiftDto | null; report: ShiftReportDto | null } {
  const open = getOpenShift(db, branchId);
  if (!open) return { shift: null, report: null };
  const report = buildShiftReport(db, branchId, open.id);
  return { shift: report.shift, report };
}

/**
 * Contract #5 (part 1): Opens a new shift for the active branch.
 * Relies on SQLite's partial unique index `uq_shifts_open_branch` to guarantee
 * at most one open shift per branch (`409 SHIFT_ALREADY_OPEN`).
 */
export function openShift(
  db: PosDb,
  opts: { auth: AuthContext; input: OpenShiftInput },
): { shift: ShiftDto; report: ShiftReportDto } {
  const result = db.transaction((tx) => {
    const { auth, input } = opts;
    const settingsRow = tx
      .select({ dayClosesAt: settings.dayClosesAt })
      .from(settings)
      .where(eq(settings.branchId, auth.branchId))
      .get();

    const now = Date.now();
    const businessDate = getBusinessDate(now, settingsRow?.dayClosesAt ?? "04:00", "Asia/Karachi");
    const shiftId = newId();

    try {
      tx.insert(shifts)
        .values({
          id: shiftId,
          branchId: auth.branchId,
          shiftKind: input.shiftKind,
          businessDate,
          openedById: auth.member.id,
          openedAt: now,
          openingFloat: input.openingFloat,
          expectedCash: input.openingFloat,
          status: "open",
          notes: input.notes,
        })
        .run();
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(
          409,
          "SHIFT_ALREADY_OPEN",
          "A shift is already open for this branch; close it before opening another",
        );
      }
      throw err;
    }

    const preShiftOrders = tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, auth.branchId),
          isNull(orders.shiftId),
          inArray(orders.status, ["open", "parked"]),
        ),
      )
      .all();

    if (preShiftOrders.length > 0) {
      tx.update(orders)
        .set({ shiftId, updatedAt: now })
        .where(
          inArray(
            orders.id,
            preShiftOrders.map((o) => o.id),
          ),
        )
        .run();
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "shift_opened",
      entityType: "shift",
      entityId: shiftId,
      amount: input.openingFloat,
      summary: `Opened ${input.shiftKind} shift (${businessDate}) with Rs ${input.openingFloat} float`,
      meta: {
        shiftKind: input.shiftKind,
        businessDate,
        openingFloat: input.openingFloat,
        attachedPreShiftCount: preShiftOrders.length,
      },
    });

    const report = buildShiftReport(tx, auth.branchId, shiftId);
    return { shift: report.shift, report };
  });

  publishPosEvent(opts.auth.branchId, "shift.updated", {
    shiftId: result.shift.id,
    action: "opened",
  });
  return result;
}

export function recordCashDrawerMove(
  db: PosDb,
  opts: {
    auth: AuthContext;
    shiftId: string;
    input: CashDrawerMoveInput;
    approvalToken: string | null;
  },
): { move: CashDrawerMoveDto; report: ShiftReportDto } {
  const result = db.transaction((tx) => {
    const { auth, shiftId, input } = opts;
    const shift = tx
      .select()
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.branchId, auth.branchId)))
      .get();
    if (!shift) {
      throw new ApiError(404, "SHIFT_NOT_FOUND", `Shift "${shiftId}" not found`);
    }
    if (shift.status !== "open") {
      throw new ApiError(409, "SHIFT_CLOSED", "Cannot record drawer moves on a closed shift");
    }

    const security = getBranchSecurityConfig(tx, auth.branchId);
    let approvedById: string | null = null;
    const needsApproval =
      !auth.perms.has("drawer") ||
      (security.drawerNeedsPin && input.kind === "no_sale" && auth.member.role !== "manager");
    if (needsApproval || opts.approvalToken) {
      const consumed = consumeApprovalToken(tx, {
        token: opts.approvalToken,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        action: "drawer",
        entityId: shiftId,
        amount: input.kind === "no_sale" ? undefined : input.amount,
        params: { kind: input.kind },
      });
      approvedById = consumed.approvedById;
    }

    const moveId = newId();
    const now = Date.now();
    tx.insert(cashDrawerMoves)
      .values({
        id: moveId,
        branchId: auth.branchId,
        shiftId,
        kind: input.kind,
        amount: input.amount,
        reason: input.reason,
        actorId: auth.member.id,
        approvedById,
        createdAt: now,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      approvedById,
      kind: "cash_drawer_move",
      entityType: "shift",
      entityId: shiftId,
      amount: input.amount,
      reason: input.reason || null,
      summary: `Drawer ${input.kind}${input.amount > 0 ? ` Rs ${input.amount}` : ""}`,
      meta: { moveId, kind: input.kind, amount: input.amount },
    });

    const report = buildShiftReport(tx, auth.branchId, shiftId);
    const move = report.drawerMoves.moves.find((m) => m.id === moveId)!;
    return { move, report };
  });

  publishPosEvent(opts.auth.branchId, "shift.updated", {
    shiftId: opts.shiftId,
    action: opts.input.kind,
    moveId: result.move.id,
  });
  return result;
}

/**
 * Contract #5 (part 2): Closes the open shift, computes expected cash & variance across
 * all payment methods, refunds, credit collections, and drawer moves, and logs `DayClose`.
 */
export function closeShift(
  db: PosDb,
  opts: { auth: AuthContext; shiftId: string; input: CloseShiftInput },
): { shift: ShiftDto; report: ShiftReportDto } {
  const result = db.transaction((tx) => {
    const { auth, shiftId, input } = opts;
    const shift = tx
      .select()
      .from(shifts)
      .where(and(eq(shifts.id, shiftId), eq(shifts.branchId, auth.branchId)))
      .get();
    if (!shift) {
      throw new ApiError(404, "SHIFT_NOT_FOUND", `Shift "${shiftId}" not found`);
    }
    if (shift.status !== "open") {
      throw new ApiError(409, "SHIFT_ALREADY_CLOSED", "This shift is already closed");
    }

    const openOrders: OpenShiftOrderDto[] = tx
      .select({
        id: orders.id,
        billNo: orders.billNo,
        serviceType: orders.serviceType,
        tableNo: orders.tableNo,
        total: orders.total,
      })
      .from(orders)
      .where(
        and(
          eq(orders.branchId, auth.branchId),
          inArray(orders.status, ["open", "parked"]),
        ),
      )
      .orderBy(asc(orders.openedAt))
      .all();

    if (openOrders.length > 0 && !input.carryOpenOrders) {
      throw new ApiError(
        409,
        "OPEN_ORDERS_EXIST",
        `${openOrders.length} open order(s) must be settled or explicitly carried over`,
        { openOrderCount: openOrders.length, openOrders },
      );
    }

    const preReport = buildShiftReport(tx, auth.branchId, shiftId);
    const variance = input.countedCash - preReport.expectedCash;
    const trimmedNotes = input.notes?.trim() ?? "";

    if (variance !== 0 && !trimmedNotes) {
      throw new ApiError(
        400,
        "VARIANCE_REASON_REQUIRED",
        "A reason is required when counted cash does not match expected cash",
        { expectedCash: preReport.expectedCash, countedCash: input.countedCash, variance },
      );
    }

    const now = Date.now();

    tx.update(shifts)
      .set({
        status: "closed",
        closedById: auth.member.id,
        closedAt: now,
        expectedCash: preReport.expectedCash,
        countedCash: input.countedCash,
        variance,
        notes: input.notes !== undefined ? trimmedNotes : shift.notes,
      })
      .where(eq(shifts.id, shiftId))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "DayClose",
      entityType: "shift",
      entityId: shiftId,
      amount: preReport.orders.netSales,
      reason: variance !== 0 ? trimmedNotes : null,
      summary: `Closed ${shift.shiftKind} shift (${shift.businessDate}): expected Rs ${preReport.expectedCash}, counted Rs ${input.countedCash} (variance ${variance >= 0 ? "+" : ""}${variance})`,
      meta: {
        shiftId,
        businessDate: shift.businessDate,
        expectedCash: preReport.expectedCash,
        countedCash: input.countedCash,
        variance,
        netSales: preReport.orders.netSales,
        totalRefunds: preReport.totalRefunds,
        carryOpenOrders: input.carryOpenOrders,
        carriedOpenOrderCount: openOrders.length,
      },
    });

    const report = buildShiftReport(tx, auth.branchId, shiftId);
    return { shift: report.shift, report };
  });

  publishPosEvent(opts.auth.branchId, "shift.updated", {
    shiftId: opts.shiftId,
    action: "closed",
  });
  return result;
}
