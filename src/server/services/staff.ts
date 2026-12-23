import { randomInt } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import {
  ALL_ROLES,
  KDS_STATIONS,
  parsePermList,
  parseRolePerms,
  type KdsStation,
  type Perm,
  type RoleId,
  type RolePermsMap,
} from "@/lib/permissions";
import { TEAM_OF_ROLE, type Role, type TeamId } from "@/lib/staff-data";
import type {
  CreateStaffInput,
  PunchStaffInput,
  ResetPinInput,
  UpdateStaffInput,
} from "@/lib/validators/staff";
import { xlsxBlob, type XCell } from "@/lib/xlsx";
import { assertBranchScope, requirePerm, type AuthContext } from "@/server/auth/guard";
import { hashPin, verifyPin } from "@/server/auth/password";
import {
  checkPinRateLimit,
  clearMemberPinFailures,
  recordPinFailure,
} from "@/server/auth/rate-limit";
import { revokeMemberSessions } from "@/server/auth/session";
import type { PosDb, PosDbOrTx, PosTx } from "@/server/db";
import {
  attendancePunches,
  sequences,
  sessions,
  settings,
  staffMembers,
  type AttendancePunchRow,
  type StaffMemberRow,
} from "@/server/db/schema";
import { nextSequence } from "@/server/db/sequences";
import { ApiError } from "@/server/http";
import { writeAuditLog } from "./audit";

export const ROLE_DISPLAY_NAMES: Record<RoleId, string> = {
  manager: "Manager",
  cashier: "Cashier",
  waiter: "Waiter",
  host: "Host",
  "kitchen-lead": "Kitchen lead",
  kitchen: "Kitchen",
  rider: "Rider",
};

export const WEEK_OVERTIME_THRESHOLD_MINS = 48 * 60;
export const OVERTIME_MULTIPLIER = 1.5;
const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
const TIME_ZONE = "Asia/Karachi";

export interface AttendancePunchDto {
  id: string;
  businessDate: string;
  scheduledStart: number | null;
  scheduledEnd: number | null;
  clockIn: number | null;
  clockOut: number | null;
  breakStartedAt: number | null;
  breakMins: number;
  workedMins: number;
  status: AttendancePunchRow["status"];
}

export interface StaffMemberPublicDto {
  id: string;
  branchId: string;
  empId: string;
  name: string;
  title: string;
  photoUrl: string;
  role: RoleId;
  workplaceStation: string;
  kdsStation: KdsStation | null;
  team: TeamId;
  hasPin: boolean;
  pinLength: number;
  active: boolean;
  joinedAt: number;
  todayPunch: AttendancePunchDto | null;
  pastPunches: AttendancePunchDto[];
}

export interface StaffMemberFullDto extends StaffMemberPublicDto {
  phone: string;
  hourlyRate: number;
  extraPerms: Perm[];
  revokedPerms: Perm[];
  createdAt: number;
  updatedAt: number;
}

export type StaffMemberDto = StaffMemberPublicDto | StaffMemberFullDto;

export interface StaffListResponse {
  branchId: string;
  businessDate: string;
  dayClosesAt: string;
  paidBreaks: boolean;
  canManageStaff: boolean;
  roles: Role[];
  staff: StaffMemberDto[];
  nextEmpId?: string;
}

export interface PayrollRowDto {
  memberId: string;
  empId: string;
  name: string;
  title: string;
  role: RoleId;
  team: TeamId;
  active: boolean;
  hourlyRate: number;
  daysWorked: number;
  breakMins: number;
  totalMins: number;
  regularMins: number;
  overtimeMins: number;
  regularPay: number;
  overtimePay: number;
  grossPay: number;
}

export interface PayrollReportDto {
  branchId: string;
  from: string;
  to: string;
  paidBreaks: boolean;
  generatedAt: number;
  rows: PayrollRowDto[];
  totals: {
    staffCount: number;
    daysWorked: number;
    breakMins: number;
    totalMins: number;
    regularMins: number;
    overtimeMins: number;
    regularPay: number;
    overtimePay: number;
    grossPay: number;
  };
}

interface BranchStaffConfig {
  dayClosesAt: string;
  paidBreaks: boolean;
  pinLength: 4 | 6;
  rolePerms: RolePermsMap;
}

/* ------------------------------------------------------------ Pure helpers */

function generateRandomPin(length: 4 | 6 = 4): string {
  if (length === 6) {
    return String(randomInt(100_000, 1_000_000));
  }
  return String(randomInt(1_000, 10_000));
}

declare global {
  var __posPinWriteLocks: Map<string, Promise<unknown>> | undefined;
}

function getPinWriteLocks(): Map<string, Promise<unknown>> {
  if (!globalThis.__posPinWriteLocks) {
    globalThis.__posPinWriteLocks = new Map();
  }
  return globalThis.__posPinWriteLocks;
}

async function withBranchPinLock<T>(branchId: string, fn: () => Promise<T>): Promise<T> {
  const locks = getPinWriteLocks();
  const prev = locks.get(branchId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate, () => gate);
  locks.set(branchId, chained);
  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (locks.get(branchId) === chained) {
      locks.delete(branchId);
    }
  }
}

async function isPinTaken(
  db: PosDb,
  branchId: string,
  rawPin: string,
  excludeMemberId?: string,
): Promise<boolean> {
  const conditions = [
    eq(staffMembers.branchId, branchId),
    isNull(staffMembers.deletedAt),
    isNotNull(staffMembers.pinHash),
  ];
  if (excludeMemberId) {
    conditions.push(ne(staffMembers.id, excludeMemberId));
  }
  const rows = db
    .select({ pinHash: staffMembers.pinHash })
    .from(staffMembers)
    .where(and(...conditions))
    .all();
  if (rows.length === 0) return false;
  const checks = await Promise.all(rows.map((r) => verifyPin(rawPin, r.pinHash)));
  return checks.some(Boolean);
}

