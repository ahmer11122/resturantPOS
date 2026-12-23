import type { NextRequest } from "next/server";
import { createFoodTypeSchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { createFoodType, listFoodTypes } from "@/server/services/menu";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  requireAuth(req, db);
  return ok({ foodTypes: listFoodTypes(db) }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");
  const input = await parseJson(req, createFoodTypeSchema);
  const created = createFoodType(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    input,
  });
  publishPosEvent(auth.branchId, "menu.updated", {
    action: "food_type_created",
    foodTypeId: created.id,
  });
  return ok(created, { status: 201 });
});
