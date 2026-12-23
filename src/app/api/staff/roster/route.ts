import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  getWeekRoster,
  rosterQuerySchema,
  upsertRosterShift,
  upsertRosterShiftSchema,
} from "@/server/services/staff-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const query = rosterQuerySchema.parse({
    weekStart: req.nextUrl.searchParams.get("weekStart") || undefined,
  });

  const data = getWeekRoster(db, auth, query.weekStart);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});

export const PUT = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const input = await parseJson(req, upsertRosterShiftSchema);
  const result = upsertRosterShift(db, auth, input);

  publishPosEvent(auth.branchId, "staff.updated", {
    memberId: result.memberId,
    businessDate: result.businessDate,
    action: "roster_updated",
  });

  return ok(result, { headers: { "Cache-Control": "no-store" } });
});
