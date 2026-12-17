import type { NextRequest } from "next/server";
import { createMenuItemSchema } from "@/lib/validators/menu";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, parseJson, withHandler } from "@/server/http";
import { createMenuItem } from "@/server/services/menu";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");
  const input = await parseJson(req, createMenuItemSchema);
  const created = createMenuItem(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    input,
  });
  return ok(created, { status: 201 });
});
