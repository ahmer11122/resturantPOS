import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { listOpenOrders } from "@/server/services/orders";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "orders");
  const orders = listOpenOrders(db, auth.branchId);
  return ok({ orders }, { headers: { "Cache-Control": "no-store" } });
});
