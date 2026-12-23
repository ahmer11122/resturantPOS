import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const branches = sqliteTable("branches", {
  id: text("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  phone: text("phone").notNull().default(""),
  opensAt: text("opens_at").notNull().default("12:00"),
  closesAt: text("closes_at").notNull().default("01:00"),
  isOpen: integer("is_open").notNull().default(1),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const settings = sqliteTable("settings", {
  id: text("id").primaryKey(),
  branchId: text("branch_id")
    .notNull()
    .unique()
    .references(() => branches.id, { onDelete: "cascade" }),
  restaurantName: text("restaurant_name").notNull().default("Spice Route"),
  legalName: text("legal_name").notNull().default("Spice Route Foods (Pvt) Ltd"),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  ntn: text("ntn").notNull().default(""),
  praNo: text("pra_no").notNull().default(""),
  logoUrl: text("logo_url").notNull().default(""),
  dayClosesAt: text("day_closes_at").notNull().default("04:00"),
  deductOn: text("deduct_on", { enum: ["sent", "paid"] }).notNull().default("sent"),
  taxAuthority: text("tax_authority").notNull().default("PRA"),
  taxCashBps: integer("tax_cash_bps").notNull().default(1600),
  taxCardBps: integer("tax_card_bps").notNull().default(500),
  taxInclusive: integer("tax_inclusive").notNull().default(0),
  serviceEnabled: integer("service_enabled").notNull().default(0),
  serviceRateBps: integer("service_rate_bps").notNull().default(500),
  serviceOnJson: text("service_on_json").notNull().default('["dine"]'),
  deliveryFee: integer("delivery_fee").notNull().default(150),
  freeDeliveryAbove: integer("free_delivery_above").notNull().default(2500),
  packagingEnabled: integer("packaging_enabled").notNull().default(1),
  packagingFee: integer("packaging_fee").notNull().default(50),
  roundMode: text("round_mode", { enum: ["off", "1", "5", "10"] }).notNull().default("5"),
  receiptConfigJson: text("receipt_config_json").notNull().default("{}"),
  securityConfigJson: text("security_config_json").notNull().default("{}"),
  prefsJson: text("prefs_json").notNull().default("{}"),
  updatedAt: integer("updated_at").notNull(),
});

export const sequences = sqliteTable("sequences", {
  key: text("key").primaryKey(),
  value: integer("value").notNull().default(0),
});

export const idempotencyKeys = sqliteTable(
  "idempotency_keys",
  {
    key: text("key").notNull(),
    branchId: text("branch_id").notNull(),
    route: text("route").notNull(),
    actorId: text("actor_id"),
    requestHash: text("request_hash").notNull(),
    statusCode: integer("status_code").notNull(),
    responseJson: text("response_json").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.branchId, t.route] }),
    index("idx_idempotency_created_at").on(t.createdAt),
  ],
);

export const printers = sqliteTable(
  "printers",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    linkType: text("link_type", { enum: ["LAN", "USB"] }).notNull().default("LAN"),
    address: text("address").notNull().default(""),
    paperWidth: integer("paper_width").notNull().default(80),
    prints: text("prints", { enum: ["receipt", "Kitchen", "BBQ", "Tandoor", "Bar"] })
      .notNull()
      .default("Kitchen"),
    kickDrawer: integer("kick_drawer").notNull().default(0),
    enabled: integer("enabled").notNull().default(1),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("idx_printers_branch").on(t.branchId)],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    severity: text("severity", { enum: ["info", "warn", "urgent"] })
      .notNull()
      .default("info"),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    href: text("href").notNull().default("/"),
    entityType: text("entity_type").notNull().default(""),
    entityId: text("entity_id").notNull().default(""),
    dedupKey: text("dedup_key"),
    targetRolesJson: text("target_roles_json").notNull().default("[]"),
    targetMemberId: text("target_member_id"),
    createdAt: integer("created_at").notNull(),
    resolvedAt: integer("resolved_at"),
  },
  (t) => [
    index("idx_notifications_branch_created").on(t.branchId, t.createdAt),
    uniqueIndex("uq_notifications_active_dedup")
      .on(t.branchId, t.dedupKey)
      .where(sql`${t.dedupKey} IS NOT NULL AND ${t.resolvedAt} IS NULL`),
  ],
);

export const notificationReads = sqliteTable(
  "notification_reads",
  {
    notificationId: text("notification_id")
      .notNull()
      .references(() => notifications.id, { onDelete: "cascade" }),
    memberId: text("member_id").notNull(),
    readAt: integer("read_at"),
    dismissedAt: integer("dismissed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.notificationId, t.memberId] }),
    index("idx_notification_reads_member").on(t.memberId),
  ],
);

export type BranchRow = typeof branches.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;
export type SequenceRow = typeof sequences.$inferSelect;
export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect;
export type PrinterRow = typeof printers.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type NotificationReadRow = typeof notificationReads.$inferSelect;
