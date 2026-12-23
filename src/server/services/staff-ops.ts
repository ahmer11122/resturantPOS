import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { RoleId } from "@/lib/permissions";
import type { TeamId } from "@/lib/staff-data";
import { assertBranchScope, requirePerm, type AuthContext } from "@/server/auth/guard";
import type { PosDb, PosDbOrTx } from "@/server/db";
import {
  attendancePunchEdits,
  attendancePunches,
  cashDrawerMoves,
  expensePayments,
  expenses,
  payrollRunItems,
  payrollRuns,
  settings,
  staffAdvances,
  staffLeaves,
  staffMembers,
  type AttendancePunchEditRow,
  type AttendancePunchRow,
  type PayrollRunItemRow,
  type PayrollRunRow,
  type StaffAdvanceRow,
  type StaffLeaveRow,
} from "@/server/db/schema";
import { nextSequence } from "@/server/db/sequences";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";
import { requireOpenShift } from "./shifts";
import {
  computePunchWorkedMins,
  getPayrollReport,
  mondayOfBusinessDate,
  type AttendancePunchDto,
} from "./staff";

const TIME_ZONE = "Asia/Karachi";
const KARACHI_OFFSET_MS = 5 * 3_600_000;
const DAY_MS = 86_400_000;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const ADVANCE_PAY_METHODS = ["drawer", "petty", "bank", "jazz", "ledger"] as const;
export type AdvancePayMethod = (typeof ADVANCE_PAY_METHODS)[number];

export const PAY_RUN_METHODS = ["drawer", "petty", "bank", "jazz", "card"] as const;
export type PayRunMethod = (typeof PAY_RUN_METHODS)[number];

export const LEAVE_KINDS = ["annual", "sick", "casual", "unpaid"] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const dateSchema = z.string().trim().refine(isValidCalendarDate, {
  message: "Date must be a valid YYYY-MM-DD value",
});

/* ------------------------------------------------------------ Zod schemas */

export const rosterQuerySchema = z.object({
  weekStart: dateSchema.optional(),
});

export const upsertRosterShiftSchema = z
  .object({
    memberId: z.string().trim().min(1, "Member is required"),
    businessDate: dateSchema,
    off: z.boolean().optional().default(false),
    startTime: z.string().trim().regex(TIME_RE, "Start time must be HH:MM").nullable().optional(),
    endTime: z.string().trim().regex(TIME_RE, "End time must be HH:MM").nullable().optional(),
    scheduledStart: z.number().int().positive().nullable().optional(),
    scheduledEnd: z.number().int().positive().nullable().optional(),
    note: z.string().trim().max(240).optional(),
  })
  .refine(
    (v) => {
      if (v.off) return true;
      const hasTimes = v.startTime != null && v.endTime != null;
      const hasEpoch = v.scheduledStart != null && v.scheduledEnd != null;
      const clearing =
        v.startTime === null &&
        v.endTime === null &&
        (v.scheduledStart == null) &&
        (v.scheduledEnd == null);
      const clearingEpoch =
        v.scheduledStart === null &&
        v.scheduledEnd === null &&
        (v.startTime == null) &&
        (v.endTime == null);
      return hasTimes || hasEpoch || clearing || clearingEpoch;
    },
    { message: "Provide both start and end times, or mark as day off" },
  );

export const copyWeekRosterSchema = z.object({
  targetWeekStart: dateSchema,
});

export const listLeavesQuerySchema = z.object({
  memberId: z.string().trim().min(1).optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  status: z.enum(["approved", "cancelled"]).optional(),
});

export const createLeaveSchema = z
  .object({
    memberId: z.string().trim().min(1, "Member is required"),
    kind: z.enum(LEAVE_KINDS),
    fromDate: dateSchema,
    toDate: dateSchema,
    isPaid: z.boolean().optional(),
    reason: z.string().trim().max(300).optional().default(""),
  })
  .refine((v) => v.fromDate <= v.toDate, {
    message: "End date must not be before start date",
    path: ["toDate"],
  });

export const memberPunchesQuerySchema = z
  .object({
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "from date must not be after to date",
    path: ["to"],
  });

export const correctPunchSchema = z
  .object({
    businessDate: dateSchema,
    clockIn: z.number().int().positive().nullable(),
    clockOut: z.number().int().positive().nullable(),
    breakMins: z.number().int().min(0).max(720).default(0),
    reason: z
      .string()
      .trim()
      .min(3, "Reason must be at least 3 characters")
      .max(300),
  })
  .refine(
    (v) => v.clockOut === null || (v.clockIn !== null && v.clockOut >= v.clockIn),
    {
      message: "Clock-out must be at or after clock-in",
      path: ["clockOut"],
    },
  );

export const listAdvancesQuerySchema = z.object({
  memberId: z.string().trim().min(1).optional(),
  status: z.enum(["open", "repaid", "cancelled"]).optional(),
});

export const issueAdvanceSchema = z.object({
  memberId: z.string().trim().min(1, "Member is required"),
  amount: z.number().int().min(1, "Amount must be at least Rs 1").max(1_000_000),
  payMethod: z.enum(ADVANCE_PAY_METHODS),
  reason: z.string().trim().max(300).optional().default(""),
});

export const createPayRunSchema = z
  .object({
    fromDate: dateSchema,
    toDate: dateSchema,
    notes: z.string().trim().max(400).optional().default(""),
  })
  .refine((v) => v.fromDate <= v.toDate, {
    message: "End date must not be before start date",
    path: ["toDate"],
  });

export const markPayRunPaidSchema = z.object({
  payMethod: z.enum(PAY_RUN_METHODS),
});

export type UpsertRosterShiftInput = z.infer<typeof upsertRosterShiftSchema>;
export type CreateLeaveInput = z.infer<typeof createLeaveSchema>;
export type CorrectPunchInput = z.infer<typeof correctPunchSchema> & { memberId: string };
export type IssueAdvanceInput = z.infer<typeof issueAdvanceSchema>;
export type CreatePayRunInput = z.infer<typeof createPayRunSchema>;
export type MarkPayRunPaidInput = { runId: string; payMethod: PayRunMethod };

/* ------------------------------------------------------------ DTOs */

export interface RosterCellDto {
  punchId: string;
  businessDate: string;
  scheduledStart: number | null;
  scheduledEnd: number | null;
  startTime: string | null;
  endTime: string | null;
  clockIn: number | null;
  clockOut: number | null;
  status: AttendancePunchRow["status"];
  note: string;
}

export interface RosterMemberDto {
  id: string;
  empId: string;
  name: string;
  title: string;
  role: RoleId;
  team: TeamId;
  photoUrl: string;
  active: boolean;
  shifts: Record<string, RosterCellDto | null>;
}

export interface WeekRosterDto {
  branchId: string;
  businessDate: string;
  weekStart: string;
  weekEnd: string;
  days: string[];
  members: RosterMemberDto[];
}

