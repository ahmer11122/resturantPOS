import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { readSessionToken, resolveSession } from "@/server/auth/session";
import { getDb, getSqlite } from "@/server/db";
import { getBackupHealth, getDefaultBackupDir } from "@/server/db/backup";
import { readRetentionStatus } from "@/server/db/retention";
import { branches, staffMembers } from "@/server/db/schema";
import { ok, withHandler } from "@/server/http";
import { getLanBaseUrl } from "@/server/network/lan-ip";

function extractHostPort(hostHeader: string | null): string {
  if (!hostHeader) return "";
  try {
    return new URL(`http://${hostHeader.trim()}`).port;
  } catch {
    return "";
  }
}

function sanitizeHealthError(msg: string | undefined): string | null {
  if (!msg) return null;
  const cleaned = msg
    .replace(/[A-Za-z]:\\[^\s"']+/g, "<path>")
    .replace(/\/[^\s"']+/g, "<path>")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

export const GET = withHandler(async (req: NextRequest) => {
  const hostPort = req.nextUrl.port || extractHostPort(req.headers.get("host"));

  const db = getDb();
  const sqlite = getSqlite();

  const journalRow = (sqlite.pragma("journal_mode") as Array<{ journal_mode: string }>)[0];
  const syncRow = (sqlite.pragma("synchronous") as Array<{ synchronous: number }>)[0];
  const fkRow = (sqlite.pragma("foreign_keys") as Array<{ foreign_keys: number }>)[0];
  const [{ count: branchCount } = { count: 0 }] = db
    .select({ count: sql<number>`count(*)` })
    .from(branches)
    .all();

  const auth = resolveSession(db, readSessionToken(req));
  const isAuthed = Boolean(auth && !auth.locked);
  const lanUrl = isAuthed ? await getLanBaseUrl(hostPort) : undefined;
  const backup = getBackupHealth();
  const retentionLastRun = readRetentionStatus(getDefaultBackupDir());
  const sanitizedError = sanitizeHealthError(backup.lastRun?.error ?? backup.lastRun?.offsite?.error);

  const [{ weakManagerPinCount } = { weakManagerPinCount: 0 }] = isAuthed
    ? db
        .select({ weakManagerPinCount: sql<number>`count(*)` })
        .from(staffMembers)
        .where(
          and(
            eq(staffMembers.role, "manager"),
            eq(staffMembers.active, 1),
            isNull(staffMembers.deletedAt),
            lt(staffMembers.pinLength, 6),
          ),
        )
        .all()
    : [{ weakManagerPinCount: 0 }];

  let backupWarning: string | null = null;
  if (backup.lastRun && !backup.lastRun.ok) {
    backupWarning = sanitizedError ? `Last backup run failed: ${sanitizedError}` : "Last backup run failed";
  } else if (backup.lastRun?.offsite?.attempted && !backup.lastRun.offsite.ok) {
    backupWarning = "Local backup succeeded, but offsite sync failed";
  } else if (backup.stale) {
    backupWarning =
      backup.snapshotCount === 0
        ? "No verified database backup found yet"
        : "Latest database backup is older than 24 hours";
  }

  return ok(
    {
      status: "ok",
      db: {
        ok: true,
        journalMode: journalRow?.journal_mode ?? "unknown",
        synchronous: syncRow?.synchronous ?? null,
        foreignKeys: fkRow?.foreign_keys === 1,
        branchCount,
      },
      backup: {
        snapshotCount: backup.snapshotCount,
        ...(isAuthed ? { latestFile: backup.latestFile } : {}),
        latestAt: backup.latestAt,
        ageHours: backup.ageHours,
        stale: backup.stale,
        warning: backupWarning,
        lastRun: backup.lastRun
          ? {
              ok: backup.lastRun.ok,
              source: backup.lastRun.source,
              at: backup.lastRun.at,
              ...(isAuthed ? { filename: backup.lastRun.filename } : {}),
              sizeBytes: backup.lastRun.sizeBytes,
              integrity: backup.lastRun.integrity,
              durationMs: backup.lastRun.durationMs,
              offsiteOk: backup.lastRun.offsite?.attempted ? backup.lastRun.offsite.ok : null,
              error: sanitizedError,
            }
          : null,
      },
      retention: {
        lastRun: retentionLastRun
          ? {
              ok: retentionLastRun.ok,
              ranAt: retentionLastRun.ranAt,
              durationMs: retentionLastRun.durationMs,
              totalDeleted: retentionLastRun.totalDeleted,
              deleted: retentionLastRun.deleted,
              ...(retentionLastRun.error ? { error: sanitizeHealthError(retentionLastRun.error) } : {}),
            }
          : null,
      },
      ...(isAuthed ? { security: { weakManagerPinCount } } : {}),
      ...(isAuthed ? { lanUrl } : {}),
      timestamp: Date.now(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
