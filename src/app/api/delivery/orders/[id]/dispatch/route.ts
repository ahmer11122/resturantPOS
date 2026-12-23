import type { NextRequest } from "next/server";
import { updateDispatchSchema } from "@/lib/validators/delivery";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { updateDeliveryDispatch } from "@/server/services/delivery";

const handleDispatch = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && auth.member.role !== "rider") {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or rider role is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, updateDispatchSchema);
    const result = updateDeliveryDispatch(db, { auth, orderId: id, input });

    publishPosEvent(auth.branchId, "delivery.updated", {
      orderId: result.order.id,
      dispatchStatus: result.order.dispatchStatus,
      riderId: result.order.riderId,
    });

    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);

export const POST = handleDispatch;
export const PATCH = handleDispatch;
