import { and, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getBusinessDate } from "@/lib/business-date";
import { newId } from "@/lib/id";
import type { RoleId } from "@/lib/permissions";
import type { AuthContext } from "@/server/auth/guard";
import type { PosDb, PosTx } from "@/server/db";
import {
  attendancePunches,
  expenses,
  kitchenTickets,
  notificationReads,
  notifications,
  qrOrders,
  settings,
  staffMembers,
  stockItems,
  type NotificationRow,
} from "@/server/db/schema";
import { getBackupHealth, type BackupHealth } from "@/server/db/backup";
import { ApiError } from "@/server/http";

const TIME_ZONE = "Asia/Karachi";
const LATE_STAFF_GRACE_MS = 15 * 60_000;
const ACCEPT_LATE_MS = 5 * 60_000;

export type NotificationSeverity = "info" | "warn" | "urgent";

export interface NotificationDto {
  id: string;
  branchId: string;
  kind: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  href: string;
  entityType: string;
  entityId: string;
  createdAt: number;
  resolvedAt: number | null;
  read: boolean;
  readAt: number | null;
}

export interface NotificationListResult {
  notifications: NotificationDto[];
  unreadCount: number;
}

interface SyncCandidate {
  dedupKey: string;
  kind: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  href: string;
  entityType: string;
  entityId: string;
  targetRoles: RoleId[];
  targetMemberId?: string | null;
}

function parseRolesJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function readBranchSettingsForNotif(tx: PosTx, branchId: string): {
  dayClosesAt: string;
  kdsTargetMin: number;
} {
  const row = tx
    .select({ dayClosesAt: settings.dayClosesAt, prefsJson: settings.prefsJson })
    .from(settings)
    .where(eq(settings.branchId, branchId))
    .get();
  let kdsTargetMin = 15;
  if (row?.prefsJson) {
    try {
      const parsed = JSON.parse(row.prefsJson) as Record<string, unknown>;
      if (typeof parsed.kdsTarget === "number" && Number.isFinite(parsed.kdsTarget) && parsed.kdsTarget > 0) {
        kdsTargetMin = parsed.kdsTarget;
      }
    } catch {
      // Keep default 15 min
    }
  }
  return {
    dayClosesAt: row?.dayClosesAt ?? "04:00",
    kdsTargetMin,
  };
}

function formatPktTime(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString("en-US", {
    timeZone: TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  });
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(e.code ?? e.cause?.code ?? "");
  const msg = String(e.message ?? e.cause?.message ?? "");
  return code === "SQLITE_CONSTRAINT_UNIQUE" || msg.includes("UNIQUE constraint failed");
}

function isVisibleToMember(row: NotificationRow, auth: AuthContext): boolean {
  if (row.targetMemberId && row.targetMemberId !== auth.member.id) {
    return false;
  }
  const roles = parseRolesJson(row.targetRolesJson);
  if (roles.length > 0 && !roles.includes(auth.member.role)) {
    return false;
  }
  return true;
}

const SYNC_PREFIXES = [
  "stock:",
  "expense:",
  "qr:",
  "staff-late:",
  "backup:",
  "kot-late:",
  "kot-ready:",
] as const;

function isManagedDedupKey(key: string | null): boolean {
  if (!key) return false;
  return SYNC_PREFIXES.some((p) => key.startsWith(p));
}

/**
 * Idempotently syncs live operational conditions (low/out-of-stock, pending expenses,
 * waiting QR orders, late staff >15m past scheduledStart with no clock-in, backup
 * stale/failed, and late/ready kitchen tickets) into `notifications`, resolving any
 * conditions that have cleared.
 */
