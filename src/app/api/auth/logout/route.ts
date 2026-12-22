import { and, eq, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import {
  clearSessionCookie,
  deleteSession,
  readSessionToken,
  resolveSession,
} from "@/server/auth/session";
import { getDb } from "@/server/db";
import { sessions } from "@/server/db/schema";
import { ApiError, ok, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const token = readSessionToken(req);
  const auth = resolveSession(db, token);

  let signOutAll = false;
  try {
    const raw = await req.text();
    if (raw.trim()) {
      const parsed = JSON.parse(raw) as { all?: unknown };
      signOutAll = parsed?.all === true;
    }
  } catch {
    // Empty or non-JSON body defaults to single-session logout
  }

  if (signOutAll) {
    if (!auth || auth.locked) {
      throw new ApiError(401, "UNAUTHORIZED", "Sign in to manage active till sessions");
    }
    if (auth.member.role !== "manager") {
      throw new ApiError(403, "FORBIDDEN", "Only managers can sign out all tills");
    }
    const revokedCount = db.transaction((tx) => {
      const removed = tx
        .delete(sessions)
        .where(and(eq(sessions.branchId, auth.branchId), ne(sessions.tokenHash, auth.tokenHash)))
        .run().changes;
      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        kind: "auth_logout_all",
        entityType: "session",
        entityId: auth.branchId,
        summary: `${auth.member.name} signed out ${removed} other session(s)`,
        meta: { revokedCount: removed },
      });
      return removed;
    });
    return ok({ loggedOut: false, revokedCount }, { headers: { "Cache-Control": "no-store" } });
  }

  if (auth) {
    db.transaction((tx) => {
      deleteSession(tx, auth.tokenHash);
      writeAuditLog(tx, {
        branchId: auth.branchId,
        actorId: auth.member.id,
        kind: "auth_logout",
        entityType: "session",
        entityId: auth.member.id,
        summary: `${auth.member.name} signed out`,
      });
    });
  }

  const res = ok({ loggedOut: true }, { headers: { "Cache-Control": "no-store" } });
  return clearSessionCookie(res);
});
