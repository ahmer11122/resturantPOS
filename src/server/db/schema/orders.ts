import { sql } from "drizzle-orm";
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
    deliveryZoneId: text("delivery_zone_id"),
    riderId: text("rider_id").references(() => staffMembers.id, { onDelete: "set null" }),
    dispatchStatus: text("dispatch_status", {
      enum: ["pending", "assigned", "out_for_delivery", "delivered", "failed"],
    }),
    assignedAt: integer("assigned_at"),
    dispatchedAt: integer("dispatched_at"),
    deliveredAt: integer("delivered_at"),
    codExpected: integer("cod_expected").notNull().default(0),
    codCollected: integer("cod_collected"),
    deliveryNotes: text("delivery_notes").notNull().default(""),
    riderSettlementId: text("rider_settlement_id"),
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
    loyaltyPointsRedeemed: integer("loyalty_points_redeemed").notNull().default(0),
    loyaltyDiscountAmount: integer("loyalty_discount_amount").notNull().default(0),
    loyaltyPointsEarned: integer("loyalty_points_earned").notNull().default(0),
    depositCreditAmount: integer("deposit_credit_amount").notNull().default(0),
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
    index("idx_orders_branch_shift").on(t.branchId, t.shiftId),
    index("idx_orders_branch_closed_at").on(t.branchId, t.closedAt),
    index("idx_orders_branch_dispatch").on(t.branchId, t.dispatchStatus),
    index("idx_orders_rider_bdate").on(t.riderId, t.businessDate),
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
  (t) => [
    index("idx_order_lines_order").on(t.orderId),
    index("idx_order_lines_menu_item").on(t.menuItemId),
  ],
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
    preparingAt: integer("preparing_at"),
    readyAt: integer("ready_at"),
    handedAt: integer("handed_at"),
    servedAt: integer("served_at"),
    claimedById: text("claimed_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    claimedByName: text("claimed_by_name"),
    claimedAt: integer("claimed_at"),
  },
  (t) => [
    index("idx_kitchen_tickets_branch_status_station").on(t.branchId, t.status, t.station),
  ],
);

export const shifts = sqliteTable(
  "shifts",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    shiftKind: text("shift_kind", { enum: ["day", "afternoon", "night"] })
      .notNull()
      .default("day"),
    businessDate: text("business_date").notNull(),
    openedById: text("opened_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    closedById: text("closed_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    openedAt: integer("opened_at").notNull(),
    closedAt: integer("closed_at"),
    openingFloat: integer("opening_float").notNull().default(0),
    expectedCash: integer("expected_cash").notNull().default(0),
    countedCash: integer("counted_cash"),
    variance: integer("variance"),
    status: text("status", { enum: ["open", "closed"] }).notNull().default("open"),
    notes: text("notes").notNull().default(""),
  },
  (t) => [
    uniqueIndex("uq_shifts_open_branch")
      .on(t.branchId)
      .where(sql`${t.status} = 'open'`),
    index("idx_shifts_branch_bdate").on(t.branchId, t.businessDate),
  ],
);

export const cashDrawerMoves = sqliteTable(
  "cash_drawer_moves",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    shiftId: text("shift_id")
      .notNull()
      .references(() => shifts.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["cash_in", "cash_out", "no_sale"] }).notNull(),
    amount: integer("amount").notNull().default(0),
    reason: text("reason").notNull().default(""),
    /** Linked to `expenses.id` in SLICE-09 when petty cash pays an expense. */
    expenseId: text("expense_id"),
    actorId: text("actor_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    approvedById: text("approved_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_cash_drawer_moves_shift").on(t.shiftId),
    index("idx_cash_drawer_moves_branch_kind_created").on(t.branchId, t.kind, t.createdAt),
  ],
);

export const promoCodes = sqliteTable(
  "promo_codes",
  {
    code: text("code").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    discountPct: real("discount_pct").notNull(),
    maxDiscount: integer("max_discount"),
    minOrder: integer("min_order").notNull().default(0),
    active: integer("active").notNull().default(1),
    expiresAt: integer("expires_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_promo_codes_branch_active").on(t.branchId, t.active)],
);

export const giftVouchers = sqliteTable(
  "gift_vouchers",
  {
    code: text("code").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    initialValue: integer("initial_value").notNull(),
    remainingValue: integer("remaining_value").notNull(),
    active: integer("active").notNull().default(1),
    expiresAt: integer("expires_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_gift_vouchers_branch_active").on(t.branchId, t.active)],
);

export const orderPayments = sqliteTable(
  "order_payments",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    shiftId: text("shift_id")
      .notNull()
      .references(() => shifts.id, { onDelete: "restrict" }),
    method: text("method", {
      enum: ["Cash", "Card", "JazzCash", "Easypaisa", "Bank", "Account", "Foodpanda", "GiftVoucher"],
    }).notNull(),
    voucherCode: text("voucher_code").references(() => giftVouchers.code, { onDelete: "set null" }),
    amount: integer("amount").notNull(),
    tendered: integer("tendered"),
    referenceNo: text("reference_no").notNull().default(""),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_order_payments_order").on(t.orderId),
    index("idx_order_payments_shift").on(t.shiftId),
    index("idx_order_payments_branch_created").on(t.branchId, t.createdAt),
  ],
);

