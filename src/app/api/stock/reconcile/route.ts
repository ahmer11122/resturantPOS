import type { NextRequest } from "next/server";
import { reconcileStockSchema } from "@/lib/validators/stock";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, withHandler } from "@/server/http";
import { reconcileStock } from "@/server/services/stock";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("menu") && !auth.perms.has("reports")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "menu" or "reports" is required');
  }
  const report = reconcileStock(db, auth.branchId, { fix: false });
  return ok(report, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "menu");

  const rawText = await req.text();
  let rawBody: unknown = {};
  if (rawText.trim()) {
    try {
      rawBody = JSON.parse(rawText);
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
    }
  }
  const input = reconcileStockSchema.parse(rawBody);
  const report = reconcileStock(db, auth.branchId, {
    fix: input.fix,
    actorId: auth.member.id,
  });

  if (report.repairedCount > 0) {
    publishPosEvent(auth.branchId, "stock.updated", { action: "reconciled" });
  }

  return ok(report, { headers: { "Cache-Control": "no-store" } });
});
