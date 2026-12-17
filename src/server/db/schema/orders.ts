import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { staffMembers } from "./auth";
import { branches } from "./core";
import { menuItems } from "./menu";
import { customers, diningTables } from "./tables";

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    /** Linked to `shifts.id` upon payment/settlement in SLICE-05. */
    shiftId: text("shift_id"),
    billNo: integer("bill_no").notNull(),
    serviceType: text("service_type", {
      enum: ["dine-in", "takeaway", "delivery", "foodpanda"],
    }).notNull(),
    payWhen: text("pay_when", { enum: ["before", "after"] }).notNull().default("after"),
    status: text("status", {
      enum: ["open", "parked", "closed", "cancelled", "voided"],
    })
      .notNull()
      .default("open"),
    tableId: text("table_id").references(() => diningTables.id, { onDelete: "set null" }),
    tableNo: text("table_no"),
    customerId: text("customer_id").references(() => customers.id, { onDelete: "set null" }),
    customerName: text("customer_name").notNull().default(""),
    guests: integer("guests").notNull().default(1),
    deliveryPhone: text("delivery_phone").notNull().default(""),
    deliveryAddress: text("delivery_address").notNull().default(""),
    serverId: text("server_id").references(() => staffMembers.id, { onDelete: "set null" }),
    cashierId: text("cashier_id").references(() => staffMembers.id, { onDelete: "set null" }),
    promoCode: text("promo_code"),
    subtotal: integer("subtotal").notNull().default(0),
    discountPct: real("discount_pct").notNull().default(0),
    discountAmount: integer("discount_amount").notNull().default(0),
    serviceCharge: integer("service_charge").notNull().default(0),
    packagingFee: integer("packaging_fee").notNull().default(0),
    deliveryFee: integer("delivery_fee").notNull().default(0),
    taxBps: integer("tax_bps").notNull().default(0),
    taxAmount: integer("tax_amount").notNull().default(0),
    roundOff: integer("round_off").notNull().default(0),
    total: integer("total").notNull().default(0),
    tipAmount: integer("tip_amount").notNull().default(0),
    prepaid: integer("prepaid").notNull().default(0),
    voidReason: text("void_reason"),
    voidedById: text("voided_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    businessDate: text("business_date").notNull(),
    openedAt: integer("opened_at").notNull(),
    closedAt: integer("closed_at"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("idx_orders_branch_status").on(t.branchId, t.status),
    index("idx_orders_branch_bdate").on(t.branchId, t.businessDate),
    uniqueIndex("uq_orders_branch_bill_no").on(t.branchId, t.billNo),
  ],
);

export const orderLines = sqliteTable(
  "order_lines",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** Nullable for open-price custom items. */
    menuItemId: text("menu_item_id").references(() => menuItems.id, { onDelete: "set null" }),
    variantId: text("variant_id"),
    name: text("name").notNull(),
    detail: text("detail").notNull().default(""),
    addOnsJson: text("add_ons_json").notNull().default("[]"),
    station: text("station", {
      enum: ["Kitchen", "BBQ", "Tandoor", "Bar"],
    })
      .notNull()
      .default("Kitchen"),
    unitPrice: integer("unit_price").notNull(),
    unitCost: integer("unit_cost").notNull().default(0),
    qty: integer("qty").notNull(),
    /** Quantity already dispatched to the kitchen (prevents duplicate KOTs on send-round). */
    sentQty: integer("sent_qty").notNull().default(0),
    voidedQty: integer("voided_qty").notNull().default(0),
    roundNo: integer("round_no").notNull().default(1),
    note: text("note").notNull().default(""),
    voidReason: text("void_reason"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_order_lines_order").on(t.orderId)],
);

export const kitchenTickets = sqliteTable(
  "kitchen_tickets",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    ticketNo: text("ticket_no").notNull(),
    kind: text("kind", { enum: ["kot", "void_kot"] }).notNull().default("kot"),
    station: text("station", {
      enum: ["Kitchen", "BBQ", "Tandoor", "Bar"],
    }).notNull(),
    sourceLabel: text("source_label").notNull(),
    serviceType: text("service_type", {
      enum: ["dine-in", "takeaway", "delivery", "foodpanda"],
    }).notNull(),
    roundNo: integer("round_no").notNull().default(1),
    status: text("status", {
      enum: ["new", "preparing", "ready", "handed", "served"],
    })
      .notNull()
      .default("new"),
    itemsJson: text("items_json").notNull().default("[]"),
    startedAt: integer("started_at").notNull(),
    readyAt: integer("ready_at"),
    servedAt: integer("served_at"),
  },
  (t) => [
    index("idx_kitchen_tickets_branch_status_station").on(t.branchId, t.status, t.station),
  ],
);

export type OrderRow = typeof orders.$inferSelect;
export type OrderLineRow = typeof orderLines.$inferSelect;
export type KitchenTicketRow = typeof kitchenTickets.$inferSelect;
