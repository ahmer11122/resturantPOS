import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { listDeliveryBoard } from "@/server/services/delivery";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("orders") && auth.member.role !== "rider") {
    throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or rider role is required");
  }
  const board = listDeliveryBoard(db, auth);
  return ok(board, { headers: { "Cache-Control": "no-store" } });
});