export interface StaffLeaveDto {
  id: string;
  branchId: string;
  memberId: string;
  memberName: string;
  empId: string;
  role: RoleId;
  kind: LeaveKind;
  isPaid: boolean;
  fromDate: string;
  toDate: string;
  days: number;
  reason: string;
  status: StaffLeaveRow["status"];
  createdById: string;
  createdByName: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PunchEditDto {
  id: string;
  punchId: string;
  memberId: string;
  businessDate: string;
  prevClockIn: number | null;
  prevClockOut: number | null;
  prevBreakMins: number;
  newClockIn: number | null;
  newClockOut: number | null;
  newBreakMins: number;
  reason: string;
  editedById: string;
  editedByName: string | null;
  createdAt: number;
}

export interface MemberPunchWithEditsDto extends AttendancePunchDto {
  note: string;
  edits: PunchEditDto[];
}

export interface MemberPunchesResponse {
  branchId: string;
  memberId: string;
  from: string;
  to: string;
  paidBreaks: boolean;
  punches: MemberPunchWithEditsDto[];
}

export interface StaffAdvanceDto {
  id: string;
  branchId: string;
  memberId: string;
  memberName: string;
  empId: string;
  role: RoleId;
  amount: number;
  repaidAmount: number;
  remainingAmount: number;
  payMethod: AdvancePayMethod;
  cashDrawerMoveId: string | null;
  reason: string;
  status: StaffAdvanceRow["status"];
  issuedById: string;
  issuedByName: string | null;
  businessDate: string;
  issuedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface PayRunItemDto {
  id: string;
  runId: string;
  memberId: string;
  empId: string;
  memberName: string;
  role: string;
  hourlyRate: number;
  daysWorked: number;
  leaveDays: number;
  regularMins: number;
  overtimeMins: number;
  regularPay: number;
  overtimePay: number;
  advanceDeduction: number;
  grossPay: number;
  netPay: number;
}

export interface PayRunDto {
  id: string;
  branchId: string;
  runNo: string;
  fromDate: string;
  toDate: string;
  paidBreaks: boolean;
  status: PayrollRunRow["status"];
  staffCount: number;
  grossTotal: number;
  advancesTotal: number;
  netTotal: number;
  payMethod: string;
  expenseId: string | null;
  createdById: string;
  createdByName: string | null;
  paidAt: number | null;
  notes: string;
  createdAt: number;
  items: PayRunItemDto[];
}

/* ------------------------------------------------------------ Helpers */

function requireManager(auth: AuthContext, actionLabel: string): void {
  if (auth.member.role !== "manager") {
    throw new ApiError(403, "FORBIDDEN", `Only a manager can ${actionLabel}`);
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function resolveBranchOpsConfig(tx: PosDbOrTx, branchId: string): {
  dayClosesAt: string;
  paidBreaks: boolean;
} {
  const row = tx
    .select({ dayClosesAt: settings.dayClosesAt, prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  const prefs = parseJsonObject(row?.prefsJson);
  return {
    dayClosesAt: row?.dayClosesAt || "04:00",
    paidBreaks: prefs.paidBreaks === true,
  };
}

function parseDateUtcMs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatUtcDate(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function addBusinessDays(dateStr: string, delta: number): string {
  return formatUtcDate(parseDateUtcMs(dateStr) + delta * DAY_MS);
}

function enumerateDates(fromDate: string, toDate: string, maxDays: number): string[] {
  const out: string[] = [];
  let cursor = parseDateUtcMs(fromDate);
  const end = parseDateUtcMs(toDate);
  while (cursor <= end) {
    out.push(formatUtcDate(cursor));
    if (out.length > maxDays) {
      throw new ApiError(400, "DATE_RANGE_TOO_LARGE", `Date range cannot exceed ${maxDays} days`);
    }
    cursor += DAY_MS;
  }
  return out;
}

function karachiHHMM(epochMs: number | null): string | null {
  if (epochMs === null) return null;
  const shifted = new Date(epochMs + KARACHI_OFFSET_MS);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

function karachiDateTimeToMs(businessDate: string, hhmm: string): number {
  const [y, m, d] = businessDate.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - KARACHI_OFFSET_MS;
}

function buildShiftWindowMs(
  businessDate: string,
  startTime: string,
  endTime: string,
): { start: number; end: number } {
  const start = karachiDateTimeToMs(businessDate, startTime);
  let end = karachiDateTimeToMs(businessDate, endTime);
  if (end <= start) end += DAY_MS;
  return { start, end };
}

function toRosterCell(row: AttendancePunchRow): RosterCellDto {
  return {
    punchId: row.id,
    businessDate: row.businessDate,
    scheduledStart: row.scheduledStart,
    scheduledEnd: row.scheduledEnd,
    startTime: karachiHHMM(row.scheduledStart),
    endTime: karachiHHMM(row.scheduledEnd),
    clockIn: row.clockIn,
    clockOut: row.clockOut,
    status: row.status,
    note: row.note,
  };
}

function loadActiveMember(tx: PosDbOrTx, auth: AuthContext, memberId: string) {
  const row = tx
    .select()
    .from(staffMembers)
    .where(and(eq(staffMembers.id, memberId), isNull(staffMembers.deletedAt)))
    .get();
  if (!row) {
    throw new ApiError(404, "STAFF_NOT_FOUND", "Staff member not found");
  }
  assertBranchScope(auth, row.branchId);
  return row;
}

function loadStaffNameMap(tx: PosDbOrTx, ids: Array<string | null | undefined>): Map<string, string> {
  const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (unique.length === 0) return new Map();
  const rows = tx
    .select({ id: staffMembers.id, name: staffMembers.name })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}

function loadStaffMetaMap(tx: PosDbOrTx, ids: Array<string>) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, { name: string; empId: string; role: RoleId }>();
  const rows = tx
    .select({
      id: staffMembers.id,
      name: staffMembers.name,
      empId: staffMembers.empId,
      role: staffMembers.role,
    })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique))
    .all();
  return new Map(rows.map((r) => [r.id, { name: r.name, empId: r.empId, role: r.role }]));
}

function isClockedPunch(row: AttendancePunchRow): boolean {
  return (
    row.clockIn !== null ||
    row.status === "clocked_in" ||
    row.status === "on_break" ||
    row.status === "clocked_out"
  );
}

function toLeaveDto(
  row: StaffLeaveRow,
  metaMap: Map<string, { name: string; empId: string; role: RoleId }>,
  creatorNames: Map<string, string>,
): StaffLeaveDto {
  const member = metaMap.get(row.memberId);
  return {
    id: row.id,
    branchId: row.branchId,
    memberId: row.memberId,
    memberName: member?.name ?? "Unknown",
    empId: member?.empId ?? "",
    role: member?.role ?? "waiter",
    kind: row.kind,
    isPaid: row.isPaid === 1,
    fromDate: row.fromDate,
    toDate: row.toDate,
    days: row.days,
    reason: row.reason,
    status: row.status,
    createdById: row.createdById,
    createdByName: creatorNames.get(row.createdById) ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toAdvanceDto(
  row: StaffAdvanceRow,
  metaMap: Map<string, { name: string; empId: string; role: RoleId }>,
  issuerNames: Map<string, string>,
): StaffAdvanceDto {
  const member = metaMap.get(row.memberId);
  return {
    id: row.id,
    branchId: row.branchId,
    memberId: row.memberId,
    memberName: member?.name ?? "Unknown",
    empId: member?.empId ?? "",
    role: member?.role ?? "waiter",
    amount: row.amount,
    repaidAmount: row.repaidAmount,
    remainingAmount: row.status === "open" ? Math.max(0, row.amount - row.repaidAmount) : 0,
    payMethod: row.payMethod,
    cashDrawerMoveId: row.cashDrawerMoveId,
    reason: row.reason,
    status: row.status,
    issuedById: row.issuedById,
    issuedByName: issuerNames.get(row.issuedById) ?? null,
    businessDate: row.businessDate,
    issuedAt: row.issuedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toPayRunItemDto(row: PayrollRunItemRow): PayRunItemDto {
  return {
    id: row.id,
    runId: row.runId,
    memberId: row.memberId,
    empId: row.empId,
    memberName: row.memberName,
    role: row.role,
    hourlyRate: row.hourlyRate,
    daysWorked: row.daysWorked,
    leaveDays: row.leaveDays,
    regularMins: row.regularMins,
    overtimeMins: row.overtimeMins,
    regularPay: row.regularPay,
    overtimePay: row.overtimePay,
    advanceDeduction: row.advanceDeduction,
    grossPay: row.grossPay,
    netPay: row.netPay,
  };
}

function toPayRunDto(
  row: PayrollRunRow,
  items: PayrollRunItemRow[],
  creatorNames: Map<string, string>,
): PayRunDto {
  return {
    id: row.id,
    branchId: row.branchId,
    runNo: row.runNo,
    fromDate: row.fromDate,
    toDate: row.toDate,
    paidBreaks: row.paidBreaks === 1,
    status: row.status,
    staffCount: row.staffCount,
    grossTotal: row.grossTotal,
    advancesTotal: row.advancesTotal,
    netTotal: row.netTotal,
    payMethod: row.payMethod,
    expenseId: row.expenseId,
    createdById: row.createdById,
    createdByName: creatorNames.get(row.createdById) ?? null,
    paidAt: row.paidAt,
    notes: row.notes,
    createdAt: row.createdAt,
    items: items.map(toPayRunItemDto),
  };
}

/* ------------------------------------------------------------ 1. Roster */

export function getWeekRoster(
  db: PosDb,
  auth: AuthContext,
  weekStartInput?: string,
): WeekRosterDto {
  const config = resolveBranchOpsConfig(db, auth.branchId);
  const businessDate = getBusinessDate(Date.now(), config.dayClosesAt, TIME_ZONE);
  const weekStart = mondayOfBusinessDate(weekStartInput ?? businessDate);
  const days = Array.from({ length: 7 }, (_, i) => addBusinessDays(weekStart, i));
  const weekEnd = days[6]!;

  const members = db
    .select({
      id: staffMembers.id,
      empId: staffMembers.empId,
      name: staffMembers.name,
      title: staffMembers.title,
      role: staffMembers.role,
      team: staffMembers.team,
      photoUrl: staffMembers.photoUrl,
      active: staffMembers.active,
    })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, auth.branchId),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
      ),
    )
    .orderBy(asc(staffMembers.name))
    .all();

  const punches = db
    .select()
    .from(attendancePunches)
    .where(
      and(
        eq(attendancePunches.branchId, auth.branchId),
        gte(attendancePunches.businessDate, weekStart),
        lte(attendancePunches.businessDate, weekEnd),
      ),
    )
    .all();

  const byMember = new Map<string, Map<string, RosterCellDto>>();
  for (const p of punches) {
    let bucket = byMember.get(p.memberId);
    if (!bucket) {
      bucket = new Map();
      byMember.set(p.memberId, bucket);
    }
    bucket.set(p.businessDate, toRosterCell(p));
  }

  return {
    branchId: auth.branchId,
    businessDate,
    weekStart,
    weekEnd,
    days,
    members: members.map((m) => {
      const mShifts = byMember.get(m.id);
      const shifts: Record<string, RosterCellDto | null> = {};
      for (const d of days) {
        shifts[d] = mShifts?.get(d) ?? null;
      }
      return {
        id: m.id,
        empId: m.empId,
        name: m.name,
        title: m.title,
        role: m.role,
        team: m.team,
        photoUrl: m.photoUrl,
        active: m.active === 1,
        shifts,
      };
    }),
  };
}

export function upsertRosterShift(
  db: PosDb,
  auth: AuthContext,
  input: UpsertRosterShiftInput,
): { memberId: string; businessDate: string; cell: RosterCellDto } {
  requirePerm(auth, "staff");

  return db.transaction((tx) => {
    const member = loadActiveMember(tx, auth, input.memberId);
    const nowMs = Date.now();

    const isOff =
      input.off ||
      (input.startTime === null && input.endTime === null) ||
      (input.scheduledStart === null && input.scheduledEnd === null);

    let scheduledStart: number | null = null;
    let scheduledEnd: number | null = null;
    if (!isOff) {
      if (input.startTime && input.endTime) {
        const win = buildShiftWindowMs(input.businessDate, input.startTime, input.endTime);
        scheduledStart = win.start;
        scheduledEnd = win.end;
      } else if (input.scheduledStart != null && input.scheduledEnd != null) {
        if (input.scheduledEnd <= input.scheduledStart) {
          throw new ApiError(400, "INVALID_SHIFT_WINDOW", "Shift end must be after start");
        }
        scheduledStart = input.scheduledStart;
        scheduledEnd = input.scheduledEnd;
      }
    }

    const existing = tx
      .select()
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          eq(attendancePunches.memberId, input.memberId),
          eq(attendancePunches.businessDate, input.businessDate),
        ),
      )
      .get();

    if (existing?.status === "leave") {
      throw new ApiError(
        409,
        "MEMBER_ON_LEAVE",
        `${member.name} is on approved leave on ${input.businessDate}. Cancel the leave first.`,
      );
    }

    let row: AttendancePunchRow;
    if (existing) {
      const nextStatus: AttendancePunchRow["status"] = isClockedPunch(existing)
        ? existing.status
        : isOff
          ? "off"
          : "scheduled";
      tx.update(attendancePunches)
        .set({
          scheduledStart,
          scheduledEnd,
          status: nextStatus,
          note: input.note ?? existing.note,
          updatedAt: nowMs,
        })
        .where(eq(attendancePunches.id, existing.id))
        .run();
      row = tx.select().from(attendancePunches).where(eq(attendancePunches.id, existing.id)).get()!;
    } else {
      const id = newId();
      tx.insert(attendancePunches)
        .values({
          id,
          branchId: auth.branchId,
          memberId: input.memberId,
          businessDate: input.businessDate,
          scheduledStart,
          scheduledEnd,
          clockIn: null,
          clockOut: null,
          breakStartedAt: null,
          breakMins: 0,
          status: isOff ? "off" : "scheduled",
          note: input.note ?? "",
          createdAt: nowMs,
          updatedAt: nowMs,
        })
        .run();
      row = tx.select().from(attendancePunches).where(eq(attendancePunches.id, id)).get()!;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "roster_updated",
      entityType: "attendance_punch",
      entityId: row.id,
      summary: isOff
        ? `Marked ${member.name} off on ${input.businessDate}`
        : `Scheduled ${member.name} on ${input.businessDate} (${karachiHHMM(scheduledStart)}–${karachiHHMM(scheduledEnd)})`,
      meta: { memberId: member.id, businessDate: input.businessDate, isOff, scheduledStart, scheduledEnd },
    });

    return { memberId: member.id, businessDate: input.businessDate, cell: toRosterCell(row) };
  });
}

export function copyPreviousWeekRoster(
  db: PosDb,
  auth: AuthContext,
  targetWeekStartInput: string,
): { targetWeekStart: string; sourceWeekStart: string; copied: number; skipped: number } {
  requirePerm(auth, "staff");

  return db.transaction((tx) => {
    const targetWeekStart = mondayOfBusinessDate(targetWeekStartInput);
    const targetWeekEnd = addBusinessDays(targetWeekStart, 6);
    const sourceWeekStart = addBusinessDays(targetWeekStart, -7);
    const sourceWeekEnd = addBusinessDays(targetWeekStart, -1);
    const nowMs = Date.now();

    const activeIds = new Set(
      tx
        .select({ id: staffMembers.id })
        .from(staffMembers)
        .where(
          and(
            eq(staffMembers.branchId, auth.branchId),
            eq(staffMembers.active, 1),
            isNull(staffMembers.deletedAt),
          ),
        )
        .all()
        .map((m) => m.id),
    );

    const prevPunches = tx
      .select()
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          gte(attendancePunches.businessDate, sourceWeekStart),
          lte(attendancePunches.businessDate, sourceWeekEnd),
        ),
      )
      .all();

    const targetPunches = tx
      .select()
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          gte(attendancePunches.businessDate, targetWeekStart),
          lte(attendancePunches.businessDate, targetWeekEnd),
        ),
      )
      .all();

