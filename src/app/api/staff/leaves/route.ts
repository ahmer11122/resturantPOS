import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  createLeave,
  createLeaveSchema,
  listLeaves,
  listLeavesQuerySchema,
} from "@/server/services/staff-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const sp = req.nextUrl.searchParams;
  const query = listLeavesQuerySchema.parse({
    memberId: sp.get("memberId") || undefined,
    from: sp.get("from") || undefined,
    to: sp.get("to") || undefined,
    status: sp.get("status") || undefined,
  });

  const leaves = listLeaves(db, auth, query);
  return ok({ leaves }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const input = await parseJson(req, createLeaveSchema);
  const result = createLeave(db, auth, input);

  publishPosEvent(auth.branchId, "staff.updated", {
    memberId: input.memberId,
    leaveId: result.leave.id,
    action: "leave_created",
  });

  return ok(result, { status: 201, headers: { "Cache-Control": "no-store" } });
});
