import type { NextRequest } from "next/server";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import {
  createPayRun,
  createPayRunSchema,
  listPayRuns,
} from "@/server/services/staff-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const data = listPayRuns(db, auth);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const input = await parseJson(req, createPayRunSchema);

  const result = createPayRun(db, auth, input);

  publishPosEvent(auth.branchId, "staff.updated", {
    runId: result.run.id,
    action: "pay_run_created",
  });

  return ok(result, { status: 201, headers: { "Cache-Control": "no-store" } });
});
