import type { NextRequest } from "next/server";
import { cashDrawerMoveSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { recordCashDrawerMove } from "@/server/services/shifts";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("drawer") && !auth.perms.has("dayClose")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"drawer\" is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, cashDrawerMoveSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const result = recordCashDrawerMove(db, { auth, shiftId: id, input, approvalToken });
    return ok(result, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
);
