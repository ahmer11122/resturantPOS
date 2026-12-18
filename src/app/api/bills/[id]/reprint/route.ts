import type { NextRequest } from "next/server";
import { reprintBillSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { printBillReceiptForBranch } from "@/server/print/escpos";
import { reprintBill } from "@/server/services/bills";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("reports")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"reports\" is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, reprintBillSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const result = reprintBill(db, { auth, billId: id, input, approvalToken });

    // Non-blocking ESC/POS receipt reprint outside the audit-log transaction
    const printOut = await printBillReceiptForBranch(db, auth.branchId, result.bill, {
      force: true,
    });

    return ok(
      {
        bill: result.bill,
        printOk: printOut.ok,
        printError: printOut.error,
        printWarnings: [...result.printWarnings, ...printOut.warnings],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
