import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { markNotificationRead } from "@/server/services/notifications";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const res = markNotificationRead(db, auth, id);

    publishPosEvent(auth.branchId, "notification.updated", {
      notificationId: id,
      memberId: auth.member.id,
      action: "read",
    });

    return ok(res, { headers: { "Cache-Control": "no-store" } });
  },
);
