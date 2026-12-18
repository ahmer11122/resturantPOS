import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { receivePurchaseOrder } from "@/server/services/stock";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");

    const { id } = await ctx.params;
    const result = receivePurchaseOrder(db, auth, id);

    publishPosEvent(auth.branchId, "stock.updated", {
      poId: result.purchaseOrder.id,
      poNo: result.purchaseOrder.poNo,
      action: "po_received",
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