/** Ensures no other active staff member in this branch shares the same PIN (outside any DB tx). */
async function assertPinUnique(
  db: PosDb,
  branchId: string,
  rawPin: string,
  excludeMemberId?: string,
): Promise<void> {
  if (await isPinTaken(db, branchId, rawPin, excludeMemberId)) {
    throw new ApiError(
      409,
      "PIN_IN_USE",
      "That PIN is already assigned to another team member. Choose a different PIN.",
    );
  }
}

async function generateUniquePin(
  db: PosDb,
  branchId: string,
  length: 4 | 6 = 4,
  excludeMemberId?: string,
): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const candidate = generateRandomPin(length);
    if (!(await isPinTaken(db, branchId, candidate, excludeMemberId))) {
      return candidate;
    }
  }
  throw new ApiError(500, "PIN_GENERATION_FAILED", "Could not generate a unique PIN. Please try again.");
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

function resolveBranchStaffConfig(tx: PosDbOrTx, branchId: string): BranchStaffConfig {
  const row = tx
    .select({
      dayClosesAt: settings.dayClosesAt,
      prefsJson: settings.prefsJson,
      securityConfigJson: settings.securityConfigJson,
    })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();

  const prefs = parseJsonObject(row?.prefsJson);
  const sec = parseJsonObject(row?.securityConfigJson);

  return {
    dayClosesAt: row?.dayClosesAt || "04:00",
    paidBreaks: prefs.paidBreaks === true,
    pinLength: sec.pinLength === 6 ? 6 : 4,
    rolePerms: parseRolePerms(row?.securityConfigJson),
  };
}

