import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { staffMembers } from "./auth";
import { branches } from "./core";
import { cashDrawerMoves } from "./orders";

export const expenses = sqliteTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    vendor: text("vendor").notNull().default("Not given"),
    category: text("category", {
      enum: ["ing", "bev", "sal", "rent", "util", "fuel", "pack", "rep", "cln", "mkt", "del", "oth"],
    }).notNull(),
    payMethod: text("pay_method", {
      enum: ["drawer", "petty", "bank", "jazz", "card"],
    })
      .notNull()
      .default("drawer"),
    amount: integer("amount").notNull(),
    paidAmount: integer("paid_amount").notNull().default(0),
    dueBy: integer("due_by"),
    isRecurring: integer("is_recurring").notNull().default(0),
    recurringKey: text("recurring_key"),
    hasReceipt: integer("has_receipt").notNull().default(0),
    receiptUrl: text("receipt_url").notNull().default(""),
    note: text("note").notNull().default(""),
    status: text("status", { enum: ["approved", "pending", "rejected"] })
      .notNull()
      .default("approved"),
    submittedById: text("submitted_by_id").references(() => staffMembers.id, {
      onDelete: "set null",
    }),
    submittedByName: text("submitted_by_name").notNull().default(""),
    decidedById: text("decided_by_id").references(() => staffMembers.id, {
      onDelete: "set null",
    }),
    decidedAt: integer("decided_at"),
    businessDate: text("business_date").notNull(),
    spentAt: integer("spent_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [
    index("idx_expenses_branch_status_spent").on(t.branchId, t.status, t.spentAt),
    index("idx_expenses_branch_bdate").on(t.branchId, t.businessDate),
    index("idx_expenses_branch_recurring").on(t.branchId, t.recurringKey),
  ],
);

export const expensePayments = sqliteTable(
  "expense_payments",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    payMethod: text("pay_method", {
      enum: ["drawer", "petty", "bank", "jazz", "card"],
    }).notNull(),
    cashDrawerMoveId: text("cash_drawer_move_id").references(() => cashDrawerMoves.id, {
      onDelete: "set null",
    }),
    actorId: text("actor_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    note: text("note").notNull().default(""),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_expense_payments_expense").on(t.expenseId, t.createdAt),
    uniqueIndex("uq_expense_payments_drawer_move")
      .on(t.cashDrawerMoveId)
      .where(sql`${t.cashDrawerMoveId} IS NOT NULL`),
  ],
);

export type ExpenseRow = typeof expenses.$inferSelect;
export type ExpensePaymentRow = typeof expensePayments.$inferSelect;
