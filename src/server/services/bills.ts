import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { newId } from "@/lib/id";
import type { OrderPaymentMethod } from "@/lib/pricing";
import type { RefundBillInput, ReprintBillInput, VoidBillInput } from "@/lib/validators/payments";
import { consumeApprovalToken, type AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  auditLogs,
  customers,
  diningTables,
  giftVouchers,
  kitchenTickets,
  orderLines,
  orderPayments,
  orderRefunds,
  orders,
  staffMembers,
  type AuditLogRow,
  type KitchenTicketRow,
  type OrderLineRow,
  type OrderPaymentRow,
  type OrderRefundRow,
  type OrderRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { reverseLoyaltyForRefundTx } from "./customers";
import {
  insertStationTickets,
  toOrderDto,
  toOrderPaymentDto,
  type OrderDto,
  type OrderPaymentDto,
} from "./orders";
import { getBranchSecurityConfig } from "./settings";
import { requireOpenShift } from "./shifts";

export interface OrderRefundDto {
  id: string;
  orderId: string;
  branchId: string;
  shiftId: string;
  originalPaymentId: string | null;
  amount: number;
  method: OrderPaymentMethod;
  reason: string;
  actorId: string;
  actorName: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  createdAt: number;
}

const BILL_AUDIT_KINDS = [
  "order_created",
  "order_round_sent",
  "order_line_voided",
  "order_discount",
  "order_discount_applied",
  "order_updated",
  "order_paid",
  "bill_voided",
  "bill_refunded",
  "bill_reprinted",
  "cancel_order",
  "order_cancelled",
] as const;

export interface BillChangeLogDto {
  id: string;
  kind: string;
  summary: string;
  reason: string | null;
  amount: number | null;
  actorId: string | null;
  actorName: string | null;
  approvedById: string | null;
  approvedByName: string | null;
  createdAt: number;
}

export interface BillDto extends OrderDto {
  serverName: string | null;
  cashierName: string | null;
  voidedByName: string | null;
  payments: OrderPaymentDto[];
  refunds: OrderRefundDto[];
  changes: BillChangeLogDto[];
  paidAmount: number;
  refundedAmount: number;
}

function loadStaffNames(tx: PosDbOrTx, ids: Array<string | null | undefined>): Map<string, string> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = tx
    .select({ id: staffMembers.id, name: staffMembers.name })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function toRefundDto(row: OrderRefundRow, staffNames: Map<string, string>): OrderRefundDto {
  return {
    id: row.id,
    orderId: row.orderId,
    branchId: row.branchId,
    shiftId: row.shiftId,
    originalPaymentId: row.originalPaymentId,
    amount: row.amount,
    method: row.method,
    reason: row.reason,
    actorId: row.actorId,
    actorName: staffNames.get(row.actorId) ?? null,
    approvedById: row.approvedById,
    approvedByName: row.approvedById ? (staffNames.get(row.approvedById) ?? null) : null,
    createdAt: row.createdAt,
  };
}

function toChangeLogDto(row: AuditLogRow, staffNames: Map<string, string>): BillChangeLogDto {
  return {
    id: row.id,
    kind: row.kind,
    summary: row.summary,
    reason: row.reason,
    amount: row.amount,
    actorId: row.actorId,
    actorName: row.actorId ? (staffNames.get(row.actorId) ?? null) : null,
    approvedById: row.approvedById,
    approvedByName: row.approvedById ? (staffNames.get(row.approvedById) ?? null) : null,
    createdAt: row.createdAt,
  };
}

function hydrateBills(tx: PosDbOrTx, orderRows: OrderRow[]): BillDto[] {
  if (orderRows.length === 0) return [];
  const orderIds = orderRows.map((o) => o.id);
  const branchIds = [...new Set(orderRows.map((o) => o.branchId))];

  const lineRows = tx
    .select()
    .from(orderLines)
    .where(inArray(orderLines.orderId, orderIds))
    .orderBy(asc(orderLines.createdAt))
    .all();
  const linesByOrder = new Map<string, OrderLineRow[]>();
  const lineToOrderId = new Map<string, string>();
  for (const l of lineRows) {
    lineToOrderId.set(l.id, l.orderId);
    const list = linesByOrder.get(l.orderId);
    if (list) list.push(l);
    else linesByOrder.set(l.orderId, [l]);
  }

  const ticketRows = tx
    .select()
    .from(kitchenTickets)
    .where(inArray(kitchenTickets.orderId, orderIds))
    .orderBy(asc(kitchenTickets.startedAt))
    .all();
  const ticketsByOrder = new Map<string, KitchenTicketRow[]>();
  for (const t of ticketRows) {
    const list = ticketsByOrder.get(t.orderId);
    if (list) list.push(t);
    else ticketsByOrder.set(t.orderId, [t]);
  }

  const paymentRows = tx
    .select()
    .from(orderPayments)
    .where(inArray(orderPayments.orderId, orderIds))
    .orderBy(asc(orderPayments.createdAt))
    .all();
  const paymentsByOrder = new Map<string, OrderPaymentRow[]>();
  for (const p of paymentRows) {
    const list = paymentsByOrder.get(p.orderId);
    if (list) list.push(p);
    else paymentsByOrder.set(p.orderId, [p]);
  }

  const refundRows = tx
    .select()
    .from(orderRefunds)
    .where(inArray(orderRefunds.orderId, orderIds))
    .orderBy(asc(orderRefunds.createdAt))
    .all();
  const refundsByOrder = new Map<string, OrderRefundRow[]>();
  for (const r of refundRows) {
    const list = refundsByOrder.get(r.orderId);
    if (list) list.push(r);
    else refundsByOrder.set(r.orderId, [r]);
  }

  const auditEntityIds = [...orderIds, ...lineRows.map((l) => l.id)];
  const auditRows =
    auditEntityIds.length > 0
      ? tx
          .select()
          .from(auditLogs)
          .where(
            and(
              inArray(auditLogs.branchId, branchIds),
              inArray(auditLogs.entityId, auditEntityIds),
              inArray(auditLogs.kind, [...BILL_AUDIT_KINDS]),
            ),
          )
          .orderBy(asc(auditLogs.createdAt))
          .all()
      : [];

  const auditsByOrder = new Map<string, AuditLogRow[]>();
  for (const a of auditRows) {
    if (!a.entityId) continue;
    const ownerOrderId = lineToOrderId.get(a.entityId) ?? a.entityId;
    const list = auditsByOrder.get(ownerOrderId);
    if (list) list.push(a);
    else auditsByOrder.set(ownerOrderId, [a]);
  }

  const staffNames = loadStaffNames(tx, [
    ...orderRows.flatMap((o) => [o.serverId, o.cashierId, o.voidedById]),
    ...refundRows.flatMap((r) => [r.actorId, r.approvedById]),
    ...auditRows.flatMap((a) => [a.actorId, a.approvedById]),
  ]);

  return orderRows.map((o) => {
    const base = toOrderDto(o, linesByOrder.get(o.id) ?? [], ticketsByOrder.get(o.id) ?? []);
    const payments = (paymentsByOrder.get(o.id) ?? []).map(toOrderPaymentDto);
    const refunds = (refundsByOrder.get(o.id) ?? []).map((r) => toRefundDto(r, staffNames));
    const changes = (auditsByOrder.get(o.id) ?? []).map((a) => toChangeLogDto(a, staffNames));
    return {
      ...base,
      serverName: o.serverId ? (staffNames.get(o.serverId) ?? null) : null,
      cashierName: o.cashierId ? (staffNames.get(o.cashierId) ?? null) : null,
      voidedByName: o.voidedById ? (staffNames.get(o.voidedById) ?? null) : null,
      payments,
      refunds,
      changes,
      paidAmount: payments.reduce((acc, p) => acc + p.amount, 0),
      refundedAmount: refunds.reduce((acc, r) => acc + r.amount, 0),
    };
  });
}

export function listBills(
  db: PosDb,
  branchId: string,
  opts: { status?: string; businessDate?: string; shiftId?: string; limit?: number } = {},
): BillDto[] {
  const filters = [eq(orders.branchId, branchId)];
  if (
    opts.status === "open" ||
    opts.status === "parked" ||
    opts.status === "closed" ||
    opts.status === "cancelled" ||
    opts.status === "voided"
  ) {
    filters.push(eq(orders.status, opts.status));
  }
  if (opts.businessDate) {
    filters.push(eq(orders.businessDate, opts.businessDate));
  }
  if (opts.shiftId) {
    filters.push(eq(orders.shiftId, opts.shiftId));
  }

  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const rows = db
    .select()
    .from(orders)
    .where(and(...filters))
    .orderBy(desc(orders.openedAt))
    .limit(limit)
    .all();

  return hydrateBills(db, rows);
}

export function getBillById(tx: PosDbOrTx, branchId: string, billId: string): BillDto {
  const row = tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, billId), eq(orders.branchId, branchId)))
    .get();
  if (!row) {
    throw new ApiError(404, "BILL_NOT_FOUND", `Bill "${billId}" not found`);
  }
  return hydrateBills(tx, [row])[0]!;
}

