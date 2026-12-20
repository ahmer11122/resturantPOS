import type { NextRequest } from "next/server";
import { z } from "zod";
import { reportById } from "@/lib/report-defs";
import { requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, withHandler } from "@/server/http";
import {
  parseChannelsParam,
  reportQuerySchema,
  reportResultToCsv,
  reportResultToXlsxBuffer,
  runLiveReport,
} from "@/server/services/reports-sales";

const formatSchema = z.enum(["csv", "xlsx"]).default("xlsx");

export const GET = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  const sp = req.nextUrl.searchParams;

  const reportId = sp.get("reportId")?.trim();
  if (!reportId) {
    throw new ApiError(400, "MISSING_REPORT_ID", "reportId query parameter is required");
  }
  const format = formatSchema.parse(sp.get("format") || undefined);
  const query = reportQuerySchema.parse({
    from: sp.get("from") || undefined,
    to: sp.get("to") || undefined,
    compare: sp.get("compare") || undefined,
    groupBy: sp.get("groupBy") || undefined,
    channels: parseChannelsParam(sp.get("channels")),
  });

  const data = runLiveReport(db, { auth, reportId, query });
  const compareOn = Boolean(data.prevRange);
  const def = reportById(reportId);
  const sub = `${auth.branchId} · ${data.range.from}${data.range.to !== data.range.from ? ` to ${data.range.to}` : ""}`;
  const baseName = `${reportId}-${data.range.from}${data.range.to !== data.range.from ? `-to-${data.range.to}` : ""}`;

  if (format === "csv") {
    const csv = `\ufeff${reportResultToCsv(data.result, compareOn)}`;
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${baseName}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const buf = await reportResultToXlsxBuffer(data.result, compareOn, def.title, sub);
  return new Response(buf, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${baseName}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});