export function syncLiveNotifications(
  db: PosDb,
  branchId: string,
  opts: { nowMs?: number; backupHealth?: BackupHealth } = {},
): { created: number; updated: number; resolved: number } {
  const nowMs = opts.nowMs ?? Date.now();
  // Read backup metadata outside SQLite transaction so filesystem I/O never holds a write lock
  const backup = opts.backupHealth ?? getBackupHealth();

  return db.transaction((tx) => {
    const { dayClosesAt, kdsTargetMin } = readBranchSettingsForNotif(tx, branchId);
    const businessDate = getBusinessDate(nowMs, dayClosesAt, TIME_ZONE);
    const candidates: SyncCandidate[] = [];

    // 1. Out-of-stock & low-stock items
    const trackedStock = tx
      .select({
        id: stockItems.id,
        name: stockItems.name,
        onHandBase: stockItems.onHandBase,
        minLevelBase: stockItems.minLevelBase,
      })
      .from(stockItems)
      .where(and(eq(stockItems.branchId, branchId), eq(stockItems.track, 1)))
      .all();

    const outOfStock = trackedStock.filter((s) => s.onHandBase <= 0);
    const lowStock = trackedStock.filter(
      (s) => s.onHandBase > 0 && s.minLevelBase > 0 && s.onHandBase <= s.minLevelBase,
    );

    if (outOfStock.length > 0) {
      const sample = outOfStock
        .slice(0, 3)
        .map((s) => s.name)
        .join(", ");
      const extra = outOfStock.length > 3 ? ` +${outOfStock.length - 3} more` : "";
      candidates.push({
        dedupKey: "stock:out-of-stock",
        kind: "stock",
        severity: "urgent",
        title: `${outOfStock.length} stock item${outOfStock.length === 1 ? "" : "s"} out of stock`,
        body: sample ? `${sample}${extra}. Restock or mark dishes sold out.` : "Restock or update availability.",
        href: "/stock",
        entityType: "stock",
        entityId: "out-of-stock",
        targetRoles: ["manager", "kitchen-lead", "kitchen", "cashier"],
      });
    }

    if (lowStock.length > 0) {
      const sample = lowStock
        .slice(0, 3)
        .map((s) => s.name)
        .join(", ");
      const extra = lowStock.length > 3 ? ` +${lowStock.length - 3} more` : "";
      candidates.push({
        dedupKey: "stock:low-stock",
        kind: "stock",
        severity: "warn",
        title: `${lowStock.length} stock item${lowStock.length === 1 ? "" : "s"} running low`,
        body: sample ? `${sample}${extra} below reorder level.` : "Below reorder level. Check Stock before rush.",
        href: "/stock",
        entityType: "stock",
        entityId: "low-stock",
        targetRoles: ["manager", "kitchen-lead", "cashier"],
      });
    }

    // 2. Pending expenses awaiting manager approval
    const pendingExpenseRows = tx
      .select({ id: expenses.id, amount: expenses.amount })
      .from(expenses)
      .where(
        and(
          eq(expenses.branchId, branchId),
          eq(expenses.status, "pending"),
          isNull(expenses.deletedAt),
        ),
      )
      .all();

    if (pendingExpenseRows.length > 0) {
      const total = pendingExpenseRows.reduce((acc, e) => acc + e.amount, 0);
      candidates.push({
        dedupKey: "expense:pending",
        kind: "expense",
        severity: "warn",
        title: `${pendingExpenseRows.length} expense request${pendingExpenseRows.length === 1 ? "" : "s"} awaiting approval`,
        body: `Rs ${Math.round(total).toLocaleString("en-PK")} pending review.`,
        href: "/expenses/approvals",
        entityType: "expense",
        entityId: "pending",
        targetRoles: ["manager"],
      });
    }

    // 3. Waiting QR table orders
    const waitingQrCount = tx
      .select({ id: qrOrders.id })
      .from(qrOrders)
      .where(and(eq(qrOrders.branchId, branchId), eq(qrOrders.status, "waiting")))
      .all().length;

    if (waitingQrCount > 0) {
      candidates.push({
        dedupKey: "qr:pending-orders",
        kind: "qr",
        severity: "warn",
        title: `${waitingQrCount} QR table order${waitingQrCount === 1 ? "" : "s"} waiting`,
        body: "Accept or decline guest phone orders on QR Menu.",
        href: "/qr-menu",
        entityType: "qr_order",
        entityId: "waiting",
        targetRoles: ["manager", "cashier", "waiter", "host"],
      });
    }

    // 4. Late staff (scheduledStart + 15m passed, no clock-in yet)
    const latePunches = tx
      .select({
        memberId: attendancePunches.memberId,
        memberName: staffMembers.name,
        scheduledStart: attendancePunches.scheduledStart,
      })
      .from(attendancePunches)
      .innerJoin(staffMembers, eq(attendancePunches.memberId, staffMembers.id))
      .where(
        and(
          eq(attendancePunches.branchId, branchId),
          eq(attendancePunches.businessDate, businessDate),
          eq(attendancePunches.status, "scheduled"),
          isNull(attendancePunches.clockIn),
          isNotNull(attendancePunches.scheduledStart),
          eq(staffMembers.active, 1),
          isNull(staffMembers.deletedAt),
        ),
      )
      .all();

    for (const p of latePunches) {
      if (p.scheduledStart === null) continue;
      if (nowMs >= p.scheduledStart + LATE_STAFF_GRACE_MS) {
        const minsLate = Math.max(15, Math.floor((nowMs - p.scheduledStart) / 60_000));
        candidates.push({
          dedupKey: `staff-late:${businessDate}:${p.memberId}`,
          kind: "staff-late",
          severity: "warn",
          title: `${p.memberName} hasn't clocked in`,
          body: `Scheduled at ${formatPktTime(p.scheduledStart)} (${minsLate} min late).`,
          href: "/staff",
          entityType: "staff",
          entityId: p.memberId,
          targetRoles: ["manager"],
        });
      }
    }

    // 5. Backup failed / stale alerts
    if (backup.lastRun && !backup.lastRun.ok) {
      candidates.push({
        dedupKey: "backup:failed",
        kind: "backup",
        severity: "urgent",
        title: "Last database backup failed",
        body: "Open Settings › Security & privacy to run a verified backup.",
        href: "/settings?s=security",
        entityType: "backup",
        entityId: "failed",
        targetRoles: ["manager"],
      });
    } else if (backup.lastRun?.offsite?.attempted && !backup.lastRun.offsite.ok) {
      candidates.push({
        dedupKey: "backup:offsite-failed",
        kind: "backup",
        severity: "warn",
        title: "Offsite backup sync failed",
        body: "Local backup is healthy, but offsite sync did not complete.",
        href: "/settings?s=security",
        entityType: "backup",
        entityId: "offsite-failed",
        targetRoles: ["manager"],
      });
    } else if (backup.stale) {
      candidates.push({
        dedupKey: "backup:stale",
        kind: "backup",
        severity: "warn",
        title: backup.snapshotCount === 0 ? "No database backup yet" : "Database backup is overdue",
        body:
          backup.snapshotCount === 0
            ? "Create a verified backup in Settings › Security & privacy."
            : "Latest verified snapshot is older than 24 hours.",
        href: "/settings?s=security",
        entityType: "backup",
        entityId: "stale",
        targetRoles: ["manager"],
      });
    }

    // 6. Live late & ready kitchen tickets
    const kdsLateMs = kdsTargetMin * 60_000;
    const openTickets = tx
      .select({
        id: kitchenTickets.id,
        ticketNo: kitchenTickets.ticketNo,
        kind: kitchenTickets.kind,
        station: kitchenTickets.station,
        sourceLabel: kitchenTickets.sourceLabel,
        status: kitchenTickets.status,
        startedAt: kitchenTickets.startedAt,
      })
      .from(kitchenTickets)
      .where(
        and(
          eq(kitchenTickets.branchId, branchId),
          inArray(kitchenTickets.status, ["new", "preparing", "ready"]),
        ),
      )
      .all();

    for (const t of openTickets) {
      if (t.kind === "void_kot") continue;
      if (t.status === "ready") {
        candidates.push({
          dedupKey: `kot-ready:${t.id}`,
          kind: "ready",
          severity: "info",
          title: `Order ${t.ticketNo} is ready at the pass`,
          body: `${t.sourceLabel} · ${t.station}. Serve or hand to rider.`,
          href: "/kitchen",
          entityType: "kitchen_ticket",
          entityId: t.id,
          targetRoles: ["manager", "cashier", "waiter", "host", "kitchen-lead"],
        });
      } else {
        const threshold = t.status === "new" ? Math.min(kdsLateMs, ACCEPT_LATE_MS) : kdsLateMs;
        const elapsedMs = Math.max(0, nowMs - t.startedAt);
        if (elapsedMs > threshold) {
          const minsOpen = Math.max(1, Math.floor(elapsedMs / 60_000));
          candidates.push({
            dedupKey: `kot-late:${t.id}`,
            kind: "late",
            severity: "urgent",
            title: `Order ${t.ticketNo} is running late`,
            body: `${t.sourceLabel} open for ${minsOpen} min at ${t.station}.`,
            href: "/kitchen",
            entityType: "kitchen_ticket",
            entityId: t.id,
            targetRoles: ["manager", "cashier", "waiter", "host", "kitchen-lead", "kitchen"],
          });
        }
      }
    }

    // Reconcile against active unresolved rows in `notifications`
    const existingActive = tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.branchId, branchId), isNull(notifications.resolvedAt)))
      .all();

    const existingByDedup = new Map<string, NotificationRow>();
    for (const row of existingActive) {
      if (row.dedupKey) {
        existingByDedup.set(row.dedupKey, row);
      }
    }

    const activeKeys = new Set<string>();
    let created = 0;
    let updated = 0;
    let resolved = 0;

    for (const c of candidates) {
      activeKeys.add(c.dedupKey);
      const rolesJson = JSON.stringify(c.targetRoles);
      const existing = existingByDedup.get(c.dedupKey);
      if (existing) {
        if (
          existing.title !== c.title ||
          existing.body !== c.body ||
          existing.severity !== c.severity ||
          existing.href !== c.href ||
          existing.targetRolesJson !== rolesJson
        ) {
          tx.update(notifications)
            .set({
              kind: c.kind,
              severity: c.severity,
              title: c.title,
              body: c.body,
              href: c.href,
              entityType: c.entityType,
              entityId: c.entityId,
              targetRolesJson: rolesJson,
            })
            .where(eq(notifications.id, existing.id))
            .run();
          updated += 1;
        }
        continue;
      }

      try {
        tx.insert(notifications)
          .values({
            id: newId(),
            branchId,
            kind: c.kind,
            severity: c.severity,
            title: c.title,
            body: c.body,
            href: c.href,
            entityType: c.entityType,
            entityId: c.entityId,
            dedupKey: c.dedupKey,
            targetRolesJson: rolesJson,
            targetMemberId: c.targetMemberId ?? null,
            createdAt: nowMs,
            resolvedAt: null,
          })
          .run();
        created += 1;
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
      }
    }

    for (const row of existingActive) {
      if (isManagedDedupKey(row.dedupKey) && row.dedupKey && !activeKeys.has(row.dedupKey)) {
        tx.update(notifications)
          .set({ resolvedAt: nowMs })
          .where(eq(notifications.id, row.id))
          .run();
        resolved += 1;
      }
    }

    return { created, updated, resolved };
  });
}

