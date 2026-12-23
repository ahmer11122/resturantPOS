import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { newId } from "@/lib/id";
import type { CreateCustomerInput, PayCustomerCreditInput } from "@/lib/validators/payments";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosTx } from "@/server/db";
import {
  customerCreditPayments,
  customers,
  loyaltyTransactions,
  orders,
  settings,
  type CustomerCreditPaymentRow,
  type CustomerRow,
  type LoyaltyTransactionRow,
  type OrderRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { getOpenShift, requireOpenShift } from "./shifts";

export const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().min(5).max(40).optional(),
    area: z.string().trim().max(120).optional(),
    address: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
    creditLimit: z.number().int().min(0).max(50_000_000).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Provide at least one field to update",
  });

export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export interface CustomerDto {
  id: string;
  homeBranchId: string;
  name: string;
  phone: string;
  area: string;
  address: string;
  notes: string;
  creditLimit: number;
  creditBalance: number;
  availableCredit: number;
  loyaltyPoints: number;
  createdAt: number;
  updatedAt: number;
}

export interface CustomerCreditPaymentDto {
  id: string;
  branchId: string;
  shiftId: string | null;
  customerId: string;
  amount: number;
  method: CustomerCreditPaymentRow["method"];
  note: string;
  actorId: string;
  createdAt: number;
}

export interface LoyaltyTransactionDto {
  id: string;
  branchId: string;
  customerId: string;
  orderId: string | null;
  kind: LoyaltyTransactionRow["kind"];
  pointsDelta: number;
  balanceAfter: number;
  rupeeValue: number;
  note: string;
  actorId: string | null;
  createdAt: number;
}

export interface CustomerVisitDto {
  id: string;
  billNo: number;
  serviceType: OrderRow["serviceType"];
  status: OrderRow["status"];
  businessDate: string;
  subtotal: number;
  discountAmount: number;
  loyaltyPointsRedeemed: number;
  loyaltyDiscountAmount: number;
  loyaltyPointsEarned: number;
  total: number;
  closedAt: number | null;
  openedAt: number;
}

export interface CustomerDetailDto {
  customer: CustomerDto;
  orders: CustomerVisitDto[];
  creditPayments: CustomerCreditPaymentDto[];
  loyaltyTransactions: LoyaltyTransactionDto[];
}

export interface LoyaltyPrefs {
  enabled: boolean;
  rate: number;
  maxRedeemPct: number;
}

export interface ApplyLoyaltyResult {
  pointsRedeemed: number;
  discountAmount: number;
  pointsEarned: number;
}

export interface ReverseLoyaltyResult {
  pointsReversed: number;
}

const MIN_LOYALTY_REDEEM_POINTS = 50;

