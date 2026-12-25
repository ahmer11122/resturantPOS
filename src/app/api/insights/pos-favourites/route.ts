import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { getPosFavourites } from "@/server/services/smart-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("orders") && !auth.perms.has("menu") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", "Access to menu favourites requires POS or menu permission");
  }

  const data = getPosFavourites(db, auth.branchId, 12);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
