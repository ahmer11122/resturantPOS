import type { NextRequest } from "next/server";
import { punchStaffSchema } from "@/lib/validators/staff";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { punchStaff } from "@/server/services/staff";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, punchStaffSchema);

    const result = punchStaff(db, {
      auth,
      memberId: id,
      action: input.action,
    });

    publishPosEvent(auth.branchId, "staff.updated", {
      memberId: id,
      action: input.action,
      businessDate: result.businessDate,
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