function parseBusinessDateUtcMs(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatUtcDate(epochMs: number): string {
  const d = new Date(epochMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function mondayOfBusinessDate(businessDate: string): string {
  const ms = parseBusinessDateUtcMs(businessDate);
  const dow = new Date(ms).getUTCDay(); // 0 = Sun
  const daysSinceMonday = (dow + 6) % 7;
  return formatUtcDate(ms - daysSinceMonday * DAY_MS);
}

export function diffBusinessDays(laterDate: string, earlierDate: string): number {
  return Math.round((parseBusinessDateUtcMs(laterDate) - parseBusinessDateUtcMs(earlierDate)) / DAY_MS);
}

export function computePunchWorkedMins(
  punch: Pick<AttendancePunchRow, "clockIn" | "clockOut" | "breakStartedAt" | "breakMins">,
  opts: { nowMs: number; paidBreaks: boolean },
): number {
  if (punch.clockIn === null) return 0;
  const end = punch.clockOut ?? Math.max(opts.nowMs, punch.clockIn);
  const grossMins = Math.max(0, (end - punch.clockIn) / MIN_MS);
  if (opts.paidBreaks) {
    return Math.round(grossMins);
  }
  const activeBreakMins =
    punch.clockOut === null && punch.breakStartedAt !== null
      ? Math.max(0, (end - punch.breakStartedAt) / MIN_MS)
      : 0;
  return Math.max(0, Math.round(grossMins - punch.breakMins - activeBreakMins));
}

function inferKdsStation(
  role: RoleId,
  workplaceStation: string,
  explicit: KdsStation | null | undefined,
): KdsStation | null {
  if (explicit !== undefined) return explicit;
  if (role !== "kitchen" && role !== "kitchen-lead") return null;
  const lowered = workplaceStation.trim().toLowerCase();
  return KDS_STATIONS.find((s) => s.toLowerCase() === lowered) ?? null;
}

function extractEmpNumericSuffix(empId: string): number {
  const digits = empId.replace(/\D/g, "");
  const n = Number(digits);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function maxEmpNumberTx(tx: PosDbOrTx): number {
  const seqRow = tx
    .select({ value: sequences.value })
    .from(sequences)
    .where(eq(sequences.key, "emp:global"))
    .get();
  const allEmpIds = tx.select({ empId: staffMembers.empId }).from(staffMembers).all();

  let maxNo = Math.max(1000, seqRow?.value ?? 1000);
  for (const row of allEmpIds) {
    const n = extractEmpNumericSuffix(row.empId);
    if (n > maxNo) maxNo = n;
  }
  return maxNo;
}

function rolesFromPerms(rolePerms: RolePermsMap): Role[] {
  return ALL_ROLES.map((id) => ({
    id,
    name: ROLE_DISPLAY_NAMES[id],
    perms: [...rolePerms[id]],
  }));
}

function toPunchDto(
  row: AttendancePunchRow,
  paidBreaks: boolean,
  nowMs: number,
): AttendancePunchDto {
  return {
    id: row.id,
    businessDate: row.businessDate,
    scheduledStart: row.scheduledStart,
    scheduledEnd: row.scheduledEnd,
    clockIn: row.clockIn,
    clockOut: row.clockOut,
    breakStartedAt: row.breakStartedAt,
    breakMins: row.breakMins,
    workedMins: computePunchWorkedMins(row, { nowMs, paidBreaks }),
    status: row.status,
  };
}

function toStaffDto(
  row: StaffMemberRow,
  opts: {
    includeSensitive: boolean;
    todayPunch: AttendancePunchDto | null;
    pastPunches: AttendancePunchDto[];
  },
): StaffMemberDto {
  const base: StaffMemberPublicDto = {
    id: row.id,
    branchId: row.branchId,
    empId: row.empId,
    name: row.name,
    title: row.title,
    photoUrl: row.photoUrl,
    role: row.role,
    workplaceStation: row.workplaceStation,
    kdsStation: row.kdsStation,
    team: row.team,
    hasPin: Boolean(row.pinHash),
    pinLength: row.pinLength,
    active: row.active === 1,
    joinedAt: row.joinedAt,
    todayPunch: opts.todayPunch,
    pastPunches: opts.pastPunches,
  };

  if (!opts.includeSensitive) {
    return base;
  }

  const full: StaffMemberFullDto = {
    ...base,
    phone: row.phone,
    hourlyRate: row.hourlyRate,
    extraPerms: parsePermList(row.extraPermsJson),
    revokedPerms: parsePermList(row.revokedPermsJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  return full;
}

function loadActiveMemberOrThrow(tx: PosDbOrTx, auth: AuthContext, memberId: string): StaffMemberRow {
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

function assertNotLastActiveManagerTx(
  tx: PosTx,
  branchId: string,
  excludeMemberId: string,
): void {
  const otherManagers = tx
    .select({ id: staffMembers.id })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.branchId, branchId),
        eq(staffMembers.role, "manager"),
        eq(staffMembers.active, 1),
        isNull(staffMembers.deletedAt),
        ne(staffMembers.id, excludeMemberId),
      ),
    )
    .all();

  if (otherManagers.length === 0) {
    throw new ApiError(
      409,
      "LAST_MANAGER_REQUIRED",
      "Branch must keep at least one active manager",
    );
  }
}

function closeOpenPunchesForMemberTx(
  tx: PosTx,
  branchId: string,
  memberId: string,
  nowMs: number,
): number {
  const openRows = tx
    .select()
    .from(attendancePunches)
    .where(
      and(
        eq(attendancePunches.branchId, branchId),
        eq(attendancePunches.memberId, memberId),
        isNotNull(attendancePunches.clockIn),
        isNull(attendancePunches.clockOut),
      ),
    )
    .all();

  for (const row of openRows) {
    const endMs = Math.max(nowMs, row.clockIn!);
    const addedBreakMins =
      row.breakStartedAt !== null
        ? Math.max(0, Math.round((endMs - row.breakStartedAt) / MIN_MS))
        : 0;
    tx.update(attendancePunches)
      .set({
        clockOut: endMs,
        breakStartedAt: null,
        breakMins: row.breakMins + addedBreakMins,
        status: "clocked_out",
        updatedAt: nowMs,
      })
      .where(eq(attendancePunches.id, row.id))
      .run();
  }

  return openRows.length;
}

function loadPunchesForMembers(
  tx: PosDbOrTx,
  opts: {
    branchId: string;
    memberIds: string[];
    weekStartDate: string;
    todayBusinessDate: string;
    paidBreaks: boolean;
    nowMs: number;
  },
): Map<string, { todayPunch: AttendancePunchDto | null; pastPunches: AttendancePunchDto[] }> {
  const map = new Map<
    string,
    { todayPunch: AttendancePunchDto | null; pastPunches: AttendancePunchDto[] }
  >();
  if (opts.memberIds.length === 0) return map;

  const rows = tx
    .select()
    .from(attendancePunches)
    .where(
      and(
        eq(attendancePunches.branchId, opts.branchId),
        inArray(attendancePunches.memberId, opts.memberIds),
        or(
          and(
            gte(attendancePunches.businessDate, opts.weekStartDate),
            lte(attendancePunches.businessDate, opts.todayBusinessDate),
          ),
          and(isNotNull(attendancePunches.clockIn), isNull(attendancePunches.clockOut)),
        ),
      ),
    )
    .orderBy(desc(attendancePunches.businessDate))
    .all();

  const byMember = new Map<string, AttendancePunchRow[]>();
  for (const r of rows) {
    const bucket = byMember.get(r.memberId);
    if (bucket) bucket.push(r);
    else byMember.set(r.memberId, [r]);
  }

  for (const memberId of opts.memberIds) {
    const memberRows = byMember.get(memberId) ?? [];
    const exactToday = memberRows.find((r) => r.businessDate === opts.todayBusinessDate) ?? null;
    const openSpillover =
      exactToday === null
        ? (memberRows.find((r) => r.clockIn !== null && r.clockOut === null) ?? null)
        : null;
    const activeToday = exactToday ?? openSpillover;

    const pastPunches = memberRows
      .filter(
        (r) =>
          r.id !== activeToday?.id &&
          r.businessDate >= opts.weekStartDate &&
          r.businessDate < opts.todayBusinessDate,
      )
      .map((r) => toPunchDto(r, opts.paidBreaks, opts.nowMs));

    map.set(memberId, {
      todayPunch: activeToday ? toPunchDto(activeToday, opts.paidBreaks, opts.nowMs) : null,
      pastPunches,
    });
  }

  return map;
}

/* ------------------------------------------------------------ Queries */

export function listBranchStaff(
  db: PosDb,
  opts: {
    auth: AuthContext;
    includeInactive?: boolean;
    role?: RoleId;
    team?: TeamId;
    q?: string;
  },
): StaffListResponse {
  const { auth } = opts;
  const canManageStaff = auth.perms.has("staff");
  const config = resolveBranchStaffConfig(db, auth.branchId);
  const nowMs = Date.now();
  const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);
  const weekStartDate = mondayOfBusinessDate(businessDate);
  const includeInactive = opts.includeInactive ?? canManageStaff;

  const conditions = [
    eq(staffMembers.branchId, auth.branchId),
    isNull(staffMembers.deletedAt),
  ];
  if (!includeInactive || !canManageStaff) {
    conditions.push(eq(staffMembers.active, 1));
  }
  if (opts.role) {
    conditions.push(eq(staffMembers.role, opts.role));
  }
  if (opts.team) {
    conditions.push(eq(staffMembers.team, opts.team));
  }

  let rows = db
    .select()
    .from(staffMembers)
    .where(and(...conditions))
    .orderBy(asc(staffMembers.name))
    .all();

  const needle = opts.q?.trim().toLowerCase();
  if (needle) {
    const digits = needle.replace(/\D/g, "");
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(needle) ||
        r.empId.toLowerCase().includes(needle) ||
        r.title.toLowerCase().includes(needle) ||
        r.workplaceStation.toLowerCase().includes(needle) ||
        (canManageStaff && digits.length >= 3 && r.phone.replace(/\D/g, "").includes(digits)),
    );
  }

  const punchMap = loadPunchesForMembers(db, {
    branchId: auth.branchId,
    memberIds: rows.map((r) => r.id),
    weekStartDate,
    todayBusinessDate: businessDate,
    paidBreaks: config.paidBreaks,
    nowMs,
  });

  const staff = rows.map((row) => {
    const punches = punchMap.get(row.id) ?? { todayPunch: null, pastPunches: [] };
    return toStaffDto(row, {
      includeSensitive: canManageStaff,
      todayPunch: punches.todayPunch,
      pastPunches: canManageStaff || row.id === auth.member.id ? punches.pastPunches : [],
    });
  });

  const base: StaffListResponse = {
    branchId: auth.branchId,
    businessDate,
    dayClosesAt: config.dayClosesAt,
    paidBreaks: config.paidBreaks,
    canManageStaff,
    roles: rolesFromPerms(config.rolePerms),
    staff,
  };

  if (canManageStaff) {
    base.nextEmpId = `SR-${maxEmpNumberTx(db) + 1}`;
  }
  return base;
}

export function getBranchStaffMember(
  db: PosDb,
  opts: { auth: AuthContext; memberId: string },
): {
  branchId: string;
  businessDate: string;
  paidBreaks: boolean;
  canManageStaff: boolean;
  member: StaffMemberDto;
} {
  const { auth, memberId } = opts;
  const canManageStaff = auth.perms.has("staff");
  const row = loadActiveMemberOrThrow(db, auth, memberId);
  const config = resolveBranchStaffConfig(db, auth.branchId);
  const nowMs = Date.now();
  const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);
  const weekStartDate = mondayOfBusinessDate(businessDate);

  const punchMap = loadPunchesForMembers(db, {
    branchId: auth.branchId,
    memberIds: [row.id],
    weekStartDate,
    todayBusinessDate: businessDate,
    paidBreaks: config.paidBreaks,
    nowMs,
  });
  const punches = punchMap.get(row.id) ?? { todayPunch: null, pastPunches: [] };

  return {
    branchId: auth.branchId,
    businessDate,
    paidBreaks: config.paidBreaks,
    canManageStaff,
    member: toStaffDto(row, {
      includeSensitive: canManageStaff,
      todayPunch: punches.todayPunch,
      pastPunches: canManageStaff || row.id === auth.member.id ? punches.pastPunches : [],
    }),
  };
}

/* ------------------------------------------------------------ Mutations */

export async function createStaffMember(
  db: PosDb,
  opts: { auth: AuthContext; input: CreateStaffInput },
): Promise<{ member: StaffMemberFullDto; generatedPin: string }> {
  const { auth, input } = opts;
  requirePerm(auth, "staff");

  return withBranchPinLock(auth.branchId, async () => {
    const config = resolveBranchStaffConfig(db, auth.branchId);
    const rawPin = input.pin
      ? (await assertPinUnique(db, auth.branchId, input.pin), input.pin)
      : await generateUniquePin(db, auth.branchId, config.pinLength);
    // Run async scrypt OUTSIDE the synchronous better-sqlite3 transaction
    const pinHash = await hashPin(rawPin);

    const member = db.transaction((tx) => {
      const nowMs = Date.now();
      const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);
      const maxNo = maxEmpNumberTx(tx);

      tx.insert(sequences)
        .values({ key: "emp:global", value: maxNo })
        .onConflictDoUpdate({
          target: sequences.key,
          set: { value: sql`MAX(${sequences.value}, ${maxNo})` },
        })
        .run();

      const seqNo = nextSequence(tx, "emp:global", 1001);
      const empId = `SR-${seqNo}`;
      const id = newId();
      const team = input.team ?? TEAM_OF_ROLE[input.role];
      const kdsStation = inferKdsStation(input.role, input.workplaceStation, input.kdsStation);
      const extraPerms = parsePermList(input.extraPerms);
      const revokedPerms = parsePermList(input.revokedPerms);

      tx.insert(staffMembers)
        .values({
          id,
          branchId: auth.branchId,
          empId,
          name: input.name,
          phone: input.phone,
          title: input.title,
          photoUrl: input.photoUrl,
          role: input.role,
          workplaceStation: input.workplaceStation,
          kdsStation,
          team,
          hourlyRate: input.hourlyRate,
          pinHash,
          pinLength: rawPin.length,
          extraPermsJson: JSON.stringify(extraPerms),
          revokedPermsJson: JSON.stringify(revokedPerms),
          active: 1,
          joinedAt: nowMs,
          createdAt: nowMs,
          updatedAt: nowMs,
        })
        .run();

      let todayPunch: AttendancePunchDto | null = null;
      if (input.shift) {
        const punchRow: typeof attendancePunches.$inferInsert = {
          id: newId(),
          branchId: auth.branchId,
          memberId: id,
          businessDate,
          scheduledStart: input.shift.start,
          scheduledEnd: input.shift.end,
          clockIn: null,
          clockOut: null,
          breakStartedAt: null,
          breakMins: 0,
          status: "scheduled",
          createdAt: nowMs,
          updatedAt: nowMs,
        };
        tx.insert(attendancePunches).values(punchRow).run();
        todayPunch = toPunchDto(punchRow as AttendancePunchRow, config.paidBreaks, nowMs);
      }

      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        kind: "staff_created",
        entityType: "staff_member",
        entityId: id,
        summary: `Added ${input.name} (${empId}) as ${ROLE_DISPLAY_NAMES[input.role]}`,
        meta: { empId, role: input.role, team },
      });

      const inserted = tx.select().from(staffMembers).where(eq(staffMembers.id, id)).get()!;
      return toStaffDto(inserted, {
        includeSensitive: true,
        todayPunch,
        pastPunches: [],
      }) as StaffMemberFullDto;
    });

    return { member, generatedPin: rawPin };
  });
}

