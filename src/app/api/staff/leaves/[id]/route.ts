import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { cancelLeave } from "@/server/services/staff-ops";

export const DELETE = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");

    const { id } = await ctx.params;
    const result = cancelLeave(db, auth, id);

    publishPosEvent(auth.branchId, "staff.updated", {
      memberId: result.leave.memberId,
      leaveId: id,
      action: "leave_cancelled",
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
