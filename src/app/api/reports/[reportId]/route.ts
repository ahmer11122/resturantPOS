import type { NextRequest } from "next/server";
import type { ReportDaypart } from "@/lib/report-core";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import {
  parseChannelsParam,
  reportQuerySchema,
  runLiveReport,
} from "@/server/services/reports-sales";

const VALID_DAYPARTS = new Set<string>(["lunch", "afternoon", "dinner", "late"]);

function parseListParam(raw: string | null): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
}

function parseDaypartsParam(raw: string | null): ReportDaypart[] {
  return parseListParam(raw).filter((s): s is ReportDaypart => VALID_DAYPARTS.has(s));
}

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
      staffIds: parseListParam(sp.get("staffIds")),
      categories: parseListParam(sp.get("categories")),
      dayparts: parseDaypartsParam(sp.get("dayparts")),
    });

    const data = runLiveReport(db, { auth, reportId, query });
    return ok(data, { headers: { "Cache-Control": "no-store" } });
  },
);