export function updateStaffMember(
  db: PosDb,
  opts: { auth: AuthContext; memberId: string; input: UpdateStaffInput },
): { member: StaffMemberFullDto; sessionsRevoked: number } {
  const { auth, memberId, input } = opts;
  requirePerm(auth, "staff");

  return db.transaction((tx) => {
    const existing = loadActiveMemberOrThrow(tx, auth, memberId);
    const config = resolveBranchStaffConfig(tx, auth.branchId);
    const nowMs = Date.now();
    const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);
    const weekStartDate = mondayOfBusinessDate(businessDate);

    const isDeactivating = input.active === false && existing.active === 1;
    const isDemotingManager =
      existing.role === "manager" &&
      existing.active === 1 &&
      input.role !== undefined &&
      input.role !== "manager";

    if (isDeactivating || isDemotingManager) {
      assertNotLastActiveManagerTx(tx, auth.branchId, memberId);
    }

    const nextRole = input.role ?? existing.role;
    const roleChanged = input.role !== undefined && input.role !== existing.role;
    const updateValues: Partial<typeof staffMembers.$inferInsert> = { updatedAt: nowMs };

    if (input.name !== undefined) updateValues.name = input.name;
    if (input.phone !== undefined) updateValues.phone = input.phone;
    if (input.title !== undefined) updateValues.title = input.title;
    if (input.role !== undefined) {
      updateValues.role = input.role;
      if (roleChanged && input.team === undefined) {
        updateValues.team = TEAM_OF_ROLE[input.role];
      }
    }
    if (input.team !== undefined) updateValues.team = input.team;
    if (input.workplaceStation !== undefined) updateValues.workplaceStation = input.workplaceStation;
    if (input.kdsStation !== undefined) {
      updateValues.kdsStation = input.kdsStation;
    } else if (roleChanged && nextRole !== "kitchen" && nextRole !== "kitchen-lead") {
      updateValues.kdsStation = null;
    }
    if (input.hourlyRate !== undefined) updateValues.hourlyRate = input.hourlyRate;
    if (input.photoUrl !== undefined) updateValues.photoUrl = input.photoUrl;
    if (input.extraPerms !== undefined) {
      updateValues.extraPermsJson = JSON.stringify(parsePermList(input.extraPerms));
    }
    if (input.revokedPerms !== undefined) {
      updateValues.revokedPermsJson = JSON.stringify(parsePermList(input.revokedPerms));
    }
    if (input.active !== undefined) {
      updateValues.active = input.active ? 1 : 0;
    }

    tx.update(staffMembers).set(updateValues).where(eq(staffMembers.id, memberId)).run();

    let sessionsRevoked = 0;
    let closedOpenPunches = 0;
    if (input.active === false) {
      closedOpenPunches = closeOpenPunchesForMemberTx(tx, auth.branchId, memberId, nowMs);
      sessionsRevoked = revokeMemberSessions(tx, memberId);
    }

    if (input.shift !== undefined) {
      const existingPunch = tx
        .select()
        .from(attendancePunches)
        .where(
          and(
            eq(attendancePunches.branchId, auth.branchId),
            eq(attendancePunches.memberId, memberId),
            eq(attendancePunches.businessDate, businessDate),
          ),
        )
        .get();

      if (existingPunch) {
        const nextStatus: AttendancePunchRow["status"] =
          existingPunch.clockIn !== null
            ? existingPunch.status
            : input.shift
              ? "scheduled"
              : "off";
        tx.update(attendancePunches)
          .set({
            scheduledStart: input.shift?.start ?? null,
            scheduledEnd: input.shift?.end ?? null,
            status: nextStatus,
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, existingPunch.id))
          .run();
      } else {
        tx.insert(attendancePunches)
          .values({
            id: newId(),
            branchId: auth.branchId,
            memberId,
            businessDate,
            scheduledStart: input.shift?.start ?? null,
            scheduledEnd: input.shift?.end ?? null,
            clockIn: null,
            clockOut: null,
            breakStartedAt: null,
            breakMins: 0,
            status: input.shift ? "scheduled" : "off",
            createdAt: nowMs,
            updatedAt: nowMs,
          })
          .run();
      }
    }

    const auditKind =
      input.active === false
        ? "staff_deactivated"
        : input.active === true && existing.active === 0
          ? "staff_reactivated"
          : input.role !== undefined ||
              input.extraPerms !== undefined ||
              input.revokedPerms !== undefined
            ? "staff_access_updated"
            : "staff_updated";

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: auditKind,
      entityType: "staff_member",
      entityId: memberId,
      summary: `Updated ${input.name ?? existing.name} (${existing.empId})`,
      meta: {
        changedFields: Object.keys(input),
        sessionsRevoked,
        closedOpenPunches,
      },
    });

    const updated = tx.select().from(staffMembers).where(eq(staffMembers.id, memberId)).get()!;
    const punchMap = loadPunchesForMembers(tx, {
      branchId: auth.branchId,
      memberIds: [memberId],
      weekStartDate,
      todayBusinessDate: businessDate,
      paidBreaks: config.paidBreaks,
      nowMs,
    });
    const punches = punchMap.get(memberId) ?? { todayPunch: null, pastPunches: [] };

    return {
      member: toStaffDto(updated, {
        includeSensitive: true,
        todayPunch: punches.todayPunch,
        pastPunches: punches.pastPunches,
      }) as StaffMemberFullDto,
      sessionsRevoked,
    };
  });
}