/**
 * Voids an unpaid open/parked bill before payment.
 * Requires `voids` permission OR scoped `X-Approval-Token` (`action: "void"`).
 * Paid bills cannot be voided — callers must issue a refund via `refundBillTx`.
 */
export function voidBill(
  db: PosDb,
  opts: {
    auth: AuthContext;
    billId: string;
    input: VoidBillInput;
    approvalToken: string | null;
  },
): BillDto {
  return db.transaction((tx) => {
    const { auth, billId, input } = opts;
    const order = tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, billId), eq(orders.branchId, auth.branchId)))
      .get();
    if (!order) {
      throw new ApiError(404, "BILL_NOT_FOUND", `Bill "${billId}" not found`);
    }
    if (order.status === "closed") {
      throw new ApiError(
        409,
        "BILL_ALREADY_PAID",
        "Paid bills cannot be voided; use the refund endpoint instead",
      );
    }
    if (order.status === "voided" || order.status === "cancelled") {
      throw new ApiError(409, "BILL_ALREADY_VOIDED", `Bill #${order.billNo} is already ${order.status}`);
    }

    let approvedById: string | null = null;
    const security = getBranchSecurityConfig(tx, auth.branchId);
    const needsApproval =
      !auth.perms.has("voids") ||
      (security.pinVoids && order.total > security.voidLimit && auth.member.role !== "manager");
    if (needsApproval || opts.approvalToken) {
      const consumed = consumeApprovalToken(tx, {
        token: opts.approvalToken,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        action: "void",
        entityId: billId,
        amount: order.total,
      });
      approvedById = consumed.approvedById;
    }

    const lines = tx
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, billId))
      .orderBy(asc(orderLines.createdAt))
      .all();
    const sentDeltas = lines
      .filter((l) => l.sentQty > 0)
      .map((line) => ({ line, deltaQty: line.sentQty }));

    const now = Date.now();
    if (sentDeltas.length > 0) {
      const existingVoids = tx
        .select({ id: kitchenTickets.id })
        .from(kitchenTickets)
        .where(and(eq(kitchenTickets.orderId, billId), eq(kitchenTickets.kind, "void_kot")))
        .all();

      insertStationTickets(tx, {
        order,
        deltas: sentDeltas,
        kind: "void_kot",
        roundNo: Math.max(1, ...lines.map((l) => l.roundNo)),
        ticketNo: `#${order.billNo}-x${existingVoids.length + 1}`,
        voidReason: input.reason,
      });

      for (const { line, deltaQty } of sentDeltas) {
        tx.update(orderLines)
          .set({
            qty: 0,
            sentQty: 0,
            voidedQty: line.voidedQty + deltaQty,
            voidReason: input.reason,
          })
          .where(eq(orderLines.id, line.id))
          .run();
      }
    }

    tx.update(orders)
      .set({
        status: "voided",
        voidReason: input.reason,
        voidedById: approvedById ?? auth.member.id,
        closedAt: now,
        updatedAt: now,
      })
      .where(eq(orders.id, billId))
      .run();

    if (order.tableId) {
      const nextStatus = sentDeltas.length > 0 ? "cleaning" : "available";
      tx.update(diningTables)
        .set({
          status: nextStatus,
          activeOrderId: null,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.id, order.tableId))
        .run();

      tx.update(diningTables)
        .set({
          status: nextStatus,
          mergedIntoTableId: null,
          guests: null,
          seatedAt: null,
          assignedServerId: null,
          updatedAt: now,
        })
        .where(eq(diningTables.mergedIntoTableId, order.tableId))
        .run();
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      approvedById,
      kind: "bill_voided",
      entityType: "order",
      entityId: billId,
      amount: order.total,
      reason: input.reason,
      summary: `Voided bill #${order.billNo}: ${input.reason}`,
      meta: { billNo: order.billNo, hadSentItems: sentDeltas.length > 0 },
    });

    return getBillById(tx, auth.branchId, billId);
  });
}