/**
 * Lists unresolved, non-dismissed notifications visible to the authenticated user (works for ALL roles).
 */
export function listUserNotifications(
  db: PosDb,
  auth: AuthContext,
  opts: { sync?: boolean } = {},
): NotificationListResult {
  if (opts.sync !== false) {
    syncLiveNotifications(db, auth.branchId);
  }

  const activeRows = db
    .select()
    .from(notifications)
    .where(and(eq(notifications.branchId, auth.branchId), isNull(notifications.resolvedAt)))
    .orderBy(desc(notifications.createdAt))
    .all();

  const readRows = db
    .select()
    .from(notificationReads)
    .where(eq(notificationReads.memberId, auth.member.id))
    .all();

  const readByNotifId = new Map(readRows.map((r) => [r.notificationId, r]));

  const severityRank: Record<NotificationSeverity, number> = {
    urgent: 0,
    warn: 1,
    info: 2,
  };

  const visible: NotificationDto[] = [];
  for (const row of activeRows) {
    if (!isVisibleToMember(row, auth)) continue;
    const readState = readByNotifId.get(row.id);
    if (readState?.dismissedAt != null) continue;
    visible.push({
      id: row.id,
      branchId: row.branchId,
      kind: row.kind,
      severity: row.severity,
      title: row.title,
      body: row.body,
      href: row.href,
      entityType: row.entityType,
      entityId: row.entityId,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt,
      read: readState?.readAt != null,
      readAt: readState?.readAt ?? null,
    });
  }

  visible.sort(
    (a, b) =>
      Number(a.read) - Number(b.read) ||
      severityRank[a.severity] - severityRank[b.severity] ||
      b.createdAt - a.createdAt,
  );

  const unreadCount = visible.filter((n) => !n.read).length;
  return { notifications: visible, unreadCount };
}

