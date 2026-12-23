import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { staffMembers } from "./auth";
import { branches } from "./core";

export const suppliers = sqliteTable(
  "suppliers",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone").notNull().default(""),
    deliveryEveryDays: integer("delivery_every_days").notNull().default(2),
    creditTermsDays: integer("credit_terms_days").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_suppliers_branch").on(t.branchId)],
);

export const stockItems = sqliteTable(
  "stock_items",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    /** Standard units: "kg" | "L" | "pcs" (or custom symbol). */
    unit: text("unit").notNull().default("kg"),
    /** Integer base scale: 1000 for kg/L (g/ml), 1 for pcs/custom. */
    baseScale: integer("base_scale").notNull().default(1000),
    location: text("location").notNull().default("Dry store"),
    supplierId: text("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    /** PKR integer cost per display unit. */
    unitCost: integer("unit_cost").notNull().default(0),
    onHandBase: integer("on_hand_base").notNull().default(0),
    parLevelBase: integer("par_level_base").notNull().default(0),
    minLevelBase: integer("min_level_base").notNull().default(0),
    maxLevelBase: integer("max_level_base").notNull().default(0),
    reorderQtyBase: integer("reorder_qty_base").notNull().default(0),
    shelfDays: integer("shelf_days").notNull().default(0),
    perishable: integer("perishable").notNull().default(0),
    track: integer("track").notNull().default(1),
    expiresAt: integer("expires_at"),
    lastCountedAt: integer("last_counted_at"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("uq_stock_items_branch_sku").on(t.branchId, t.sku),
    index("idx_stock_items_branch").on(t.branchId),
  ],
);

export const stockMovements = sqliteTable(
  "stock_movements",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    stockItemId: text("stock_item_id")
      .notNull()
      .references(() => stockItems.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: ["purchase", "sale_deduct", "waste", "return_to_stock", "count_adjust"],
    }).notNull(),
    /** Signed scaled-integer delta (+ for inbound/return, - for sale_deduct/waste). */
    qtyDeltaBase: integer("qty_delta_base").notNull(),
    unitCost: integer("unit_cost").notNull().default(0),
    refType: text("ref_type"),
    /** Event-unique dedup key (e.g. "order_line:<lineId>:r<roundNo>:p<partIdx>"). */
    refId: text("ref_id"),
    reason: text("reason").notNull().default(""),
    actorId: text("actor_id").references(() => staffMembers.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_stock_movements_item_created").on(t.stockItemId, t.createdAt),
    uniqueIndex("uq_stock_move_ref")
      .on(t.stockItemId, t.kind, t.refType, t.refId)
      .where(sql`${t.refId} IS NOT NULL`),
  ],
);

export const purchaseOrders = sqliteTable(
  "purchase_orders",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    poNo: text("po_no").notNull(),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "restrict" }),
    status: text("status", { enum: ["draft", "ordered", "partial", "received", "cancelled"] })
      .notNull()
      .default("ordered"),
    linesJson: text("lines_json").notNull().default("[]"),
    totalAmount: integer("total_amount").notNull().default(0),
    paidAt: integer("paid_at"),
    createdAt: integer("created_at").notNull(),
    receivedAt: integer("received_at"),
  },
  (t) => [
    uniqueIndex("uq_purchase_orders_branch_po_no").on(t.branchId, t.poNo),
    index("idx_purchase_orders_branch_status").on(t.branchId, t.status),
  ],
);

export type SupplierRow = typeof suppliers.$inferSelect;
export type StockItemRow = typeof stockItems.$inferSelect;
export type StockMovementRow = typeof stockMovements.$inferSelect;
export type PurchaseOrderRow = typeof purchaseOrders.$inferSelect;
