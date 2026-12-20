import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb, getSqlite } from "@/server/db";
import { createVerifiedBackup, getBackupHealth, getDefaultBackupDir, writeBackupStatus } from "@/server/db/backup";
import { ApiError, ok, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (auth.member.role !== "manager" && !auth.perms.has("dayClose") && !auth.perms.has("staff")) {
    throw new ApiError(403, "FORBIDDEN", "Permission to run database backups is required");
  }

  const startedAt = Date.now();
  const backup = await createVerifiedBackup(getSqlite(), { reason: "manual" });
  writeBackupStatus(getDefaultBackupDir(), {
    ok: true,
    source: "manual",
    at: backup.createdAt,
    filename: backup.filename,
    sizeBytes: backup.sizeBytes,
    integrity: backup.integrity,
    durationMs: Math.max(0, Date.now() - startedAt),
    prunedCount: backup.pruned.length,
  });
  writeAuditLog(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "system_backup",
    entityType: "database",
    entityId: backup.filename,
    summary: `Created verified backup ${backup.filename} (${backup.sizeBytes} bytes)`,
    meta: { filename: backup.filename, sizeBytes: backup.sizeBytes, pruned: backup.pruned },
  });

  const health = getBackupHealth();
  return ok(
    {
      filename: backup.filename,
      sizeBytes: backup.sizeBytes,
      integrity: backup.integrity,
      createdAt: backup.createdAt,
      pruned: backup.pruned,
      snapshotCount: health.snapshotCount,
      stale: health.stale,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