export function markNotificationRead(
  db: PosDb,
  auth: AuthContext,
  notificationId: string,
): { id: string; readAt: number } {
  return db.transaction((tx) => {
    const row = tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.id, notificationId), eq(notifications.branchId, auth.branchId)))
      .get();
    if (!row || !isVisibleToMember(row, auth)) {
      throw new ApiError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    }

    const now = Date.now();
    const existing = tx
      .select()
      .from(notificationReads)
      .where(
        and(
          eq(notificationReads.notificationId, notificationId),
          eq(notificationReads.memberId, auth.member.id),
        ),
      )
      .get();

    const readAt = existing?.readAt ?? now;
    if (existing) {
      if (existing.readAt === null) {
        tx.update(notificationReads)
          .set({ readAt })
          .where(
            and(
              eq(notificationReads.notificationId, notificationId),
              eq(notificationReads.memberId, auth.member.id),
            ),
          )
          .run();
      }
    } else {
      tx.insert(notificationReads)
        .values({
          notificationId,
          memberId: auth.member.id,
          readAt,
          dismissedAt: null,
        })
        .run();
    }

    return { id: notificationId, readAt };
  });
}

export function markAllNotificationsRead(
  db: PosDb,
  auth: AuthContext,
): { updatedCount: number } {
  return db.transaction((tx) => {
    const now = Date.now();
    const activeRows = tx
      .select()
      .from(notifications)
      .where(and(eq(notifications.branchId, auth.branchId), isNull(notifications.resolvedAt)))
      .all()
      .filter((r) => isVisibleToMember(r, auth));

    if (activeRows.length === 0) return { updatedCount: 0 };

    const readRows = tx
      .select()
      .from(notificationReads)
      .where(eq(notificationReads.memberId, auth.member.id))
      .all();
    const readByNotifId = new Map(readRows.map((r) => [r.notificationId, r]));

    let updatedCount = 0;
    for (const row of activeRows) {
      const existing = readByNotifId.get(row.id);
      if (existing?.dismissedAt != null || existing?.readAt != null) continue;
      if (existing) {
        tx.update(notificationReads)
          .set({ readAt: now })
          .where(
            and(
              eq(notificationReads.notificationId, row.id),
              eq(notificationReads.memberId, auth.member.id),
            ),
          )
          .run();
      } else {
        tx.insert(notificationReads)
          .values({
            notificationId: row.id,
            memberId: auth.member.id,
            readAt: now,
            dismissedAt: null,
          })
          .run();
      }
      updatedCount += 1;
    }

    return { updatedCount };
  });
}

