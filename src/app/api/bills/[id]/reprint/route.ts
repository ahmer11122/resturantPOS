import type { NextRequest } from "next/server";
import { reprintBillSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { reprintBill } from "@/server/services/bills";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"reports\" is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, reprintBillSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const result = reprintBill(db, { auth, billId: id, input, approvalToken });
    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
