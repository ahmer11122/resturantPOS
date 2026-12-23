import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { staffMembers } from "./auth";
import { branches } from "./core";

export const floorAreas = sqliteTable("floor_areas", {
  id: text("id").primaryKey(),
  branchId: text("branch_id")
    .notNull()
    .references(() => branches.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  prefix: text("prefix").notNull().default("T"),
  decorJson: text("decor_json").notNull().default("[]"),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});

export const diningTables = sqliteTable(
  "dining_tables",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    areaId: text("area_id")
      .notNull()
      .references(() => floorAreas.id, { onDelete: "cascade" }),
    tableNo: text("table_no").notNull(),
    seats: integer("seats").notNull().default(4),
    cx: integer("cx").notNull().default(140),
    cy: integer("cy").notNull().default(110),
    status: text("status", {
      enum: ["available", "occupied", "billing", "reserved", "cleaning"],
    })
      .notNull()
      .default("available"),
    activeOrderId: text("active_order_id"),
    mergedIntoTableId: text("merged_into_table_id"),
    assignedServerId: text("assigned_server_id").references(() => staffMembers.id, {
      onDelete: "set null",
    }),
    guests: integer("guests"),
    seatedAt: integer("seated_at"),
    /** Stable revocable token printed on table QR stickers. */
    qrToken: text("qr_token").notNull().unique(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [uniqueIndex("uq_dining_tables_branch_no").on(t.branchId, t.tableNo)],
);

export const reservations = sqliteTable(
  "reservations",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    tableId: text("table_id").references(() => diningTables.id, { onDelete: "set null" }),
    customerName: text("customer_name").notNull(),
    phone: text("phone").notNull().default(""),
    guests: integer("guests").notNull().default(2),
    startsAt: integer("starts_at").notNull(),
    endsAt: integer("ends_at").notNull(),
    status: text("status", {
      enum: ["booked", "confirmed", "arrived", "completed", "no-show", "cancelled"],
    })
      .notNull()
      .default("booked"),
    source: text("source").notNull().default("Phone"),
    occasion: text("occasion"),
    note: text("note").notNull().default(""),
    depositAmount: integer("deposit_amount").notNull().default(0),
    depositPaid: integer("deposit_paid").notNull().default(0),
    customerId: text("customer_id").references(() => customers.id, { onDelete: "set null" }),
    linkedOrderId: text("linked_order_id"),
    depositMethod: text("deposit_method", {
      enum: ["Cash", "Card", "JazzCash", "Easypaisa", "Bank"],
    }),
    depositPaidAt: integer("deposit_paid_at"),
    depositShiftId: text("deposit_shift_id"),
    depositAppliedOrderId: text("deposit_applied_order_id"),
    depositRefundedAt: integer("deposit_refunded_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("idx_reservations_branch_starts_status").on(t.branchId, t.startsAt, t.status),
  ],
);

export const customers = sqliteTable("customers", {
  id: text("id").primaryKey(),
  homeBranchId: text("home_branch_id")
    .notNull()
    .references(() => branches.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  phone: text("phone").notNull().unique(),
  area: text("area").notNull().default(""),
  address: text("address").notNull().default(""),
  notes: text("notes").notNull().default(""),
  creditLimit: integer("credit_limit").notNull().default(10_000),
  creditBalance: integer("credit_balance").notNull().default(0),
  loyaltyPoints: integer("loyalty_points").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export type FloorAreaRow = typeof floorAreas.$inferSelect;
export type DiningTableRow = typeof diningTables.$inferSelect;
export type ReservationRow = typeof reservations.$inferSelect;
export type CustomerRow = typeof customers.$inferSelect;