export function deleteStaffMember(
  db: PosDb,
  opts: { auth: AuthContext; memberId: string },
): { deletedId: string; sessionsRevoked: number } {
  const { auth, memberId } = opts;
  requirePerm(auth, "staff");

  return db.transaction((tx) => {
    const existing = loadActiveMemberOrThrow(tx, auth, memberId);
    if (memberId === auth.member.id) {
      throw new ApiError(409, "CANNOT_DELETE_SELF", "You cannot delete your own active account");
    }
    if (existing.role === "manager" && existing.active === 1) {
      assertNotLastActiveManagerTx(tx, auth.branchId, memberId);
    }

    const nowMs = Date.now();
    const closedOpenPunches = closeOpenPunchesForMemberTx(tx, auth.branchId, memberId, nowMs);
    const sessionsRevoked = revokeMemberSessions(tx, memberId);

    tx.update(staffMembers)
      .set({
        active: 0,
        deletedAt: nowMs,
        updatedAt: nowMs,
      })
      .where(eq(staffMembers.id, memberId))
      .run();

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "staff_deleted",
      entityType: "staff_member",
      entityId: memberId,
      summary: `Removed ${existing.name} (${existing.empId}) from team`,
      meta: { empId: existing.empId, sessionsRevoked, closedOpenPunches },
    });

    return { deletedId: memberId, sessionsRevoked };
  });
}