export function clearReadNotifications(
  db: PosDb,
  auth: AuthContext,
): { clearedCount: number } {
  return db.transaction((tx) => {
    const now = Date.now();
    const activeRows = tx
      .select({
        id: notifications.id,
        targetRolesJson: notifications.targetRolesJson,
        targetMemberId: notifications.targetMemberId,
      })
      .from(notifications)
      .where(and(eq(notifications.branchId, auth.branchId), isNull(notifications.resolvedAt)))
      .all()
      .filter((r) => isVisibleToMember(r as NotificationRow, auth));

    const activeIds = new Set(activeRows.map((r) => r.id));
    if (activeIds.size === 0) return { clearedCount: 0 };

    const readRows = tx
      .select()
      .from(notificationReads)
      .where(
        and(
          eq(notificationReads.memberId, auth.member.id),
          isNotNull(notificationReads.readAt),
          isNull(notificationReads.dismissedAt),
        ),
      )
      .all();

    let clearedCount = 0;
    for (const r of readRows) {
      if (!activeIds.has(r.notificationId)) continue;
      tx.update(notificationReads)
        .set({ dismissedAt: now })
        .where(
          and(
            eq(notificationReads.notificationId, r.notificationId),
            eq(notificationReads.memberId, auth.member.id),
          ),
        )
        .run();
      clearedCount += 1;
    }

    return { clearedCount };
  });
}
