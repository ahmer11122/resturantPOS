import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  issueAdvance,
  issueAdvanceSchema,
  listAdvances,
  listAdvancesQuerySchema,
} from "@/server/services/staff-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const sp = req.nextUrl.searchParams;
  const query = listAdvancesQuerySchema.parse({
    memberId: sp.get("memberId") || undefined,
    status: sp.get("status") || undefined,
  });

  const data = listAdvances(db, auth, query);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const input = await parseJson(req, issueAdvanceSchema);

  const result = issueAdvance(db, auth, input);

  publishPosEvent(auth.branchId, "staff.updated", {
    memberId: input.memberId,
    advanceId: result.advance.id,
    action: "advance_issued",
  });
  if (result.cashDrawerMoveId) {
    publishPosEvent(auth.branchId, "shift.updated", {
      action: "cash_out",
      moveId: result.cashDrawerMoveId,
    });
  }

  return ok(result, { status: 201, headers: { "Cache-Control": "no-store" } });
});
