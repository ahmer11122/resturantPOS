import type { NextRequest } from "next/server";
import { resetPinSchema } from "@/lib/validators/staff";
import { requireAuth } from "@/server/auth/guard";
import { getClientIp } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { resetStaffPin } from "@/server/services/staff";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, resetPinSchema);
    const clientIp = getClientIp(req);

    const result = await resetStaffPin(db, {
      auth,
      memberId: id,
      input,
      clientIp,
    });

    publishPosEvent(auth.branchId, "staff.updated", {
      memberId: id,
      action: result.selfChanged ? "pin_changed" : "pin_reset",
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
