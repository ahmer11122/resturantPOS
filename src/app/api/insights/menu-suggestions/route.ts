import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { getMenuSuggestions } from "@/server/services/smart-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
  }

  const data = getMenuSuggestions(db, auth.branchId, 30);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