    const targetMap = new Map(targetPunches.map((p) => [`${p.memberId}:${p.businessDate}`, p]));

    let copied = 0;
    let skipped = 0;
    for (const prev of prevPunches) {
      if (!activeIds.has(prev.memberId)) continue;
      const hasSchedule = prev.scheduledStart !== null && prev.scheduledEnd !== null;
      const isOff = prev.status === "off";
      if (!hasSchedule && !isOff) {
        // Leave or ad-hoc unscheduled row without schedule window: do not copy as leave
        continue;
      }

      const targetDate = addBusinessDays(prev.businessDate, 7);
      const existing = targetMap.get(`${prev.memberId}:${targetDate}`);
      if (existing && (isClockedPunch(existing) || existing.status === "leave")) {
        skipped += 1;
        continue;
      }

      const nextStart = hasSchedule ? prev.scheduledStart! + 7 * DAY_MS : null;
      const nextEnd = hasSchedule ? prev.scheduledEnd! + 7 * DAY_MS : null;
      const nextStatus: AttendancePunchRow["status"] = hasSchedule ? "scheduled" : "off";

      if (existing) {
        tx.update(attendancePunches)
          .set({
            scheduledStart: nextStart,
            scheduledEnd: nextEnd,
            status: nextStatus,
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, existing.id))
          .run();
      } else {
        tx.insert(attendancePunches)
          .values({
            id: newId(),
            branchId: auth.branchId,
            memberId: prev.memberId,
            businessDate: targetDate,
            scheduledStart: nextStart,
            scheduledEnd: nextEnd,
            clockIn: null,
            clockOut: null,
            breakStartedAt: null,
            breakMins: 0,
            status: nextStatus,
            note: "",
            createdAt: nowMs,
            updatedAt: nowMs,
          })
          .run();
      }
      copied += 1;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "roster_copied",
      entityType: "attendance_roster",
      entityId: targetWeekStart,
      summary: `Copied week roster ${sourceWeekStart} → ${targetWeekStart} (${copied} copied, ${skipped} kept)`,
      meta: { sourceWeekStart, targetWeekStart, copied, skipped },
    });

