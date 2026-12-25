import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { getMorningBriefing, getTheftRadar, getTomorrowForecast } from "@/server/services/smart-ops";

export const GET = withHandler((req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("reports") && !auth.perms.has("dayClose")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "reports" or "dayClose" is required');
  }

  const briefing = getMorningBriefing(db, auth.branchId);
  const radar = auth.perms.has("reports") ? getTheftRadar(db, auth.branchId, 7) : null;
  const forecast = getTomorrowForecast(db, auth.branchId);

  return ok({ briefing, radar, forecast }, { headers: { "Cache-Control": "no-store" } });
});