export async function resetStaffPin(
  db: PosDb,
  opts: { auth: AuthContext; memberId: string; input: ResetPinInput; clientIp: string },
): Promise<
  | { memberId: string; pinLength: number; sessionsRevoked: number; selfChanged: true }
  | { memberId: string; pin: string; pinLength: number; sessionsRevoked: number; selfChanged: false }
> {
  const { auth, memberId, input, clientIp } = opts;
  const target = loadActiveMemberOrThrow(db, auth, memberId);
  if (target.active !== 1) {
    throw new ApiError(409, "MEMBER_INACTIVE", "Reactivate this team member before setting a PIN");
  }

  // Self-service PIN change: actor supplies currentPin and new pin
  if (input.currentPin !== undefined && memberId === auth.member.id) {
    if (!input.pin) {
      throw new ApiError(400, "PIN_REQUIRED", "New PIN is required");
    }

    checkPinRateLimit({ memberId, ip: clientIp });
    const valid = target.pinHash ? await verifyPin(input.currentPin, target.pinHash) : false;
    if (!valid) {
      recordPinFailure({ memberId, ip: clientIp });
      throw new ApiError(401, "INVALID_CURRENT_PIN", "That isn't your current PIN. Try again.");
    }
    clearMemberPinFailures(memberId);

    if (input.currentPin === input.pin) {
      throw new ApiError(400, "PIN_UNCHANGED", "That's your PIN now. Choose a different one.");
    }

    return withBranchPinLock(auth.branchId, async () => {
      await assertPinUnique(db, auth.branchId, input.pin!, memberId);
      const pinHash = await hashPin(input.pin!);
      const sessionsRevoked = db.transaction((tx) => {
        tx.update(staffMembers)
          .set({
            pinHash,
            pinLength: input.pin!.length,
            updatedAt: Date.now(),
          })
          .where(eq(staffMembers.id, memberId))
          .run();

        // Revoke all other device sessions while keeping the current session signed in
        const revoked = tx
          .delete(sessions)
          .where(and(eq(sessions.memberId, memberId), ne(sessions.tokenHash, auth.tokenHash)))
          .run().changes;

        writeAuditLog(tx, {
          branchId: auth.branchId,
          actorId: auth.member.id,
          kind: "staff_pin_changed",
          entityType: "staff_member",
          entityId: memberId,
          summary: `${target.name} changed their POS PIN`,
          meta: { otherSessionsRevoked: revoked },
        });

        return revoked;
      });

      return {
        memberId,
        pinLength: input.pin!.length,
        sessionsRevoked,
        selfChanged: true,
      };
    });
  }

  // Manager-triggered PIN reset: requires `staff` perm and revokes ALL sessions immediately
  requirePerm(auth, "staff");
  return withBranchPinLock(auth.branchId, async () => {
    const config = resolveBranchStaffConfig(db, auth.branchId);
    const rawPin = input.pin
      ? (await assertPinUnique(db, auth.branchId, input.pin, memberId), input.pin)
      : await generateUniquePin(db, auth.branchId, config.pinLength, memberId);
    const pinHash = await hashPin(rawPin);

    const sessionsRevoked = db.transaction((tx) => {
      tx.update(staffMembers)
        .set({
          pinHash,
          pinLength: rawPin.length,
          updatedAt: Date.now(),
        })
        .where(eq(staffMembers.id, memberId))
        .run();

      const revoked = revokeMemberSessions(tx, memberId);

      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        kind: "staff_pin_reset",
        entityType: "staff_member",
        entityId: memberId,
        summary: `Reset POS PIN for ${target.name} (${target.empId})`,
        meta: { sessionsRevoked: revoked },
      });

      return revoked;
    });

    clearMemberPinFailures(memberId);

    return {
      memberId,
      pin: rawPin,
      pinLength: rawPin.length,
      sessionsRevoked,
      selfChanged: false,
    };
  });
}

