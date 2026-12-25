import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { and, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import type { PosDb } from "./index";
import { approvalTokens, auditLogs, idempotencyKeys, notifications, sessions } from "./schema";

const DAY_MS = 86_400_000;
const STATUS_FILENAME = "retention-status.json";

/**
 * Only non-financial, noisy operational/auth audit log entries are eligible for pruning.
 * Financial, void, refund, discount, stock, payroll, and security approval logs are kept forever.
 */
export const ROUTINE_AUDIT_LOG_KINDS = [
  "auth_login",
  "auth_logout",
  "auth_lock",
  "auth_unlock",
  "floor_layout_saved",
  "printer_tested",
] as const;

export interface RetentionPolicy {
  expiredSessionGraceDays: number;
  approvalTokenDays: number;
  idempotencyKeyDays: number;
  resolvedNotificationDays: number;
  routineAuditLogDays: number;
}

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  expiredSessionGraceDays: 1,
  approvalTokenDays: 7,
  idempotencyKeyDays: 7,
  resolvedNotificationDays: 90,
  routineAuditLogDays: 180,
};

export interface RetentionRunResult {
  ok: boolean;
  ranAt: number;
  durationMs: number;
  deleted: {
    sessions: number;
    approvalTokens: number;
    idempotencyKeys: number;
    notifications: number;
    routineAuditLogs: number;
  };
  totalDeleted: number;
  error?: string;
}

function statusPathFor(backupDir: string): string {
  return path.join(backupDir, STATUS_FILENAME);
}

export function readRetentionStatus(backupDir: string): RetentionRunResult | null {
  try {
    const file = statusPathFor(backupDir);
    if (!fs.existsSync(/*turbopackIgnore: true*/ file)) return null;
    const raw = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ file, "utf8")) as RetentionRunResult;
    if (typeof raw?.ranAt !== "number" || typeof raw?.ok !== "boolean") return null;
    return raw;
  } catch {
    return null;
  }
}

export function writeRetentionStatus(backupDir: string, status: RetentionRunResult): void {
  fs.mkdirSync(/*turbopackIgnore: true*/ backupDir, { recursive: true });
  const file = statusPathFor(backupDir);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(/*turbopackIgnore: true*/ tmp, JSON.stringify(status, null, 2), "utf8");
  fs.renameSync(/*turbopackIgnore: true*/ tmp, file);
}

/**
 * Safely prunes expired ephemeral records and old routine audit logs inside a single transaction.
 * Never deletes orders, payments, refunds, shifts, stock movements, expenses, payroll, or financial audit trails.
 */
export function runRetentionCleanup(
  db: PosDb,
  sqlite: Database.Database,
  opts: { nowMs?: number; policy?: Partial<RetentionPolicy> } = {},
): RetentionRunResult {
  const startedAt = Date.now();
  const nowMs = opts.nowMs ?? startedAt;
  const p: RetentionPolicy = { ...DEFAULT_RETENTION_POLICY, ...opts.policy };

  const sessionCutoff = nowMs - p.expiredSessionGraceDays * DAY_MS;
  const tokenCutoff = nowMs - p.approvalTokenDays * DAY_MS;
  const idempotencyCutoff = nowMs - p.idempotencyKeyDays * DAY_MS;
  const notificationCutoff = nowMs - p.resolvedNotificationDays * DAY_MS;
  const auditCutoff = nowMs - p.routineAuditLogDays * DAY_MS;

  const deleted = db.transaction((tx) => {
    const sRes = tx.delete(sessions).where(lt(sessions.expiresAt, sessionCutoff)).run();

    const aRes = tx
      .delete(approvalTokens)
      .where(
        or(
          lt(approvalTokens.expiresAt, tokenCutoff),
          and(isNotNull(approvalTokens.usedAt), lt(approvalTokens.usedAt, tokenCutoff)),
        ),
      )
      .run();

    const iRes = tx
      .delete(idempotencyKeys)
      .where(lt(idempotencyKeys.createdAt, idempotencyCutoff))
      .run();

    // Delete old notifications that are resolved, or old notifications where every existing read row is read/dismissed
    const nRes = tx
      .delete(notifications)
      .where(
        and(
          lt(notifications.createdAt, notificationCutoff),
          or(
            isNotNull(notifications.resolvedAt),
            sql`EXISTS (
              SELECT 1 FROM notification_reads nr
              WHERE nr.notification_id = ${notifications.id}
            ) AND NOT EXISTS (
              SELECT 1 FROM notification_reads nr
              WHERE nr.notification_id = ${notifications.id}
                AND nr.read_at IS NULL
                AND nr.dismissed_at IS NULL
            )`,
          ),
        ),
      )
      .run();

    const logRes = tx
      .delete(auditLogs)
      .where(
        and(
          inArray(auditLogs.kind, [...ROUTINE_AUDIT_LOG_KINDS]),
          lt(auditLogs.createdAt, auditCutoff),
        ),
      )
      .run();

    return {
      sessions: Number(sRes.changes ?? 0),
      approvalTokens: Number(aRes.changes ?? 0),
      idempotencyKeys: Number(iRes.changes ?? 0),
      notifications: Number(nRes.changes ?? 0),
      routineAuditLogs: Number(logRes.changes ?? 0),
    };
  });

  const totalDeleted =
    deleted.sessions +
    deleted.approvalTokens +
    deleted.idempotencyKeys +
    deleted.notifications +
    deleted.routineAuditLogs;

  try {
    sqlite.pragma("optimize");
    if (totalDeleted > 0) {
      sqlite.pragma("wal_checkpoint(PASSIVE)");
    }
  } catch {
    // Non-fatal maintenance pragmas
  }

  return {
    ok: true,
    ranAt: nowMs,
    durationMs: Math.max(0, Date.now() - startedAt),
    deleted,
    totalDeleted,
  };
}
