import type { NextRequest } from "next/server";
import { reorderSectionsSchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { reorderMenuSections } from "@/server/services/menu";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");
  const { orderedIds } = await parseJson(req, reorderSectionsSchema);
  const data = reorderMenuSections(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    orderedIds,
  });
  publishPosEvent(auth.branchId, "menu.updated", {
    action: "sections_reordered",
    orderedIds: data.orderedIds,
  });
  return ok(data);
});
