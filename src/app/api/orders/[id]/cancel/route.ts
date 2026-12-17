import type { NextRequest } from "next/server";
import { cancelOrderSchema } from "@/lib/validators/orders";
import { getApprovalTokenHeader, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { cancelWholeOrder } from "@/server/services/orders";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const input = await parseJson(req, cancelOrderSchema);
    const data = cancelWholeOrder(db, {
      auth,
      orderId: id,
      input,
      approvalToken: getApprovalTokenHeader(req),
    });
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);
