import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { markRadarReviewed } from "@/server/services/smart-ops";

const reviewSchema = z.object({
  staffId: z.string().trim().min(1).max(64),
  note: z.string().trim().max(300).optional().default(""),
});

export const POST = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  if (!auth.perms.has("reports") && !auth.perms.has("staff") && !auth.perms.has("voids")) {
    throw new ApiError(403, "FORBIDDEN", 'Permission "reports", "staff", or "voids" is required');
  }

  const input = await parseJson(req, reviewSchema);
  const result = markRadarReviewed(db, auth, input.staffId, input.note);
  return ok(result, { headers: { "Cache-Control": "no-store" } });
});
