import type { NextRequest } from "next/server";
import { updateOrderLineSchema } from "@/lib/validators/orders";
import { getApprovalTokenHeader, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { updateOrderLineQty } from "@/server/services/orders";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string; lineId: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id, lineId } = await ctx.params;
    const input = await parseJson(req, updateOrderLineSchema);
    const data = updateOrderLineQty(db, {
      auth,
      orderId: id,
      lineId,
      input,
      approvalToken: getApprovalTokenHeader(req),
    });
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);
