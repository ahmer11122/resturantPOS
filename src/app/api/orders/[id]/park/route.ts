import type { NextRequest } from "next/server";
import { parkOrderSchema } from "@/lib/validators/orders";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { setOrderParked } from "@/server/services/orders";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const { parked } = await parseJson(req, parkOrderSchema);
    const order = setOrderParked(db, { auth, orderId: id, parked });
    publishPosEvent(auth.branchId, "order.updated", { orderId: order.id, billNo: order.billNo });
    return ok({ order }, { headers: { "Cache-Control": "no-store" } });
  },
);
