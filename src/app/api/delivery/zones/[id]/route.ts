import type { NextRequest } from "next/server";
import { updateDeliveryZoneSchema } from "@/lib/validators/delivery";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { deleteDeliveryZone, updateDeliveryZone } from "@/server/services/delivery";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");
    const { id } = await ctx.params;
    const input = await parseJson(req, updateDeliveryZoneSchema);
    const zone = updateDeliveryZone(db, { auth, zoneId: id, input });
    publishPosEvent(auth.branchId, "delivery.updated", {
      zoneId: zone.id,
      action: "zone.updated",
    });
    return ok({ zone }, { headers: { "Cache-Control": "no-store" } });
  },
);

export const DELETE = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "staff");
    const { id } = await ctx.params;
    const result = deleteDeliveryZone(db, { auth, zoneId: id });
    publishPosEvent(auth.branchId, "delivery.updated", {
      zoneId: id,
      action: "zone.deleted",
    });
    return ok(result, { headers: { "Cache-Control": "no-store" } });
  },
);
