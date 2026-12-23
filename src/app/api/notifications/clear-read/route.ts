import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { clearReadNotifications } from "@/server/services/notifications";

export const POST = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const res = clearReadNotifications(db, auth);

  publishPosEvent(auth.branchId, "notification.updated", {
    memberId: auth.member.id,
    action: "clear_read",
  });

  return ok(res, { headers: { "Cache-Control": "no-store" } });
});
