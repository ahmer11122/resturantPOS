import type { NextRequest } from "next/server";
import { payrollQuerySchema } from "@/lib/validators/staff";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ok, withHandler } from "@/server/http";
import {
  buildPayrollCsv,
  buildPayrollXlsxBuffer,
  getPayrollReport,
} from "@/server/services/staff";

export const GET = withHandler(async (req: NextRequest) => {
  const db = getDb();
  const auth = requireAuth(req, db);
  requirePerm(auth, "staff");

  const sp = req.nextUrl.searchParams;
  const query = payrollQuerySchema.parse({
    from: sp.get("from") || undefined,
    to: sp.get("to") || undefined,
    format: sp.get("format") || undefined,
  });

  const report = getPayrollReport(db, {
    auth,
    from: query.from,
    to: query.to,
  });

  if (query.format === "xlsx") {
    const buf = await buildPayrollXlsxBuffer(report);
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="payroll-${report.from}-to-${report.to}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (query.format === "csv") {
    const csv = buildPayrollCsv(report);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="payroll-${report.from}-to-${report.to}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return ok(report, { headers: { "Cache-Control": "no-store" } });
});