function toCustomerDto(row: CustomerRow): CustomerDto {
  return {
    id: row.id,
    homeBranchId: row.homeBranchId,
    name: row.name,
    phone: row.phone,
    area: row.area,
    address: row.address ?? "",
    notes: row.notes ?? "",
    creditLimit: row.creditLimit,
    creditBalance: row.creditBalance,
    availableCredit: Math.max(0, row.creditLimit - row.creditBalance),
    loyaltyPoints: row.loyaltyPoints,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toCreditPaymentDto(row: CustomerCreditPaymentRow): CustomerCreditPaymentDto {
  return {
    id: row.id,
    branchId: row.branchId,
    shiftId: row.shiftId,
    customerId: row.customerId,
    amount: row.amount,
    method: row.method,
    note: row.note,
    actorId: row.actorId,
    createdAt: row.createdAt,
  };
}

function toLoyaltyTxDto(row: LoyaltyTransactionRow): LoyaltyTransactionDto {
  return {
    id: row.id,
    branchId: row.branchId,
    customerId: row.customerId,
    orderId: row.orderId,
    kind: row.kind,
    pointsDelta: row.pointsDelta,
    balanceAfter: row.balanceAfter,
    rupeeValue: row.rupeeValue,
    note: row.note,
    actorId: row.actorId,
    createdAt: row.createdAt,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(e.code ?? e.cause?.code ?? "");
  const msg = String(e.message ?? e.cause?.message ?? "");
  return code === "SQLITE_CONSTRAINT_UNIQUE" || msg.includes("UNIQUE constraint failed");
}

function readLoyaltyPrefs(tx: PosTx, branchId: string): LoyaltyPrefs {
  const row = tx
    .select({ prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  if (!row?.prefsJson) {
    return { enabled: false, rate: 1, maxRedeemPct: 50 };
  }
  try {
    const parsed = JSON.parse(row.prefsJson) as Record<string, unknown>;
    const enabled = parsed.loyalty === true;
    const rawRate = parsed.loyaltyRate;
    const rate =
      typeof rawRate === "number" && Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 1;
    const rawMax = parsed.loyaltyMaxRedeemPct;
    const maxRedeemPct =
      typeof rawMax === "number" && Number.isFinite(rawMax)
        ? Math.min(100, Math.max(0, rawMax))
        : 50;
    return { enabled, rate, maxRedeemPct };
  } catch {
    return { enabled: false, rate: 1, maxRedeemPct: 50 };
  }
}

export function listCustomers(
  db: PosDb,
  branchId: string,
  opts: { search?: string; creditOnly?: boolean } = {},
): CustomerDto[] {
  const rows = db
    .select()
    .from(customers)
    .where(eq(customers.homeBranchId, branchId))
    .orderBy(asc(customers.name))
    .all();

  const q = opts.search?.trim().toLowerCase() ?? "";
  return rows
    .filter((r) => {
      if (opts.creditOnly && r.creditLimit <= 0 && r.creditBalance <= 0) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q) ||
        r.area.toLowerCase().includes(q) ||
        (r.address ?? "").toLowerCase().includes(q)
      );
    })
    .map(toCustomerDto);
}

export function getCustomerDetail(
  db: PosDb,
  branchId: string,
  customerId: string,
  opts: { orderLimit?: number; loyaltyLimit?: number } = {},
): CustomerDetailDto {
  const row = db
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.homeBranchId, branchId)))
    .get();
  if (!row) {
    throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${customerId}" not found`);
  }

  const orderLimit = Math.min(100, Math.max(1, opts.orderLimit ?? 30));
  const loyaltyLimit = Math.min(200, Math.max(1, opts.loyaltyLimit ?? 50));

  const recentOrders = db
    .select({
      id: orders.id,
      billNo: orders.billNo,
      serviceType: orders.serviceType,
      status: orders.status,
      businessDate: orders.businessDate,
      subtotal: orders.subtotal,
      discountAmount: orders.discountAmount,
      loyaltyPointsRedeemed: orders.loyaltyPointsRedeemed,
      loyaltyDiscountAmount: orders.loyaltyDiscountAmount,
      loyaltyPointsEarned: orders.loyaltyPointsEarned,
      total: orders.total,
      closedAt: orders.closedAt,
      openedAt: orders.openedAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.branchId, branchId),
        eq(orders.customerId, customerId),
        eq(orders.status, "closed"),
      ),
    )
    .orderBy(desc(orders.closedAt), desc(orders.openedAt))
    .limit(orderLimit)
    .all();

  const creditPayments = listCustomerCreditPayments(db, branchId, customerId);

  const loyaltyRows = db
    .select()
    .from(loyaltyTransactions)
    .where(
      and(
        eq(loyaltyTransactions.branchId, branchId),
        eq(loyaltyTransactions.customerId, customerId),
      ),
    )
    .orderBy(desc(loyaltyTransactions.createdAt))
    .limit(loyaltyLimit)
    .all()
    .map(toLoyaltyTxDto);

  return {
    customer: toCustomerDto(row),
    orders: recentOrders,
    creditPayments,
    loyaltyTransactions: loyaltyRows,
  };
}

export function createCustomer(
  db: PosDb,
  opts: { auth: AuthContext; input: CreateCustomerInput },
): CustomerDto {
  return db.transaction((tx) => {
    const { auth, input } = opts;
    const now = Date.now();
    const id = newId();

    try {
      tx.insert(customers)
        .values({
          id,
          homeBranchId: auth.branchId,
          name: input.name,
          phone: input.phone,
          area: input.area,
          creditLimit: input.creditLimit,
          creditBalance: 0,
          loyaltyPoints: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(
          409,
          "CUSTOMER_EXISTS",
          `A customer with phone "${input.phone}" already exists`,
        );
      }
      throw err;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "customer_created",
      entityType: "customer",
      entityId: id,
      summary: `Created customer "${input.name}" (${input.phone})`,
      meta: { creditLimit: input.creditLimit },
    });

    const row = tx.select().from(customers).where(eq(customers.id, id)).get()!;
    return toCustomerDto(row);
  });
}

