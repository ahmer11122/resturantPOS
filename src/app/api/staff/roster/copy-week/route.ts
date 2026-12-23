import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  copyPreviousWeekRoster,
  copyWeekRosterSchema,
} from "@/server/services/staff-ops";

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const input = await parseJson(req, copyWeekRosterSchema);
  const result = copyPreviousWeekRoster(db, auth, input.targetWeekStart);

  publishPosEvent(auth.branchId, "staff.updated", {
    action: "roster_copied",
    targetWeekStart: result.targetWeekStart,
    copied: result.copied,
  });

  return ok(result, { headers: { "Cache-Control": "no-store" } });
});
