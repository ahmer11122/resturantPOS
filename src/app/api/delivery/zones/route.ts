import type { NextRequest } from "next/server";
import { createDeliveryZoneSchema } from "@/lib/validators/delivery";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { createDeliveryZone, listDeliveryZones } from "@/server/services/delivery";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const activeParam = req.nextUrl.searchParams.get("active");
  const activeOnly = activeParam === "true" || activeParam === "1";
  const zones = listDeliveryZones(db, auth.branchId, { activeOnly });
  return ok({ zones }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");
  const input = await parseJson(req, createDeliveryZoneSchema);
  const zone = createDeliveryZone(db, { auth, input });
  publishPosEvent(auth.branchId, "delivery.updated", {
    zoneId: zone.id,
    action: "zone.created",
  });
  return ok({ zone }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