export function updateCustomer(
  db: PosDb,
  opts: { auth: AuthContext; customerId: string; input: UpdateCustomerInput },
): CustomerDto {
  return db.transaction((tx) => {
    const { auth, customerId, input } = opts;
    const existing = tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, customerId), eq(customers.homeBranchId, auth.branchId)))
      .get();
    if (!existing) {
      throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${customerId}" not found`);
    }

    if (input.phone !== undefined && input.phone !== existing.phone) {
      const clash = tx
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.phone, input.phone), ne(customers.id, customerId)))
        .get();
      if (clash) {
        throw new ApiError(
          409,
          "CUSTOMER_EXISTS",
          `A customer with phone "${input.phone}" already exists`,
        );
      }
    }

    const now = Date.now();
    const patch: Partial<typeof customers.$inferInsert> = { updatedAt: now };
    if (input.name !== undefined) patch.name = input.name;
    if (input.phone !== undefined) patch.phone = input.phone;
    if (input.area !== undefined) patch.area = input.area;
    if (input.address !== undefined) patch.address = input.address;
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.creditLimit !== undefined) patch.creditLimit = input.creditLimit;

    try {
      tx.update(customers).set(patch).where(eq(customers.id, customerId)).run();
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ApiError(
          409,
          "CUSTOMER_EXISTS",
          `A customer with phone "${input.phone ?? existing.phone}" already exists`,
        );
      }
      throw err;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "customer_updated",
      entityType: "customer",
      entityId: customerId,
      summary: `Updated customer "${input.name ?? existing.name}"`,
      meta: { changedFields: Object.keys(input) },
    });

    const updated = tx.select().from(customers).where(eq(customers.id, customerId)).get()!;
    return toCustomerDto(updated);
  });
}

/**
 * Applies loyalty point redemption and earning for a paid order inside an existing sync tx.
 * Reads `prefs.loyalty`, `prefs.loyaltyRate` (default 1), and `prefs.loyaltyMaxRedeemPct` (default 50).
 */
export function applyLoyaltyForPaidOrderTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    customerId: string;
    orderId: string;
    subtotal: number;
    redeemPoints?: number;
  },
): ApplyLoyaltyResult {
  const { auth, customerId, orderId } = opts;
  const subtotal = Math.max(0, Math.round(opts.subtotal));
  const requestedRedeem = Math.max(0, Math.trunc(opts.redeemPoints ?? 0));

  const prefs = readLoyaltyPrefs(tx, auth.branchId);
  if (!prefs.enabled) {
    if (requestedRedeem > 0) {
      throw new ApiError(400, "LOYALTY_DISABLED", "Loyalty program is currently disabled");
    }
    return { pointsRedeemed: 0, discountAmount: 0, pointsEarned: 0 };
  }

  const customer = tx
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.homeBranchId, auth.branchId)))
    .get();
  if (!customer) {
    throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${customerId}" not found`);
  }

  // Prevent accidental double accrual/redemption on the same order
  const existingTx = tx
    .select({ id: loyaltyTransactions.id })
    .from(loyaltyTransactions)
    .where(
      and(
        eq(loyaltyTransactions.branchId, auth.branchId),
        eq(loyaltyTransactions.orderId, orderId),
      ),
    )
    .limit(1)
    .get();
  if (existingTx) {
    throw new ApiError(
      409,
      "LOYALTY_ALREADY_APPLIED",
      "Loyalty points have already been applied to this order",
    );
  }

  const now = Date.now();
  let balance = customer.loyaltyPoints;
  let pointsRedeemed = 0;
  let discountAmount = 0;

  if (requestedRedeem > 0) {
    if (requestedRedeem < MIN_LOYALTY_REDEEM_POINTS) {
      throw new ApiError(
        400,
        "LOYALTY_MIN_REDEEM",
        `Minimum ${MIN_LOYALTY_REDEEM_POINTS} points required to redeem`,
        { minPoints: MIN_LOYALTY_REDEEM_POINTS, attempted: requestedRedeem },
      );
    }
    if (requestedRedeem > balance) {
      throw new ApiError(
        409,
        "INSUFFICIENT_LOYALTY_POINTS",
        `Customer only has ${balance} loyalty points available`,
        { availablePoints: balance, attempted: requestedRedeem },
      );
    }
    const maxRedeem = Math.floor((subtotal * prefs.maxRedeemPct) / 100);
    if (requestedRedeem > maxRedeem) {
      throw new ApiError(
        400,
        "LOYALTY_REDEEM_CAP_EXCEEDED",
        `Maximum redeemable on this order is ${maxRedeem} points (${prefs.maxRedeemPct}% of subtotal)`,
        { maxRedeem, maxRedeemPct: prefs.maxRedeemPct, attempted: requestedRedeem },
      );
    }

    balance -= requestedRedeem;
    pointsRedeemed = requestedRedeem;
    discountAmount = requestedRedeem;

    tx.insert(loyaltyTransactions)
      .values({
        id: newId(),
        branchId: auth.branchId,
        customerId: customer.id,
        orderId,
        kind: "redeem",
        pointsDelta: -pointsRedeemed,
        balanceAfter: balance,
        rupeeValue: discountAmount,
        note: `Redeemed ${pointsRedeemed} pts`,
        actorId: auth.member.id,
        createdAt: now,
      })
      .run();
  }

  const spendAfterDiscount = Math.max(0, subtotal - discountAmount);
  const pointsEarned = Math.floor(Math.floor(spendAfterDiscount / 100) * prefs.rate);

  if (pointsEarned > 0) {
    balance += pointsEarned;
    tx.insert(loyaltyTransactions)
      .values({
        id: newId(),
        branchId: auth.branchId,
        customerId: customer.id,
        orderId,
        kind: "earn",
        pointsDelta: pointsEarned,
        balanceAfter: balance,
        rupeeValue: pointsEarned,
        note: `Earned ${pointsEarned} pts`,
        actorId: auth.member.id,
        createdAt: now,
      })
      .run();
  }

  if (balance !== customer.loyaltyPoints) {
    tx.update(customers)
      .set({ loyaltyPoints: balance, updatedAt: now })
      .where(eq(customers.id, customer.id))
      .run();
  }

  return { pointsRedeemed, discountAmount, pointsEarned };
}