    return { targetWeekStart, sourceWeekStart, copied, skipped };
  });
}

/* ------------------------------------------------------------ 2. Leaves */

export function listLeaves(
  db: PosDb,
  auth: AuthContext,
  params: { memberId?: string; from?: string; to?: string; status?: StaffLeaveRow["status"] } = {},
): StaffLeaveDto[] {
  const canManage = auth.perms.has("staff");
  if (!canManage && params.memberId && params.memberId !== auth.member.id) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "staff" is required to view other members\' leaves');
  }

  const conditions = [eq(staffLeaves.branchId, auth.branchId)];
  const effectiveMemberId = canManage ? params.memberId : auth.member.id;
  if (effectiveMemberId) conditions.push(eq(staffLeaves.memberId, effectiveMemberId));
  if (params.status) conditions.push(eq(staffLeaves.status, params.status));
  if (params.from) conditions.push(gte(staffLeaves.toDate, params.from));
  if (params.to) conditions.push(lte(staffLeaves.fromDate, params.to));

  const rows = db
    .select()
    .from(staffLeaves)
    .where(and(...conditions))
    .orderBy(desc(staffLeaves.fromDate), desc(staffLeaves.createdAt))
    .all();

  const metaMap = loadStaffMetaMap(db, rows.map((r) => r.memberId));
  const creatorNames = loadStaffNameMap(db, rows.map((r) => r.createdById));
  return rows.map((r) => toLeaveDto(r, metaMap, creatorNames));
}

