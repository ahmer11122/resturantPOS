import type { NextRequest } from "next/server";
import { clearSessionCookie, readSessionToken, resolveSession } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { fail, ok, withHandler } from "@/server/http";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const token = readSessionToken(req);
  const auth = resolveSession(db, token);

  if (!auth) {
    const res = fail(401, "UNAUTHORIZED", "Not signed in", undefined, {
      "Cache-Control": "no-store",
    });
    return token ? clearSessionCookie(res) : res;
  }

  return ok(
    {
      session: {
        memberId: auth.member.id,
        branchId: auth.branchId,
        locked: auth.locked,
        expiresAt: auth.expiresAt,
      },
      member: auth.member,
      perms: [...auth.perms],
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