/**
 * Proportionally reverses earned loyalty points for a refunded order inside an existing sync tx.
 */
export function reverseLoyaltyForRefundTx(
  tx: PosTx,
  opts: {
    auth: AuthContext;
    orderId: string;
    refundAmount: number;
    orderTotal: number;
  },
): ReverseLoyaltyResult {
  const { auth, orderId, refundAmount, orderTotal } = opts;
  if (refundAmount <= 0 || orderTotal <= 0) {
    return { pointsReversed: 0 };
  }

  const earnedRows = tx
    .select({
      customerId: loyaltyTransactions.customerId,
      pointsDelta: loyaltyTransactions.pointsDelta,
    })
    .from(loyaltyTransactions)
    .where(
      and(
        eq(loyaltyTransactions.branchId, auth.branchId),
        eq(loyaltyTransactions.orderId, orderId),
        eq(loyaltyTransactions.kind, "earn"),
      ),
    )
    .all();

  if (earnedRows.length === 0) {
    return { pointsReversed: 0 };
  }

  const customerId = earnedRows[0]!.customerId;
  const totalEarned = earnedRows.reduce((acc, r) => acc + Math.max(0, r.pointsDelta), 0);
  if (totalEarned <= 0) {
    return { pointsReversed: 0 };
  }

  const reversedRow = tx
    .select({
      total: sql<number>`COALESCE(SUM(ABS(${loyaltyTransactions.pointsDelta})), 0)`,
    })
    .from(loyaltyTransactions)
    .where(
      and(
        eq(loyaltyTransactions.branchId, auth.branchId),
        eq(loyaltyTransactions.orderId, orderId),
        eq(loyaltyTransactions.kind, "refund_reverse"),
      ),
    )
    .get();
  const alreadyReversed = Number(reversedRow?.total ?? 0);
  const remainingReversible = Math.max(0, totalEarned - alreadyReversed);
  if (remainingReversible <= 0) {
    return { pointsReversed: 0 };
  }

  const isFullRefund = refundAmount >= orderTotal;
  const rawReverse = isFullRefund
    ? remainingReversible
    : Math.floor((totalEarned * refundAmount) / orderTotal);
  const targetReverse = Math.min(remainingReversible, Math.max(0, rawReverse));
  if (targetReverse <= 0) {
    return { pointsReversed: 0 };
  }

  const customer = tx
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.homeBranchId, auth.branchId)))
    .get();
  if (!customer) {
    return { pointsReversed: 0 };
  }

  const pointsReversed = Math.min(Math.max(0, customer.loyaltyPoints), targetReverse);
  const nextBalance = Math.max(0, customer.loyaltyPoints - pointsReversed);
  const now = Date.now();

  if (pointsReversed > 0) {
    tx.update(customers)
      .set({ loyaltyPoints: nextBalance, updatedAt: now })
      .where(eq(customers.id, customer.id))
      .run();
  }

  tx.insert(loyaltyTransactions)
    .values({
      id: newId(),
      branchId: auth.branchId,
      customerId: customer.id,
      orderId,
      kind: "refund_reverse",
      pointsDelta: -pointsReversed,
      balanceAfter: nextBalance,
      rupeeValue: pointsReversed,
      note:
        pointsReversed < targetReverse
          ? `Reversed ${pointsReversed} of ${targetReverse} pts on refund (balance capped at 0)`
          : `Reversed ${pointsReversed} pts on refund`,
      actorId: auth.member.id,
      createdAt: now,
    })
    .run();

  return { pointsReversed };
}