/**
 * Contract #4: Partial or full refund of a closed bill inside an existing sync tx.
 * Designed to run inside `withIdempotency(db, ..., (tx) => refundBillTx(tx, ...))`.
 */
export function refundBillTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    billId: string;
    input: RefundBillInput;
    approvalToken: string | null;
  },
): { bill: BillDto; refund: OrderRefundDto } {
  const { auth, billId, input } = opts;

  const order = tx
    .select()
    .from(orders)
    .where(and(eq(orders.id, billId), eq(orders.branchId, auth.branchId)))
    .get();
  if (!order) {
    throw new ApiError(404, "BILL_NOT_FOUND", `Bill "${billId}" not found`);
  }
  if (order.status !== "closed") {
    throw new ApiError(
      409,
      "BILL_NOT_CLOSED",
      `Bill #${order.billNo} is "${order.status}" and cannot be refunded`,
    );
  }

  // Require active open shift for ALL refunds (`409 SHIFT_REQUIRED`)
  const shift = requireOpenShift(tx, auth.branchId);

  const payments = tx
    .select()
    .from(orderPayments)
    .where(eq(orderPayments.orderId, billId))
    .orderBy(asc(orderPayments.createdAt))
    .all();

  const existingRefunds = tx
    .select()
    .from(orderRefunds)
    .where(eq(orderRefunds.orderId, billId))
    .all();

  const refundedSoFar = existingRefunds.reduce((acc, r) => acc + r.amount, 0);
  if (refundedSoFar + input.amount > order.total) {
    throw new ApiError(
      400,
      "REFUND_EXCEEDS_TOTAL",
      `Refund of Rs ${input.amount} exceeds refundable remainder Rs ${Math.max(0, order.total - refundedSoFar)}`,
      {
        orderTotal: order.total,
        refundedSoFar,
        requested: input.amount,
      },
    );
  }

  let originalPayment: OrderPaymentRow | null = null;
  if (input.originalPaymentId) {
    originalPayment = payments.find((p) => p.id === input.originalPaymentId) ?? null;
    if (!originalPayment) {
      throw new ApiError(
        400,
        "INVALID_PAYMENT_REF",
        `Payment "${input.originalPaymentId}" does not belong to bill #${order.billNo}`,
      );
    }
  } else {
    originalPayment =
      payments.find((p) => p.method !== "GiftVoucher") ?? payments[0] ?? null;
  }

  const refundMethod: OrderPaymentMethod = input.method ?? originalPayment?.method ?? "Cash";

  let approvedById: string | null = null;
  const security = getBranchSecurityConfig(tx, auth.branchId);
  const needsApproval =
    !auth.perms.has("refunds") ||
    (security.refundsNeedManager && auth.member.role !== "manager");
  if (needsApproval || opts.approvalToken) {
    const consumed = consumeApprovalToken(tx, {
      token: opts.approvalToken,
      branchId: auth.branchId,
      requestedById: auth.member.id,
      action: "refund",
      entityId: billId,
      amount: input.amount,
    });
    approvedById = consumed.approvedById;
  }

  const now = Date.now();
  const refundId = newId();
  tx.insert(orderRefunds)
    .values({
      id: refundId,
      orderId: billId,
      branchId: auth.branchId,
      shiftId: shift.id,
      originalPaymentId: originalPayment?.id ?? null,
      amount: input.amount,
      method: refundMethod,
      reason: input.reason,
      actorId: auth.member.id,
      approvedById,
      createdAt: now,
    })
    .run();

  // Keep Khata credit balance & gift voucher balances reconciled on refunds
  if (refundMethod === "Account" && order.customerId) {
    const customer = tx
      .select()
      .from(customers)
      .where(eq(customers.id, order.customerId))
      .get();
    if (customer) {
      tx.update(customers)
        .set({
          creditBalance: Math.max(0, customer.creditBalance - input.amount),
          updatedAt: now,
        })
        .where(eq(customers.id, customer.id))
        .run();
    }
  } else if (refundMethod === "GiftVoucher" && originalPayment?.voucherCode) {
    const voucher = tx
      .select()
      .from(giftVouchers)
      .where(eq(giftVouchers.code, originalPayment.voucherCode))
      .get();
    if (voucher) {
      tx.update(giftVouchers)
        .set({
          remainingValue: Math.min(voucher.initialValue, voucher.remainingValue + input.amount),
        })
        .where(eq(giftVouchers.code, voucher.code))
        .run();
    }
  }

  const loyaltyReversal = reverseLoyaltyForRefundTx(tx, {
    auth,
    orderId: billId,
    refundAmount: input.amount,
    orderTotal: order.total,
  });

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    approvedById,
    kind: "bill_refunded",
    entityType: "order",
    entityId: billId,
    amount: input.amount,
    reason: input.reason,
    summary: `Refunded Rs ${input.amount} (${refundMethod}) on bill #${order.billNo}: ${input.reason}`,
    meta: {
      refundId,
      shiftId: shift.id,
      originalPaymentId: originalPayment?.id ?? null,
      method: refundMethod,
      loyaltyPointsReversed: loyaltyReversal.pointsReversed,
    },
  });

  const bill = getBillById(tx, auth.branchId, billId);
  const refund = bill.refunds.find((r) => r.id === refundId)!;
  return { bill, refund };
}

export function reprintBill(
  db: PosDb,
  opts: {
    auth: AuthContext;
    billId: string;
    input: ReprintBillInput;
    approvalToken: string | null;
  },
): { bill: BillDto; printWarnings: string[] } {
  return db.transaction((tx) => {
    const { auth, billId, input } = opts;
    const bill = getBillById(tx, auth.branchId, billId);
    const security = getBranchSecurityConfig(tx, auth.branchId);

    let approvedById: string | null = null;
    const needsApproval = security.reprintNeedsPin && auth.member.role !== "manager";
    if (needsApproval || opts.approvalToken) {
      const consumed = consumeApprovalToken(tx, {
        token: opts.approvalToken,
        branchId: auth.branchId,
        requestedById: auth.member.id,
        action: "reprint",
        entityId: billId,
      });
      approvedById = consumed.approvedById;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      approvedById,
      kind: "bill_reprinted",
      entityType: "order",
      entityId: billId,
      amount: bill.total,
      reason: input.reason || null,
      summary: `Reprinted receipt for bill #${bill.billNo}`,
      meta: { billNo: bill.billNo },
    });

    return { bill, printWarnings: [] };
  });
}
