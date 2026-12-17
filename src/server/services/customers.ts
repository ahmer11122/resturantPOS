import { and, asc, desc, eq } from "drizzle-orm";
import { newId } from "@/lib/id";
import type { CreateCustomerInput, PayCustomerCreditInput } from "@/lib/validators/payments";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosTx } from "@/server/db";
import {
  customerCreditPayments,
  customers,
  type CustomerCreditPaymentRow,
  type CustomerRow,
} from "@/server/db/schema";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { getOpenShift, requireOpenShift } from "./shifts";

export interface CustomerDto {
  id: string;
  homeBranchId: string;
  name: string;
  phone: string;
  area: string;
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

function toCustomerDto(row: CustomerRow): CustomerDto {
  return {
    id: row.id,
    homeBranchId: row.homeBranchId,
    name: row.name,
    phone: row.phone,
    area: row.area,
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

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(e.code ?? e.cause?.code ?? "");
  const msg = String(e.message ?? e.cause?.message ?? "");
  return code === "SQLITE_CONSTRAINT_UNIQUE" || msg.includes("UNIQUE constraint failed");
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
        r.area.toLowerCase().includes(q)
      );
    })
    .map(toCustomerDto);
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
