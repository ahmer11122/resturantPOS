import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb, getSqlite } from "@/server/db";
import { getDefaultBackupDir } from "@/server/db/backup";
import { runRetentionCleanup, writeRetentionStatus } from "@/server/db/retention";
import { ok, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

export const POST = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "reports");
  requirePerm(auth, "dayClose");

  const result = runRetentionCleanup(db, getSqlite());
  writeRetentionStatus(getDefaultBackupDir(), result);

  writeAuditLog(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    kind: "retention_cleanup",
    entityType: "system",
    entityId: auth.branchId,
    summary: `Ran data retention cleanup (${result.totalDeleted} expired rows pruned)`,
    meta: result.deleted,
  });

  return ok({ retention: result }, { headers: { "Cache-Control": "no-store" } });
});
