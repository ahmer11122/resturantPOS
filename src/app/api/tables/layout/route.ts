import type { NextRequest } from "next/server";
import { saveFloorLayoutSchema } from "@/lib/validators/tables";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { saveFloorLayout } from "@/server/services/tables";

export const PUT = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (auth.member.role !== "manager" && !auth.perms.has("staff") && !auth.perms.has("menu")) {
    throw new ApiError(403, "FORBIDDEN", "Permission to edit floor layout is required");
  }
  const input = await parseJson(req, saveFloorLayoutSchema);
  const data = saveFloorLayout(db, {
    branchId: auth.branchId,
    actorId: auth.member.id,
    input,
  });
  return ok(data);
});
