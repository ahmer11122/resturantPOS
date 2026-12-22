import type { NextRequest } from "next/server";
import { patchSettingsSchema } from "@/lib/validators/settings";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { getBranchSettings, patchBranchSettings } from "@/server/services/settings";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const data = getBranchSettings(db, auth.branchId);
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});

export const PATCH = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");
  const patch = await parseJson(req, patchSettingsSchema);
  if (patch.securityConfig !== undefined && auth.member.role !== "manager") {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "Only managers can change security settings and role permissions",
    );
  }
  const data = patchBranchSettings(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    patch,
  });
  publishPosEvent(auth.branchId, "settings.updated", { branchId: auth.branchId });
  return ok(data, { headers: { "Cache-Control": "no-store" } });
});
