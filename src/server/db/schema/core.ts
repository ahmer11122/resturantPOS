import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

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

export type BranchRow = typeof branches.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;
export type SequenceRow = typeof sequences.$inferSelect;
export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect;
export type PrinterRow = typeof printers.$inferSelect;
