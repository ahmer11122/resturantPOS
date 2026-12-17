import type { NextRequest } from "next/server";
import { bulkPriceSchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { bulkAdjustMenuPrices } from "@/server/services/menu";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");
  const { sectionId, pct } = await parseJson(req, bulkPriceSchema);
  const data = bulkAdjustMenuPrices(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    sectionId,
    pct,
  });
  return ok(data);
});
