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
  (t) => [
    index("idx_approval_expires").on(t.expiresAt),
    index("idx_approval_used_expires").on(t.usedAt, t.expiresAt),
  ],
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
  (t) => [
    index("idx_audit_branch_created").on(t.branchId, t.createdAt),
    index("idx_audit_branch_kind_created").on(t.branchId, t.kind, t.createdAt),
  ],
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
      enum: ["scheduled", "clocked_in", "on_break", "clocked_out", "off", "leave"],
    })
      .notNull()
      .default("scheduled"),
    note: text("note").notNull().default(""),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("idx_attendance_branch_date").on(t.branchId, t.businessDate),
    index("idx_attendance_member_date").on(t.memberId, t.businessDate),
    uniqueIndex("uq_attendance_member_business_date").on(t.branchId, t.memberId, t.businessDate),
  ],
);

export const attendancePunchEdits = sqliteTable(
  "attendance_punch_edits",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    punchId: text("punch_id")
      .notNull()
      .references(() => attendancePunches.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    businessDate: text("business_date").notNull(),
    prevClockIn: integer("prev_clock_in"),
    prevClockOut: integer("prev_clock_out"),
    prevBreakMins: integer("prev_break_mins").notNull().default(0),
    newClockIn: integer("new_clock_in"),
    newClockOut: integer("new_clock_out"),
    newBreakMins: integer("new_break_mins").notNull().default(0),
    reason: text("reason").notNull(),
    editedById: text("edited_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_punch_edits_punch").on(t.punchId, t.createdAt)],
);

export const staffLeaves = sqliteTable(
  "staff_leaves",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: ["annual", "sick", "casual", "unpaid"],
    }).notNull(),
    isPaid: integer("is_paid").notNull().default(0),
    fromDate: text("from_date").notNull(),
    toDate: text("to_date").notNull(),
    days: integer("days").notNull().default(1),
    reason: text("reason").notNull().default(""),
    status: text("status", { enum: ["approved", "cancelled"] })
      .notNull()
      .default("approved"),
    createdById: text("created_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("idx_staff_leaves_branch_from").on(t.branchId, t.fromDate),
    index("idx_staff_leaves_member_from").on(t.memberId, t.fromDate),
  ],
);

export const staffAdvances = sqliteTable(
  "staff_advances",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    repaidAmount: integer("repaid_amount").notNull().default(0),
    payMethod: text("pay_method", {
      enum: ["drawer", "petty", "bank", "jazz", "ledger"],
    })
      .notNull()
      .default("ledger"),
    cashDrawerMoveId: text("cash_drawer_move_id"),
    reason: text("reason").notNull().default(""),
    status: text("status", {
      enum: ["open", "repaid", "cancelled"],
    })
      .notNull()
      .default("open"),
    issuedById: text("issued_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    businessDate: text("business_date").notNull(),
    issuedAt: integer("issued_at").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("idx_staff_advances_branch_member_status").on(t.branchId, t.memberId, t.status)],
);

export const payrollRuns = sqliteTable(
  "payroll_runs",
  {
    id: text("id").primaryKey(),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    runNo: text("run_no").notNull(),
    fromDate: text("from_date").notNull(),
    toDate: text("to_date").notNull(),
    paidBreaks: integer("paid_breaks").notNull().default(0),
    status: text("status", { enum: ["draft", "paid"] })
      .notNull()
      .default("draft"),
    staffCount: integer("staff_count").notNull().default(0),
    grossTotal: integer("gross_total").notNull().default(0),
    advancesTotal: integer("advances_total").notNull().default(0),
    netTotal: integer("net_total").notNull().default(0),
    payMethod: text("pay_method").notNull().default("bank"),
    expenseId: text("expense_id"),
    createdById: text("created_by_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    paidAt: integer("paid_at"),
    notes: text("notes").notNull().default(""),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_payroll_runs_branch_created").on(t.branchId, t.createdAt)],
);

export const payrollRunItems = sqliteTable(
  "payroll_run_items",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => payrollRuns.id, { onDelete: "cascade" }),
    branchId: text("branch_id")
      .notNull()
      .references(() => branches.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "restrict" }),
    empId: text("emp_id").notNull(),
    memberName: text("member_name").notNull(),
    role: text("role").notNull(),
    hourlyRate: integer("hourly_rate").notNull().default(0),
    daysWorked: integer("days_worked").notNull().default(0),
    leaveDays: integer("leave_days").notNull().default(0),
    regularMins: integer("regular_mins").notNull().default(0),
    overtimeMins: integer("overtime_mins").notNull().default(0),
    regularPay: integer("regular_pay").notNull().default(0),
    overtimePay: integer("overtime_pay").notNull().default(0),
    advanceDeduction: integer("advance_deduction").notNull().default(0),
    grossPay: integer("gross_pay").notNull().default(0),
    netPay: integer("net_pay").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("uq_payroll_run_items_run_member").on(t.runId, t.memberId)],
);

export type StaffMemberRow = typeof staffMembers.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type ApprovalTokenRow = typeof approvalTokens.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
export type AttendancePunchRow = typeof attendancePunches.$inferSelect;
export type AttendancePunchEditRow = typeof attendancePunchEdits.$inferSelect;
export type StaffLeaveRow = typeof staffLeaves.$inferSelect;
export type StaffAdvanceRow = typeof staffAdvances.$inferSelect;
export type PayrollRunRow = typeof payrollRuns.$inferSelect;
export type PayrollRunItemRow = typeof payrollRunItems.$inferSelect;
