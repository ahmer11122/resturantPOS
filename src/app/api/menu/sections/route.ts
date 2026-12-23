import type { NextRequest } from "next/server";
import { createSectionSchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { createMenuSection } from "@/server/services/menu";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");
  const input = await parseJson(req, createSectionSchema);
  const created = createMenuSection(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    input,
  });
  publishPosEvent(auth.branchId, "menu.updated", {
    action: "section_created",
    sectionId: created.id,
  });
  return ok(created, { status: 201 });
});