export function createLeave(
  db: PosDb,
  auth: AuthContext,
  input: CreateLeaveInput,
): { leave: StaffLeaveDto; daysMarked: number; clockedDatesSkipped: string[] } {
  requirePerm(auth, "staff");
  if (input.fromDate > input.toDate) {
    throw new ApiError(400, "INVALID_DATE_RANGE", "End date must not be before start date");
  }

  return db.transaction((tx) => {
    const member = loadActiveMember(tx, auth, input.memberId);
    const dates = enumerateDates(input.fromDate, input.toDate, 90);
    const nowMs = Date.now();

    const overlap = tx
      .select({ id: staffLeaves.id, fromDate: staffLeaves.fromDate, toDate: staffLeaves.toDate })
      .from(staffLeaves)
      .where(
        and(
          eq(staffLeaves.branchId, auth.branchId),
          eq(staffLeaves.memberId, input.memberId),
          eq(staffLeaves.status, "approved"),
          lte(staffLeaves.fromDate, input.toDate),
          gte(staffLeaves.toDate, input.fromDate),
        ),
      )
      .get();

    if (overlap) {
      throw new ApiError(
        409,
        "LEAVE_OVERLAP",
        `${member.name} already has approved leave from ${overlap.fromDate} to ${overlap.toDate}`,
      );
    }

    const leaveId = newId();
    const isPaid = input.isPaid ?? input.kind !== "unpaid";

    tx.insert(staffLeaves)
      .values({
        id: leaveId,
        branchId: auth.branchId,
        memberId: input.memberId,
        kind: input.kind,
        isPaid: isPaid ? 1 : 0,
        fromDate: input.fromDate,
        toDate: input.toDate,
        days: dates.length,
        reason: input.reason ?? "",
        status: "approved",
        createdById: auth.member.id,
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();

    const existingPunches = tx
      .select()
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          eq(attendancePunches.memberId, input.memberId),
          gte(attendancePunches.businessDate, input.fromDate),
          lte(attendancePunches.businessDate, input.toDate),
        ),
      )
      .all();

    const byDate = new Map(existingPunches.map((p) => [p.businessDate, p]));
    let daysMarked = 0;
    const clockedDatesSkipped: string[] = [];

    for (const d of dates) {
      const existing = byDate.get(d);
      if (existing) {
        if (isClockedPunch(existing)) {
          clockedDatesSkipped.push(d);
          continue;
        }
        tx.update(attendancePunches)
          .set({
            status: "leave",
            note: input.reason || `${input.kind} leave`,
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, existing.id))
          .run();
      } else {
        tx.insert(attendancePunches)
          .values({
            id: newId(),
            branchId: auth.branchId,
            memberId: input.memberId,
            businessDate: d,
            scheduledStart: null,
            scheduledEnd: null,
            clockIn: null,
            clockOut: null,
            breakStartedAt: null,
            breakMins: 0,
            status: "leave",
            note: input.reason || `${input.kind} leave`,
            createdAt: nowMs,
            updatedAt: nowMs,
          })
          .run();
      }
      daysMarked += 1;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "leave_created",
      entityType: "staff_leave",
      entityId: leaveId,
      reason: input.reason || null,
      summary: `Marked ${member.name} on ${input.kind} leave (${input.fromDate} to ${input.toDate}, ${dates.length}d)`,
      meta: {
        memberId: member.id,
        kind: input.kind,
        isPaid,
        fromDate: input.fromDate,
        toDate: input.toDate,
        daysMarked,
        clockedDatesSkipped,
      },
    });

    const created = tx.select().from(staffLeaves).where(eq(staffLeaves.id, leaveId)).get()!;
    const metaMap = loadStaffMetaMap(tx, [member.id]);
    const creatorNames = new Map([[auth.member.id, auth.member.name]]);
    return {
      leave: toLeaveDto(created, metaMap, creatorNames),
      daysMarked,
      clockedDatesSkipped,
    };
  });
}

export function cancelLeave(
  db: PosDb,
  auth: AuthContext,
  leaveId: string,
): { leave: StaffLeaveDto; restored: number; removed: number } {
  requirePerm(auth, "staff");

  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(staffLeaves)
      .where(eq(staffLeaves.id, leaveId))
      .get();
    if (!existing) {
      throw new ApiError(404, "LEAVE_NOT_FOUND", "Leave record not found");
    }
    assertBranchScope(auth, existing.branchId);
    if (existing.status === "cancelled") {
      throw new ApiError(409, "LEAVE_ALREADY_CANCELLED", "Leave is already cancelled");
    }

    const config = resolveBranchOpsConfig(tx, auth.branchId);
    const nowMs = Date.now();
    const todayDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);

    tx.update(staffLeaves)
      .set({ status: "cancelled", updatedAt: nowMs })
      .where(eq(staffLeaves.id, leaveId))
      .run();

    const punches = tx
      .select()
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          eq(attendancePunches.memberId, existing.memberId),
          gte(attendancePunches.businessDate, existing.fromDate),
          lte(attendancePunches.businessDate, existing.toDate),
        ),
      )
      .all();

    let restored = 0;
    let removed = 0;
    for (const p of punches) {
      if (p.status !== "leave" || isClockedPunch(p)) continue;
      if (p.businessDate > todayDate && p.scheduledStart === null && p.scheduledEnd === null) {
        tx.delete(attendancePunches).where(eq(attendancePunches.id, p.id)).run();
        removed += 1;
      } else {
        tx.update(attendancePunches)
          .set({
            status: p.scheduledStart !== null && p.scheduledEnd !== null ? "scheduled" : "off",
            note: "",
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, p.id))
          .run();
        restored += 1;
      }
    }

    const metaMap = loadStaffMetaMap(tx, [existing.memberId]);
    const memberName = metaMap.get(existing.memberId)?.name ?? "staff member";

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "leave_cancelled",
      entityType: "staff_leave",
      entityId: leaveId,
      summary: `Cancelled ${existing.kind} leave for ${memberName} (${existing.fromDate} to ${existing.toDate})`,
      meta: { memberId: existing.memberId, restored, removed },
    });

    const updated = tx.select().from(staffLeaves).where(eq(staffLeaves.id, leaveId)).get()!;
    const creatorNames = loadStaffNameMap(tx, [updated.createdById]);
    return {
      leave: toLeaveDto(updated, metaMap, creatorNames),
      restored,
      removed,
    };
  });
}

/* ------------------------------------------------------------ 3. Punches */

export function listMemberPunches(
  db: PosDb,
  auth: AuthContext,
  memberId: string,
  params: { from?: string; to?: string } = {},
): MemberPunchesResponse {
  if (!auth.perms.has("staff") && auth.member.id !== memberId) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "staff" is required to view another member\'s punches');
  }

  const member = db
    .select({ id: staffMembers.id, branchId: staffMembers.branchId })
    .from(staffMembers)
    .where(eq(staffMembers.id, memberId))
    .get();
  if (!member) {
    throw new ApiError(404, "STAFF_NOT_FOUND", "Staff member not found");
  }
  assertBranchScope(auth, member.branchId);

  const config = resolveBranchOpsConfig(db, auth.branchId);
  const nowMs = Date.now();
  const to = params.to ?? getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);
  const from = params.from ?? addBusinessDays(to, -29);
  if (from > to) {
    throw new ApiError(400, "INVALID_DATE_RANGE", "from date must not be after to date");
  }

  const punches = db
    .select()
    .from(attendancePunches)
    .where(
      and(
        eq(attendancePunches.branchId, auth.branchId),
        eq(attendancePunches.memberId, memberId),
        gte(attendancePunches.businessDate, from),
        lte(attendancePunches.businessDate, to),
      ),
    )
    .orderBy(desc(attendancePunches.businessDate))
    .all();

  const punchIds = punches.map((p) => p.id);
  const edits: AttendancePunchEditRow[] = punchIds.length
    ? db
        .select()
        .from(attendancePunchEdits)
        .where(
          and(
            eq(attendancePunchEdits.branchId, auth.branchId),
            inArray(attendancePunchEdits.punchId, punchIds),
          ),
        )
        .orderBy(desc(attendancePunchEdits.createdAt))
        .all()
    : [];

  const editorNames = loadStaffNameMap(db, edits.map((e) => e.editedById));
  const editsByPunch = new Map<string, PunchEditDto[]>();
  for (const e of edits) {
    const dto: PunchEditDto = {
      id: e.id,
      punchId: e.punchId,
      memberId: e.memberId,
      businessDate: e.businessDate,
      prevClockIn: e.prevClockIn,
      prevClockOut: e.prevClockOut,
      prevBreakMins: e.prevBreakMins,
      newClockIn: e.newClockIn,
      newClockOut: e.newClockOut,
      newBreakMins: e.newBreakMins,
      reason: e.reason,
      editedById: e.editedById,
      editedByName: editorNames.get(e.editedById) ?? null,
      createdAt: e.createdAt,
    };
    const bucket = editsByPunch.get(e.punchId);
    if (bucket) bucket.push(dto);
    else editsByPunch.set(e.punchId, [dto]);
  }

  return {
    branchId: auth.branchId,
    memberId,
    from,
    to,
    paidBreaks: config.paidBreaks,
    punches: punches.map((p) => ({
      id: p.id,
      businessDate: p.businessDate,
      scheduledStart: p.scheduledStart,
      scheduledEnd: p.scheduledEnd,
      clockIn: p.clockIn,
      clockOut: p.clockOut,
      breakStartedAt: p.breakStartedAt,
      breakMins: p.breakMins,
      workedMins: computePunchWorkedMins(p, { nowMs, paidBreaks: config.paidBreaks }),
      status: p.status,
      note: p.note,
      edits: editsByPunch.get(p.id) ?? [],
    })),
  };
}

