import type { NextRequest } from "next/server";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import {
  parseChannelsParam,
  reportQuerySchema,
  runLiveReport,
} from "@/server/services/reports-sales";

export const GET = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ reportId: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    const { reportId } = await ctx.params;
    const sp = req.nextUrl.searchParams;

    const query = reportQuerySchema.parse({
      from: sp.get("from") || undefined,
      to: sp.get("to") || undefined,
      compare: sp.get("compare") || undefined,
      groupBy: sp.get("groupBy") || undefined,
      channels: parseChannelsParam(sp.get("channels")),
    });

    const data = runLiveReport(db, { auth, reportId, query });
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);
