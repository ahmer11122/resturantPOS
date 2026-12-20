import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { branches } from "./core";

export const staffMembers = sqliteTable(
  "staff_members",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    empId: text("emp_id").notNull().unique(),
    name: text("name").notNull(),
    phone: text("phone").notNull().default(""),
    title: text("title").notNull().default(""),
    photoUrl: text("photo_url").notNull().default(""),
    role: text("role", {
      enum: ["manager", "cashier", "waiter", "host", "kitchen-lead", "kitchen", "rider"],
    }).notNull(),
    workplaceStation: text("workplace_station").notNull().default(""),
    kdsStation: text("kds_station", {
      enum: ["Kitchen", "BBQ", "Tandoor", "Bar"],
    }),
    team: text("team", {
      enum: ["front", "counter", "kitchen", "delivery"],
    }).notNull(),
    hourlyRate: integer("hourly_rate").notNull().default(0),
    pinHash: text("pin_hash"),
    pinLength: integer("pin_length").notNull().default(4),
    extraPermsJson: text("extra_perms_json").notNull().default("[]"),
    revokedPermsJson: text("revoked_perms_json").notNull().default("[]"),
    active: integer("active").notNull().default(1),
    joinedAt: integer("joined_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [index("idx_staff_branch_active").on(t.branchId, t.active)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    locked: integer("locked").notNull().default(0),
    deviceLabel: text("device_label").notNull().default(""),
    expiresAt: integer("expires_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_sessions_member").on(t.memberId),
    index("idx_sessions_expires").on(t.expiresAt),
  ],
);

export const approvalTokens = sqliteTable(
  "approval_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    requestedById: text("requested_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    approvedById: text("approved_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    action: text("action", {
      enum: ["void", "refund", "discount", "drawer", "reprint", "cancel_order"],
    }).notNull(),
    entityId: text("entity_id"),
    maxAmount: integer("max_amount"),
    approvedParamsJson: text("approved_params_json").notNull().default("{}"),
    usedAt: integer("used_at"),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_approval_expires").on(t.expiresAt)],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    actorId: text("actor_id").references(() => staffMembers.id, { onDelete: "set null" }),
    approvedById: text("approved_by_id").references(() => staffMembers.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    summary: text("summary").notNull(),
    reason: text("reason"),
    amount: integer("amount"),
    metaJson: text("meta_json").notNull().default("{}"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_audit_branch_created").on(t.branchId, t.createdAt)],
);

export const attendancePunches = sqliteTable(
  "attendance_punches",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    businessDate: text("business_date").notNull(),
    scheduledStart: integer("scheduled_start"),
    scheduledEnd: integer("scheduled_end"),
    clockIn: integer("clock_in"),
    clockOut: integer("clock_out"),
    breakStartedAt: integer("break_started_at"),
    breakMins: integer("break_mins").notNull().default(0),
    status: text("status", {
      enum: ["scheduled", "clocked_in", "on_break", "clocked_out", "off"],
    })
      .notNull()
      .default("scheduled"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("idx_attendance_branch_date").on(t.branchId, t.businessDate),
    index("idx_attendance_member_date").on(t.memberId, t.businessDate),
    uniqueIndex("uq_attendance_member_business_date").on(t.branchId, t.memberId, t.businessDate),
  ],
);

export type StaffMemberRow = typeof staffMembers.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type ApprovalTokenRow = typeof approvalTokens.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type AttendancePunchRow = typeof attendancePunches.$inferSelect;