export function punchStaff(
  db: PosDb,
  opts: { auth: AuthContext; memberId: string; action: PunchStaffInput["action"] },
): { memberId: string; businessDate: string; punch: AttendancePunchDto } {
  const { auth, memberId, action } = opts;
  if (!auth.perms.has("staff") && auth.member.id !== memberId) {
    throw new ApiError(403, "FORBIDDEN", "Permission \"staff\" is required to punch another member");
  }

  return db.transaction((tx) => {
    const target = loadActiveMemberOrThrow(tx, auth, memberId);
    if (target.active !== 1) {
      throw new ApiError(409, "MEMBER_INACTIVE", "Deactivated staff cannot clock in or out");
    }

    const config = resolveBranchStaffConfig(tx, auth.branchId);
    const nowMs = Date.now();
    const businessDate = getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);

    let row: AttendancePunchRow | undefined;

    if (action === "clock_in") {
      const existing = tx
        .select()
        .from(attendancePunches)
        .where(
          and(
            eq(attendancePunches.branchId, auth.branchId),
            eq(attendancePunches.memberId, memberId),
            eq(attendancePunches.businessDate, businessDate),
          ),
        )
        .get();

      if (existing?.clockIn !== null && existing?.clockIn !== undefined) {
        if (existing.clockOut === null) {
          throw new ApiError(409, "ALREADY_CLOCKED_IN", "Already clocked in for this business day");
        }
        throw new ApiError(409, "ALREADY_CLOCKED_OUT", "Already clocked out for this business day");
      }

      if (existing) {
        tx.update(attendancePunches)
          .set({
            clockIn: nowMs,
            clockOut: null,
            breakStartedAt: null,
            breakMins: 0,
            status: "clocked_in",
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
            memberId,
            businessDate,
            scheduledStart: null,
            scheduledEnd: null,
            clockIn: nowMs,
            clockOut: null,
            breakStartedAt: null,
            breakMins: 0,
            status: "clocked_in",
            createdAt: nowMs,
            updatedAt: nowMs,
          })
          .run();
        row = tx.select().from(attendancePunches).where(eq(attendancePunches.id, id)).get()!;
      }
    } else {
      // Find open punch on current business date first, else latest unclosed shift spillover
      const todayOpen = tx
        .select()
        .from(attendancePunches)
        .where(
          and(
            eq(attendancePunches.branchId, auth.branchId),
            eq(attendancePunches.memberId, memberId),
            eq(attendancePunches.businessDate, businessDate),
            isNotNull(attendancePunches.clockIn),
            isNull(attendancePunches.clockOut),
          ),
        )
        .get();

      const openRow =
        todayOpen ??
        tx
          .select()
          .from(attendancePunches)
          .where(
            and(
              eq(attendancePunches.branchId, auth.branchId),
              eq(attendancePunches.memberId, memberId),
              isNotNull(attendancePunches.clockIn),
              isNull(attendancePunches.clockOut),
            ),
          )
          .orderBy(desc(attendancePunches.businessDate))
          .get();

      if (!openRow) {
        throw new ApiError(409, "NOT_CLOCKED_IN", "No open shift punch found");
      }

      if (action === "break_start") {
        if (openRow.breakStartedAt !== null) {
          throw new ApiError(409, "ALREADY_ON_BREAK", "Already on a break");
        }
        tx.update(attendancePunches)
          .set({
            breakStartedAt: nowMs,
            status: "on_break",
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, openRow.id))
          .run();
      } else if (action === "break_end") {
        if (openRow.breakStartedAt === null) {
          throw new ApiError(409, "NOT_ON_BREAK", "Not currently on a break");
        }
        const added = Math.max(0, Math.round((nowMs - openRow.breakStartedAt) / MIN_MS));
        tx.update(attendancePunches)
          .set({
            breakStartedAt: null,
            breakMins: openRow.breakMins + added,
            status: "clocked_in",
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, openRow.id))
          .run();
      } else {
        // clock_out
        const endMs = Math.max(nowMs, openRow.clockIn!);
        const added =
          openRow.breakStartedAt !== null
            ? Math.max(0, Math.round((endMs - openRow.breakStartedAt) / MIN_MS))
            : 0;
        tx.update(attendancePunches)
          .set({
            clockOut: endMs,
            breakStartedAt: null,
            breakMins: openRow.breakMins + added,
            status: "clocked_out",
            updatedAt: nowMs,
          })
          .where(eq(attendancePunches.id, openRow.id))
          .run();
      }

      row = tx.select().from(attendancePunches).where(eq(attendancePunches.id, openRow.id)).get()!;
    }

    writeAuditLog(tx, {
      branchId: auth.branchId,
      actorId: auth.member.id,
      kind: "attendance_punch",
      entityType: "attendance_punch",
      entityId: row.id,
      summary: `${target.name} · ${action} (${row.businessDate})`,
      meta: {
        memberId,
        action,
        businessDate: row.businessDate,
        breakMins: row.breakMins,
      },
    });

    return {
      memberId,
      businessDate: row.businessDate,
      punch: toPunchDto(row, config.paidBreaks, nowMs),
    };
  });
}

/* ------------------------------------------------------------ Payroll */

export function getPayrollReport(
  db: PosDb,
  opts: { auth: AuthContext; from?: string; to?: string },
): PayrollReportDto {
  const { auth } = opts;
  requirePerm(auth, "staff");

  const config = resolveBranchStaffConfig(db, auth.branchId);
  const nowMs = Date.now();
  const to = opts.to ?? getBusinessDate(nowMs, config.dayClosesAt, TIME_ZONE);
  const from = opts.from ?? mondayOfBusinessDate(to);

  if (from > to) {
    throw new ApiError(400, "INVALID_DATE_RANGE", "from date must not be after to date");
  }

  const allMembers = db
    .select()
    .from(staffMembers)
    .where(eq(staffMembers.branchId, auth.branchId))
    .orderBy(asc(staffMembers.name))
    .all();

  const punches = db
    .select()
    .from(attendancePunches)
    .where(
      and(
        eq(attendancePunches.branchId, auth.branchId),
        gte(attendancePunches.businessDate, from),
        lte(attendancePunches.businessDate, to),
        isNotNull(attendancePunches.clockIn),
        isNotNull(attendancePunches.clockOut),
      ),
    )
    .all();

  const punchesByMember = new Map<string, AttendancePunchRow[]>();
  for (const p of punches) {
    const bucket = punchesByMember.get(p.memberId);
    if (bucket) bucket.push(p);
    else punchesByMember.set(p.memberId, [p]);
  }

  const rows: PayrollRowDto[] = [];
  for (const m of allMembers) {
    const memberPunches = punchesByMember.get(m.id) ?? [];
    if (m.deletedAt !== null && memberPunches.length === 0) continue;
    if (m.active !== 1 && memberPunches.length === 0) continue;

    const weekMinsMap = new Map<string, number>();
    let breakMins = 0;
    let totalMins = 0;
    for (const p of memberPunches) {
      const worked = computePunchWorkedMins(p, { nowMs, paidBreaks: config.paidBreaks });
      const activeBreak =
        p.clockOut === null && p.breakStartedAt !== null
          ? Math.max(0, Math.round((Math.max(nowMs, p.clockIn!) - p.breakStartedAt) / MIN_MS))
          : 0;
      breakMins += p.breakMins + activeBreak;
      totalMins += worked;
      const wk = mondayOfBusinessDate(p.businessDate);
      weekMinsMap.set(wk, (weekMinsMap.get(wk) ?? 0) + worked);
    }

    let regularMins = 0;
    let overtimeMins = 0;
    for (const wkMins of weekMinsMap.values()) {
      regularMins += Math.min(wkMins, WEEK_OVERTIME_THRESHOLD_MINS);
      overtimeMins += Math.max(0, wkMins - WEEK_OVERTIME_THRESHOLD_MINS);
    }

    const regularPay = Math.round((regularMins / 60) * m.hourlyRate);
    const overtimePay = Math.round((overtimeMins / 60) * m.hourlyRate * OVERTIME_MULTIPLIER);

    rows.push({
      memberId: m.id,
      empId: m.empId,
      name: m.name,
      title: m.title,
      role: m.role,
      team: m.team,
      active: m.active === 1 && m.deletedAt === null,
      hourlyRate: m.hourlyRate,
      daysWorked: new Set(memberPunches.map((p) => p.businessDate)).size,
      breakMins,
      totalMins,
      regularMins,
      overtimeMins,
      regularPay,
      overtimePay,
      grossPay: regularPay + overtimePay,
    });
  }

  const totals = rows.reduce(
    (acc, r) => ({
      staffCount: acc.staffCount + 1,
      daysWorked: acc.daysWorked + r.daysWorked,
      breakMins: acc.breakMins + r.breakMins,
      totalMins: acc.totalMins + r.totalMins,
      regularMins: acc.regularMins + r.regularMins,
      overtimeMins: acc.overtimeMins + r.overtimeMins,
      regularPay: acc.regularPay + r.regularPay,
      overtimePay: acc.overtimePay + r.overtimePay,
      grossPay: acc.grossPay + r.grossPay,
    }),
    {
      staffCount: 0,
      daysWorked: 0,
      breakMins: 0,
      totalMins: 0,
      regularMins: 0,
      overtimeMins: 0,
      regularPay: 0,
      overtimePay: 0,
      grossPay: 0,
    },
  );

  return {
    branchId: auth.branchId,
    from,
    to,
    paidBreaks: config.paidBreaks,
    generatedAt: nowMs,
    rows,
    totals,
  };
}

