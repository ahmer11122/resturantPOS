import type { NextRequest } from "next/server";
import { printBillSchema } from "@/lib/validators/kitchen";
import { consumeApprovalToken, getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { ApiError, ok, withHandler } from "@/server/http";
import { printBillReceiptForBranch } from "@/server/print/escpos";
import { writeAuditLog } from "@/server/services/audit";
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
    const existing = getBillById(db, auth.branchId, id);
    const isClosed = existing.status === "closed";
    const needsDrawerApproval = Boolean(
      input.kickDrawer &&
        (!auth.perms.has("drawer") || (security.drawerNeedsPin && auth.member.role !== "manager")),
    );
    const needsReprintApproval =
      isClosed && security.reprintNeedsPin && auth.member.role !== "manager";

    if (needsDrawerApproval && needsReprintApproval) {
      throw new ApiError(
        403,
        "FORBIDDEN",
        "Cannot approve reprint and cash drawer in one request; open the drawer separately via POST /api/shifts/current/no-sale",
      );
    }

    let bill = existing;
    if (needsDrawerApproval) {
      db.transaction((tx) => {
        const consumed = consumeApprovalToken(tx, {
          token: approvalToken,
          branchId: auth.branchId,
          requestedById: auth.member.id,
          action: "drawer",
          entityId: id,
          params: { kickDrawer: true },
        });
        writeAuditLog(tx, {
          branchId: auth.branchId,
          actorId: auth.member.id,
          approvedById: consumed.approvedById,
          kind: "bill_print_drawer_approved",
          entityType: "order",
          entityId: id,
          amount: existing.total,
          summary: `Approved cash drawer kick while printing bill #${existing.billNo}`,
          meta: { billNo: existing.billNo, isClosed },
        });
      });
      if (isClosed) {
        bill = reprintBill(db, {
          auth,
          billId: id,
          input: { reason: input.reason ?? "" },
          approvalToken: null,
        }).bill;
      }
    } else if (isClosed) {
      bill = reprintBill(db, {
        auth,
        billId: id,
        input: { reason: input.reason ?? "" },
        approvalToken,
      }).bill;
    }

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
