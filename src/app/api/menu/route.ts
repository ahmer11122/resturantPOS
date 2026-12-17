import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { getFullMenu } from "@/server/services/menu";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  requireAuth(req, db);
  const data = getFullMenu(db);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