export async function buildPayrollXlsxBuffer(report: PayrollReportDto): Promise<ArrayBuffer> {
  const sheetRows: XCell[][] = [
    [{ v: `Payroll Report (${report.from} to ${report.to})`, s: "title" }],
    [
      {
        v: `Branch: ${report.branchId} · ${report.paidBreaks ? "Paid breaks included" : "Breaks deducted"} · Overtime > 48h/wk at 1.5x`,
        s: "muted",
      },
    ],
    [],
    [
      { v: "Emp ID", s: "bold" },
      { v: "Name", s: "bold" },
      { v: "Title", s: "bold" },
      { v: "Role", s: "bold" },
      { v: "Days", s: "bold" },
      { v: "Hourly Rate (Rs)", s: "bold" },
      { v: "Break (min)", s: "bold" },
      { v: "Regular (hrs)", s: "bold" },
      { v: "Overtime (hrs)", s: "bold" },
      { v: "Regular Pay (Rs)", s: "bold" },
      { v: "Overtime Pay (Rs)", s: "bold" },
      { v: "Gross Pay (Rs)", s: "bold" },
    ],
    ...report.rows.map<XCell[]>((r) => [
      { v: r.empId, s: "text" },
      { v: r.name, s: "text" },
      { v: r.title, s: "text" },
      { v: ROLE_DISPLAY_NAMES[r.role], s: "text" },
      { v: r.daysWorked, s: "num" },
      { v: r.hourlyRate, s: "num" },
      { v: r.breakMins, s: "num" },
      { v: Number((r.regularMins / 60).toFixed(2)), s: "dec" },
      { v: Number((r.overtimeMins / 60).toFixed(2)), s: "dec" },
      { v: r.regularPay, s: "num" },
      { v: r.overtimePay, s: "num" },
      { v: r.grossPay, s: "numBold" },
    ]),
    [],
    [
      { v: "", s: "text" },
      { v: `Total (${report.totals.staffCount} staff)`, s: "bold" },
      { v: "", s: "text" },
      { v: "", s: "text" },
      { v: report.totals.daysWorked, s: "numBold" },
      { v: "", s: "text" },
      { v: report.totals.breakMins, s: "numBold" },
      { v: Number((report.totals.regularMins / 60).toFixed(2)), s: "dec" },
      { v: Number((report.totals.overtimeMins / 60).toFixed(2)), s: "dec" },
      { v: report.totals.regularPay, s: "numBold" },
      { v: report.totals.overtimePay, s: "numBold" },
      { v: report.totals.grossPay, s: "numBold" },
    ],
  ];

  const widths = [12, 24, 18, 15, 8, 16, 12, 14, 14, 17, 17, 17];
  const blob = xlsxBlob(`Payroll ${report.from}`, sheetRows, widths);
  return await blob.arrayBuffer();
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export function buildPayrollCsv(report: PayrollReportDto): string {
  const header = [
    "Emp ID",
    "Name",
    "Title",
    "Role",
    "Days",
    "Hourly Rate (Rs)",
    "Break (min)",
    "Regular (hrs)",
    "Overtime (hrs)",
    "Regular Pay (Rs)",
    "Overtime Pay (Rs)",
    "Gross Pay (Rs)",
  ];
  const lines = [
    header.map(escapeCsvCell).join(","),
    ...report.rows.map((r) =>
      [
        r.empId,
        r.name,
        r.title,
        ROLE_DISPLAY_NAMES[r.role],
        r.daysWorked,
        r.hourlyRate,
        r.breakMins,
        (r.regularMins / 60).toFixed(2),
        (r.overtimeMins / 60).toFixed(2),
        r.regularPay,
        r.overtimePay,
        r.grossPay,
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ];
  return lines.join("\n");
}
