import type { NextRequest } from "next/server";
import { voidBillSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { voidBill } from "@/server/services/bills";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("voids")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"voids\" is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, voidBillSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const bill = voidBill(db, { auth, billId: id, input, approvalToken });
    return ok({ bill }, { headers: { "Cache-Control": "no-store" } });
  },
);