export function correctPunch(
  db: PosDb,
  auth: AuthContext,
  input: CorrectPunchInput,
): { punch: AttendancePunchDto; edit: PunchEditDto } {
  requireManager(auth, "correct attendance punches");
  const trimmedReason = input.reason.trim();
  if (trimmedReason.length < 3) {
    throw new ApiError(400, "REASON_REQUIRED", "A reason is required for punch corrections");
  }
  if (input.clockOut !== null && (input.clockIn === null || input.clockOut < input.clockIn)) {
    throw new ApiError(400, "INVALID_PUNCH_TIMES", "Clock-out must be at or after clock-in");
  }

  return db.transaction((tx) => {
    const member = loadActiveMember(tx, auth, input.memberId);
    const config = resolveBranchOpsConfig(tx, auth.branchId);
    const nowMs = Date.now();

    const existing = tx
      .select()
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          eq(attendancePunches.memberId, input.memberId),
          eq(attendancePunches.businessDate, input.businessDate),
        ),
      )
      .get();

    const prevClockIn = existing?.clockIn ?? null;
    const prevClockOut = existing?.clockOut ?? null;
    const prevBreakMins = existing?.breakMins ?? 0;

    const nextStatus: AttendancePunchRow["status"] =
      input.clockIn !== null && input.clockOut !== null
        ? "clocked_out"
        : input.clockIn !== null
          ? "clocked_in"
          : existing?.status === "leave"
            ? "leave"
            : existing?.scheduledStart !== null && existing?.scheduledEnd !== null
              ? "scheduled"
              : "off";

    let punchId: string;
    if (existing) {
      punchId = existing.id;
      tx.update(attendancePunches)
        .set({
          clockIn: input.clockIn,
          clockOut: input.clockOut,
          breakStartedAt: null,
          breakMins: input.breakMins,
          status: nextStatus,
          updatedAt: nowMs,
        })
        .where(eq(attendancePunches.id, existing.id))
        .run();
    } else {
      punchId = newId();
      tx.insert(attendancePunches)
        .values({
          id: punchId,
          branchId: auth.branchId,
          memberId: input.memberId,
          businessDate: input.businessDate,
          scheduledStart: null,
          scheduledEnd: null,
          clockIn: input.clockIn,
          clockOut: input.clockOut,
          breakStartedAt: null,
          breakMins: input.breakMins,
          status: nextStatus,
          note: "",
          createdAt: nowMs,
          updatedAt: nowMs,
        })
        .run();
    }

    const editId = newId();
    tx.insert(attendancePunchEdits)
      .values({
        id: editId,
        branchId: auth.branchId,
        punchId,
        memberId: input.memberId,
        businessDate: input.businessDate,
        prevClockIn,
        prevClockOut,
        prevBreakMins,
        newClockIn: input.clockIn,
        newClockOut: input.clockOut,
        newBreakMins: input.breakMins,
        reason: trimmedReason,
        editedById: auth.member.id,
        createdAt: nowMs,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "attendance_punch_corrected",
      entityType: "attendance_punch",
      entityId: punchId,
      reason: trimmedReason,
      summary: `Corrected punch for ${member.name} (${input.businessDate})`,
      meta: {
        editId,
        memberId: input.memberId,
        businessDate: input.businessDate,
        prevClockIn,
        prevClockOut,
        prevBreakMins,
        newClockIn: input.clockIn,
        newClockOut: input.clockOut,
        newBreakMins: input.breakMins,
      },
    });

    const updated = tx.select().from(attendancePunches).where(eq(attendancePunches.id, punchId)).get()!;
    return {
      punch: {
        id: updated.id,
        businessDate: updated.businessDate,
        scheduledStart: updated.scheduledStart,
        scheduledEnd: updated.scheduledEnd,
        clockIn: updated.clockIn,
        clockOut: updated.clockOut,
        breakStartedAt: updated.breakStartedAt,
        breakMins: updated.breakMins,
        workedMins: computePunchWorkedMins(updated, { nowMs, paidBreaks: config.paidBreaks }),
        status: updated.status,
      },
      edit: {
        id: editId,
        punchId,
        memberId: input.memberId,
        businessDate: input.businessDate,
        prevClockIn,
        prevClockOut,
        prevBreakMins,
        newClockIn: input.clockIn,
        newClockOut: input.clockOut,
        newBreakMins: input.breakMins,
        reason: trimmedReason,
        editedById: auth.member.id,
        editedByName: auth.member.name,
        createdAt: nowMs,
      },
    };
  });
}

/* ------------------------------------------------------------ 4. Advances */

export function listAdvances(
  db: PosDb,
  auth: AuthContext,
  params: { memberId?: string; status?: StaffAdvanceRow["status"] } = {},
): { advances: StaffAdvanceDto[]; openBalanceTotal: number } {
  const canManage = auth.perms.has("staff");
  if (!canManage && params.memberId && params.memberId !== auth.member.id) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "staff" is required to view other members\' advances');
  }

  const conditions = [eq(staffAdvances.branchId, auth.branchId)];
  const effectiveMemberId = canManage ? params.memberId : auth.member.id;
  if (effectiveMemberId) conditions.push(eq(staffAdvances.memberId, effectiveMemberId));
  if (params.status) conditions.push(eq(staffAdvances.status, params.status));

  const rows = db
    .select()
    .from(staffAdvances)
    .where(and(...conditions))
    .orderBy(desc(staffAdvances.issuedAt))
    .all();

  const metaMap = loadStaffMetaMap(db, rows.map((r) => r.memberId));
  const issuerNames = loadStaffNameMap(db, rows.map((r) => r.issuedById));
  const advances = rows.map((r) => toAdvanceDto(r, metaMap, issuerNames));
  const openBalanceTotal = advances.reduce((sum, a) => sum + a.remainingAmount, 0);

  return { advances, openBalanceTotal };
}

