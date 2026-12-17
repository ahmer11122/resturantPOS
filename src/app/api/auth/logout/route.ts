import type { NextRequest } from "next/server";
import {
  clearSessionCookie,
  deleteSession,
  readSessionToken,
  resolveSession,
} from "@/server/auth/session";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { writeAuditLog } from "@/server/services/audit";

export const POST = withHandler((req: NextRequest) => {
  const db = getDb();
  const token = readSessionToken(req);
  const auth = resolveSession(db, token);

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