/**
 * Records a Khata (customer credit) repayment inside an existing sync transaction.
 * Cash repayments require an active open shift so cash entering the till is reconciled in Z-report.
 */
export function payCustomerCreditTx(
  tx: PosTx,
  opts: { auth: AuthContext; customerId: string; input: PayCustomerCreditInput },
): { customer: CustomerDto; payment: CustomerCreditPaymentDto } {
  const { auth, customerId, input } = opts;
  const customer = tx
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.homeBranchId, auth.branchId)))
    .get();
  if (!customer) {
    throw new ApiError(404, "CUSTOMER_NOT_FOUND", `Customer "${customerId}" not found`);
  }

  if (customer.creditBalance <= 0) {
    throw new ApiError(409, "NO_CREDIT_BALANCE", `${customer.name} has no outstanding credit balance`);
  }
  if (input.amount > customer.creditBalance) {
    throw new ApiError(
      400,
      "OVERPAYMENT",
      `Repayment Rs ${input.amount} exceeds outstanding balance Rs ${customer.creditBalance}`,
      { creditBalance: customer.creditBalance, attempted: input.amount },
    );
  }

  const openShift =
    input.method === "Cash"
      ? requireOpenShift(tx, auth.branchId)
      : getOpenShift(tx, auth.branchId);

  const now = Date.now();
  const paymentId = newId();
  const nextBalance = customer.creditBalance - input.amount;

  tx.update(customers)
    .set({ creditBalance: nextBalance, updatedAt: now })
    .where(eq(customers.id, customer.id))
    .run();

  tx.insert(customerCreditPayments)
    .values({
      id: paymentId,
      branchId: auth.branchId,
      shiftId: openShift?.id ?? null,
      customerId: customer.id,
      amount: input.amount,
      method: input.method,
      note: input.note,
      actorId: auth.member.id,
      createdAt: now,
    })
    .run();

  writeAuditLog(tx, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "customer_credit_paid",
    entityType: "customer",
    entityId: customer.id,
    amount: input.amount,
    reason: input.note || null,
    summary: `Received Rs ${input.amount} (${input.method}) on ${customer.name}'s account (balance Rs ${nextBalance})`,
    meta: { paymentId, method: input.method, previousBalance: customer.creditBalance, nextBalance },
  });

  const updated = tx.select().from(customers).where(eq(customers.id, customer.id)).get()!;
  const payment = tx
    .select()
    .from(customerCreditPayments)
    .where(eq(customerCreditPayments.id, paymentId))
    .get()!;

  return {
    customer: toCustomerDto(updated),
    payment: toCreditPaymentDto(payment),
  };
}

export function listCustomerCreditPayments(
  db: PosDb,
  branchId: string,
  customerId: string,
): CustomerCreditPaymentDto[] {
  return db
    .select()
    .from(customerCreditPayments)
    .where(
      and(
        eq(customerCreditPayments.branchId, branchId),
        eq(customerCreditPayments.customerId, customerId),
      ),
    )
    .orderBy(desc(customerCreditPayments.createdAt))
    .all()
    .map(toCreditPaymentDto);
}