export function issueAdvance(
  db: PosDb,
  auth: AuthContext,
  input: IssueAdvanceInput,
): { advance: StaffAdvanceDto; cashDrawerMoveId: string | null } {
  requireManager(auth, "issue salary advances");

  return db.transaction((tx) => {
    const member = loadActiveMember(tx, auth, input.memberId);
    const config = resolveBranchOpsConfig(tx, auth.branchId);
    const nowMs = Date.now();
    const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);

    let cashDrawerMoveId: string | null = null;
    if (input.payMethod === "drawer") {
      const shift = requireOpenShift(tx, auth.branchId);
      cashDrawerMoveId = newId();
      tx.insert(cashDrawerMoves)
        .values({
          id: cashDrawerMoveId,
          branchId: auth.branchId,
          shiftId: shift.id,
          kind: "cash_out",
          amount: input.amount,
          reason: `Staff advance · ${member.name}`,
          actorId: auth.member.id,
          approvedById: auth.member.id,
          createdAt: nowMs,
        })
        .run();
    }

    const advanceId = newId();
    tx.insert(staffAdvances)
      .values({
        id: advanceId,
        branchId: auth.branchId,
        memberId: input.memberId,
        amount: input.amount,
        repaidAmount: 0,
        payMethod: input.payMethod,
        cashDrawerMoveId,
        reason: input.reason ?? "",
        status: "open",
        issuedById: auth.member.id,
        businessDate,
        issuedAt: nowMs,
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "staff_advance_issued",
      entityType: "staff_advance",
      entityId: advanceId,
      amount: input.amount,
      reason: input.reason || null,
      summary: `Issued Rs ${input.amount} advance to ${member.name} (${input.payMethod})`,
      meta: {
        memberId: member.id,
        payMethod: input.payMethod,
        cashDrawerMoveId,
        businessDate,
      },
    });

    const created = tx.select().from(staffAdvances).where(eq(staffAdvances.id, advanceId)).get()!;
    const metaMap = loadStaffMetaMap(tx, [member.id]);
    const issuerNames = new Map([[auth.member.id, auth.member.name]]);
    return {
      advance: toAdvanceDto(created, metaMap, issuerNames),
      cashDrawerMoveId,
    };
  });
}

/* ------------------------------------------------------------ 5. Pay runs */

export function listPayRuns(db: PosDb, auth: AuthContext): { runs: PayRunDto[] } {
  requirePerm(auth, "staff");

  const runs = db
    .select()
    .from(payrollRuns)
    .where(eq(payrollRuns.branchId, auth.branchId))
    .orderBy(desc(payrollRuns.createdAt))
    .all();

  if (runs.length === 0) return { runs: [] };

  const runIds = runs.map((r) => r.id);
  const items = db
    .select()
    .from(payrollRunItems)
    .where(and(eq(payrollRunItems.branchId, auth.branchId), inArray(payrollRunItems.runId, runIds)))
    .orderBy(asc(payrollRunItems.memberName))
    .all();

  const itemsByRun = new Map<string, PayrollRunItemRow[]>();
  for (const item of items) {
    const bucket = itemsByRun.get(item.runId);
    if (bucket) bucket.push(item);
    else itemsByRun.set(item.runId, [item]);
  }

  const creatorNames = loadStaffNameMap(db, runs.map((r) => r.createdById));
  return {
    runs: runs.map((r) => toPayRunDto(r, itemsByRun.get(r.id) ?? [], creatorNames)),
  };
}

export function createPayRun(
  db: PosDb,
  auth: AuthContext,
  input: CreatePayRunInput,
): { run: PayRunDto } {
  requireManager(auth, "create pay runs");
  if (input.fromDate > input.toDate) {
    throw new ApiError(400, "INVALID_DATE_RANGE", "End date must not be before start date");
  }
  enumerateDates(input.fromDate, input.toDate, 366);

  return db.transaction((tx) => {
    const report = getPayrollReport(db, {
      auth,
      from: input.fromDate,
      to: input.toDate,
    });
    const nowMs = Date.now();

    const leaveRows = tx
      .select({
        memberId: attendancePunches.memberId,
        businessDate: attendancePunches.businessDate,
      })
      .from(attendancePunches)
      .where(
        and(
          eq(attendancePunches.branchId, auth.branchId),
          gte(attendancePunches.businessDate, input.fromDate),
          lte(attendancePunches.businessDate, input.toDate),
          eq(attendancePunches.status, "leave"),
        ),
      )
      .all();

    const leaveDaysByMember = new Map<string, Set<string>>();
    for (const lr of leaveRows) {
      let set = leaveDaysByMember.get(lr.memberId);
      if (!set) {
        set = new Set();
        leaveDaysByMember.set(lr.memberId, set);
      }
      set.add(lr.businessDate);
    }

    const openAdvances = tx
      .select()
      .from(staffAdvances)
      .where(and(eq(staffAdvances.branchId, auth.branchId), eq(staffAdvances.status, "open")))
      .all();

    const openBalByMember = new Map<string, number>();
    for (const adv of openAdvances) {
      const owed = Math.max(0, adv.amount - adv.repaidAmount);
      if (owed <= 0) continue;
      openBalByMember.set(adv.memberId, (openBalByMember.get(adv.memberId) ?? 0) + owed);
    }

    const runId = newId();
    const seqNo = nextSequence(tx, `payrun:${auth.branchId}`, 1);
    const runNo = `PAY-${String(seqNo).padStart(4, "0")}`;

    let grossTotal = 0;
    let advancesTotal = 0;
    let netTotal = 0;

    const itemInserts: Array<typeof payrollRunItems.$inferInsert> = report.rows.map((r) => {
      const openBal = openBalByMember.get(r.memberId) ?? 0;
      const advanceDeduction = Math.min(r.grossPay, openBal);
      const netPay = Math.max(0, r.grossPay - advanceDeduction);
      grossTotal += r.grossPay;
      advancesTotal += advanceDeduction;
      netTotal += netPay;

      return {
        id: newId(),
        runId,
        branchId: auth.branchId,
        memberId: r.memberId,
        empId: r.empId,
        memberName: r.name,
        role: r.role,
        hourlyRate: r.hourlyRate,
        daysWorked: r.daysWorked,
        leaveDays: leaveDaysByMember.get(r.memberId)?.size ?? 0,
        regularMins: r.regularMins,
        overtimeMins: r.overtimeMins,
        regularPay: r.regularPay,
        overtimePay: r.overtimePay,
        advanceDeduction,
        grossPay: r.grossPay,
        netPay,
        createdAt: nowMs,
      };
    });

    tx.insert(payrollRuns)
      .values({
        id: runId,
        branchId: auth.branchId,
        runNo,
        fromDate: input.fromDate,
        toDate: input.toDate,
        paidBreaks: report.paidBreaks ? 1 : 0,
        status: "draft",
        staffCount: itemInserts.length,
        grossTotal,
        advancesTotal,
        netTotal,
        payMethod: "bank",
        expenseId: null,
        createdById: auth.member.id,
        paidAt: null,
        notes: input.notes ?? "",
        createdAt: nowMs,
      })
      .run();

    for (const item of itemInserts) {
      tx.insert(payrollRunItems).values(item).run();
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "pay_run_created",
      entityType: "payroll_run",
      entityId: runId,
      amount: netTotal,
      summary: `Created pay run ${runNo} (${input.fromDate} to ${input.toDate}) · Net Rs ${netTotal}`,
      meta: { runNo, fromDate: input.fromDate, toDate: input.toDate, staffCount: itemInserts.length, grossTotal, advancesTotal, netTotal },
    });

    const createdRun = tx.select().from(payrollRuns).where(eq(payrollRuns.id, runId)).get()!;
    const createdItems = tx
      .select()
      .from(payrollRunItems)
      .where(eq(payrollRunItems.runId, runId))
      .orderBy(asc(payrollRunItems.memberName))
      .all();

    return {
      run: toPayRunDto(createdRun, createdItems, new Map([[auth.member.id, auth.member.name]])),
    };
  });
}

