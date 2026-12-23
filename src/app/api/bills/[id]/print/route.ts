import type { NextRequest } from "next/server";
import { printBillSchema } from "@/lib/validators/kitchen";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { printBillReceiptForBranch } from "@/server/print/escpos";
import { getBillById, reprintBill } from "@/server/services/bills";
import { getBranchSecurityConfig } from "@/server/services/settings";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", 'Permission "orders" or "reports" is required');
    }

    const { id } = await ctx.params;
    const rawText = await req.text();
    let rawBody: unknown = {};
    if (rawText.trim()) {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
      }
    }
    const input = printBillSchema.parse(rawBody);
    const approvalToken = getApprovalTokenHeader(req);

    const security = getBranchSecurityConfig(db, auth.branchId);
    if (
      input.kickDrawer &&
      (!auth.perms.has("drawer") || (security.drawerNeedsPin && auth.member.role !== "manager"))
    ) {
      throw new ApiError(
        403,
        "FORBIDDEN",
        'Permission "drawer" and manager approval are required to open the cash drawer',
      );
    }

    const existing = getBillById(db, auth.branchId, id);
    const bill =
      existing.status === "closed"
        ? reprintBill(db, {
            auth,
            billId: id,
            input: { reason: input.reason ?? "" },
            approvalToken,
          }).bill
        : existing;

    const outcome = await printBillReceiptForBranch(db, auth.branchId, bill, {
      force: true,
      printerId: input.printerId,
      kickDrawer: Boolean(input.kickDrawer && bill.status === "closed"),
    });

    return ok(
      {
        ok: outcome.ok,
        error: outcome.error,
        billId: bill.id,
        results: outcome.results,
        warnings: outcome.warnings,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
