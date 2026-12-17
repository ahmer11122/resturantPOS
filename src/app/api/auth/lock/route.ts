import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { setSessionLocked } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

export const POST = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db, { allowLocked: true });

  if (!auth.locked) {
    db.transaction((tx) => {
      setSessionLocked(tx, auth.tokenHash, true);
      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        kind: "auth_lock",
        entityType: "session",
        entityId: auth.member.id,
        summary: `${auth.member.name} locked the till`,
      });
    });
  }

  return ok(
    { locked: true, memberId: auth.member.id },
    { headers: { "Cache-Control": "no-store" } },
  );
});
