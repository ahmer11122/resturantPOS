import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  markPayRunPaid,
  markPayRunPaidSchema,
} from "@/server/services/staff-ops";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { id } = await ctx.params;
    const input = await parseJson(req, markPayRunPaidSchema);

    const result = markPayRunPaid(db, auth, {
      runId: id,
      payMethod: input.payMethod,
    });

    publishPosEvent(auth.branchId, "staff.updated", {
      runId: id,
      action: "pay_run_paid",
    });
    publishPosEvent(auth.branchId, "expense.updated", {
      expenseId: result.expenseId,
      action: "created",
    });
    if (result.cashDrawerMoveId) {
      publishPosEvent(auth.branchId, "shift.updated", {
        action: "cash_out",
        moveId: result.cashDrawerMoveId,
      });
    }

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