export const orderRefunds = sqliteTable(
  "order_refunds",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    shiftId: text("shift_id")
      .notNull()
      .references(() => shifts.id, { onDelete: "restrict" }),
    originalPaymentId: text("original_payment_id").references(() => orderPayments.id, {
      onDelete: "set null",
    }),
    amount: integer("amount").notNull(),
    method: text("method", {
      enum: ["Cash", "Card", "JazzCash", "Easypaisa", "Bank", "Account", "Foodpanda", "GiftVoucher"],
    }).notNull(),
    reason: text("reason").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    approvedById: text("approved_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_order_refunds_order").on(t.orderId),
    index("idx_order_refunds_shift").on(t.shiftId),
    index("idx_order_refunds_branch_created").on(t.branchId, t.createdAt),
  ],
);

export const customerCreditPayments = sqliteTable(
  "customer_credit_payments",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    shiftId: text("shift_id").references(() => shifts.id, { onDelete: "set null" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    method: text("method", {
      enum: ["Cash", "Card", "JazzCash", "Easypaisa", "Bank"],
    }).notNull(),
    note: text("note").notNull().default(""),
    actorId: text("actor_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_customer_credit_payments_customer_created").on(t.customerId, t.createdAt)],
);

export const qrOrders = sqliteTable(
  "qr_orders",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    orderNo: integer("order_no").notNull(),
    tableNo: text("table_no").notNull(),
    guests: integer("guests").notNull().default(2),
    waiterName: text("waiter_name"),
    guestName: text("guest_name").notNull().default(""),
    note: text("note").notNull().default(""),
    linesJson: text("lines_json").notNull().default("[]"),
    total: integer("total").notNull().default(0),
    status: text("status", { enum: ["waiting", "accepted", "declined"] })
      .notNull()
      .default("waiting"),
    declineReason: text("decline_reason"),
    linkedOrderId: text("linked_order_id").references(() => orders.id, { onDelete: "set null" }),
    decidedById: text("decided_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
    decidedAt: integer("decided_at"),
  },
  (t) => [index("idx_qr_orders_branch_table_created").on(t.branchId, t.tableNo, t.createdAt)],
);

export const qrRequests = sqliteTable(
  "qr_requests",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    tableNo: text("table_no").notNull(),
    kind: text("kind", { enum: ["waiter", "bill"] }).notNull(),
    waiterName: text("waiter_name"),
    done: integer("done").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_qr_requests_branch_table_done").on(t.branchId, t.tableNo, t.done)],
);

export const deliveryZones = sqliteTable(
  "delivery_zones",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    fee: integer("fee").notNull().default(0),
    minOrder: integer("min_order").notNull().default(0),
    freeAbove: integer("free_above"),
    etaMins: integer("eta_mins").notNull().default(35),
    active: integer("active").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("idx_delivery_zones_branch_active").on(t.branchId, t.active)],
);

export const riderSettlements = sqliteTable(
  "rider_settlements",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    shiftId: text("shift_id")
      .notNull()
      .references(() => shifts.id, { onDelete: "restrict" }),
    riderId: text("rider_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    businessDate: text("business_date").notNull(),
    orderCount: integer("order_count").notNull().default(0),
    expectedCash: integer("expected_cash").notNull().default(0),
    submittedCash: integer("submitted_cash").notNull().default(0),
    variance: integer("variance").notNull().default(0),
    cashDrawerMoveId: text("cash_drawer_move_id").references(() => cashDrawerMoves.id, {
      onDelete: "set null",
    }),
    settledById: text("settled_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    note: text("note").notNull().default(""),
    settledAt: integer("settled_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_rider_settlements_branch_shift").on(t.branchId, t.shiftId),
    index("idx_rider_settlements_rider_bdate").on(t.riderId, t.businessDate),
  ],
);

export const loyaltyTransactions = sqliteTable(
  "loyalty_transactions",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    orderId: text("order_id").references(() => orders.id, { onDelete: "set null" }),
    kind: text("kind", {
      enum: ["earn", "redeem", "refund_reverse", "adjust"],
    }).notNull(),
    pointsDelta: integer("points_delta").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    rupeeValue: integer("rupee_value").notNull().default(0),
    note: text("note").notNull().default(""),
    actorId: text("actor_id").references(() => staffMembers.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_loyalty_tx_customer_created").on(t.customerId, t.createdAt)],
);

export type OrderRow = typeof orders.$inferSelect;
export type OrderLineRow = typeof orderLines.$inferSelect;
export type KitchenTicketRow = typeof kitchenTickets.$inferSelect;
export type ShiftRow = typeof shifts.$inferSelect;
export type CashDrawerMoveRow = typeof cashDrawerMoves.$inferSelect;
export type PromoCodeRow = typeof promoCodes.$inferSelect;
export type GiftVoucherRow = typeof giftVouchers.$inferSelect;
export type OrderPaymentRow = typeof orderPayments.$inferSelect;
export type OrderRefundRow = typeof orderRefunds.$inferSelect;
export type CustomerCreditPaymentRow = typeof customerCreditPayments.$inferSelect;
export type QrOrderRow = typeof qrOrders.$inferSelect;
export type QrRequestRow = typeof qrRequests.$inferSelect;
export type DeliveryZoneRow = typeof deliveryZones.$inferSelect;
export type RiderSettlementRow = typeof riderSettlements.$inferSelect;
export type LoyaltyTransactionRow = typeof loyaltyTransactions.$inferSelect;
