import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import { listUserNotifications } from "@/server/services/notifications";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const result = listUserNotifications(db, auth);
  return ok(result, { headers: { "Cache-Control": "no-store" } });
});
