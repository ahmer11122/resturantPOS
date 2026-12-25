import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, withHandler } from "@/server/http";
import { approvePurchaseOrder } from "@/server/services/stock";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "menu");

    const { id } = await ctx.params;
    const purchaseOrder = approvePurchaseOrder(db, auth, id);

    publishPosEvent(auth.branchId, "stock.updated", {
      poId: purchaseOrder.id,
      poNo: purchaseOrder.poNo,
      status: purchaseOrder.status,
      action: "po_approved",
    });

    return ok({ purchaseOrder }, { headers: { "Cache-Control": "no-store" } });
  },
);