export function markPayRunPaid(
  db: PosDb,
  auth: AuthContext,
  input: MarkPayRunPaidInput,
): { run: PayRunDto; expenseId: string; cashDrawerMoveId: string | null } {
  requireManager(auth, "mark pay runs paid");

  return db.transaction((tx) => {
    const run = tx.select().from(payrollRuns).where(eq(payrollRuns.id, input.runId)).get();
    if (!run) {
      throw new ApiError(404, "PAY_RUN_NOT_FOUND", "Pay run not found");
    }
    assertBranchScope(auth, run.branchId);
    if (run.status === "paid") {
      throw new ApiError(409, "PAY_RUN_ALREADY_PAID", `Pay run ${run.runNo} is already paid`);
    }

    const config = resolveBranchOpsConfig(tx, auth.branchId);
    const nowMs = Date.now();
    const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);

    let shiftId: string | null = null;
    if (input.payMethod === "drawer") {
      shiftId = requireOpenShift(tx, auth.branchId).id;
    }

    const items = tx
      .select()
      .from(payrollRunItems)
      .where(eq(payrollRunItems.runId, run.id))
      .orderBy(asc(payrollRunItems.memberName))
      .all();

    // Repay deducted advances FIFO per member
    for (const item of items) {
      if (item.advanceDeduction <= 0) continue;
      const openAdvs = tx
        .select()
        .from(staffAdvances)
        .where(
          and(
            eq(staffAdvances.branchId, auth.branchId),
            eq(staffAdvances.memberId, item.memberId),
            eq(staffAdvances.status, "open"),
          ),
        )
        .orderBy(asc(staffAdvances.issuedAt))
        .all();

      const totalOwed = openAdvs.reduce((s, a) => s + Math.max(0, a.amount - a.repaidAmount), 0);
      if (totalOwed < item.advanceDeduction) {
        throw new ApiError(
          409,
          "ADVANCE_BALANCE_CHANGED",
          `Open advance balance for ${item.memberName} changed (owed Rs ${totalOwed}, run deducts Rs ${item.advanceDeduction}). Create a fresh pay run.`,
        );
      }

      let remaining = item.advanceDeduction;
      for (const adv of openAdvs) {
        if (remaining <= 0) break;
        const owed = Math.max(0, adv.amount - adv.repaidAmount);
        if (owed <= 0) continue;
        const take = Math.min(remaining, owed);
        const nextRepaid = adv.repaidAmount + take;
        const nextStatus: StaffAdvanceRow["status"] = nextRepaid >= adv.amount ? "repaid" : "open";
        tx.update(staffAdvances)
          .set({
            repaidAmount: nextRepaid,
            status: nextStatus,
            updatedAt: nowMs,
          })
          .where(eq(staffAdvances.id, adv.id))
          .run();
        remaining -= take;
      }
    }

    // Reconcile into expenses (category='sal') so P&L reflects actual payroll outflow
    const expenseId = newId();
    tx.insert(expenses)
      .values({
        id: expenseId,
        branchId: auth.branchId,
        title: `Payroll ${run.runNo} (${run.fromDate} to ${run.toDate})`,
        vendor: "Staff payroll",
        category: "sal",
        payMethod: input.payMethod,
        amount: run.netTotal,
        paidAmount: run.netTotal,
        dueBy: null,
        isRecurring: 0,
        recurringKey: null,
        hasReceipt: 0,
        receiptUrl: "",
        note: run.notes || `Paid ${run.staffCount} staff · Gross Rs ${run.grossTotal} − Advances Rs ${run.advancesTotal}`,
        status: "approved",
        submittedById: auth.member.id,
        submittedByName: auth.member.name,
        decidedById: auth.member.id,
        decidedAt: nowMs,
        businessDate,
        spentAt: nowMs,
        createdAt: nowMs,
        updatedAt: nowMs,
      })
      .run();

    let cashDrawerMoveId: string | null = null;
    if (input.payMethod === "drawer" && run.netTotal > 0 && shiftId) {
      cashDrawerMoveId = newId();
      tx.insert(cashDrawerMoves)
        .values({
          id: cashDrawerMoveId,
          branchId: auth.branchId,
          shiftId,
          kind: "cash_out",
          amount: run.netTotal,
          reason: `Payroll ${run.runNo}`,
          expenseId,
          actorId: auth.member.id,
          approvedById: auth.member.id,
          createdAt: nowMs,
        })
        .run();
    }

    if (run.netTotal > 0) {
      tx.insert(expensePayments)
        .values({
          id: newId(),
          branchId: auth.branchId,
          expenseId,
          amount: run.netTotal,
          payMethod: input.payMethod,
          cashDrawerMoveId,
          actorId: auth.member.id,
          note: `Payroll ${run.runNo}`,
          createdAt: nowMs,
        })
        .run();
    }

    tx.update(payrollRuns)
      .set({
        status: "paid",
        payMethod: input.payMethod,
        expenseId,
        paidAt: nowMs,
      })
      .where(eq(payrollRuns.id, run.id))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "pay_run_paid",
      entityType: "payroll_run",
      entityId: run.id,
      amount: run.netTotal,
      summary: `Marked pay run ${run.runNo} paid via ${input.payMethod} (Rs ${run.netTotal})`,
      meta: {
        runNo: run.runNo,
        payMethod: input.payMethod,
        expenseId,
        cashDrawerMoveId,
        advancesTotal: run.advancesTotal,
      },
    });

    const updated = tx.select().from(payrollRuns).where(eq(payrollRuns.id, run.id)).get()!;
    const creatorNames = loadStaffNameMap(tx, [updated.createdById]);
    return {
      run: toPayRunDto(updated, items, creatorNames),
      expenseId,
      cashDrawerMoveId,
    };
  });
}
