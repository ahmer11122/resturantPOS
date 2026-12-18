import type { NextRequest } from "next/server";
import { voidBillSchema } from "@/lib/validators/payments";
import { getApprovalTokenHeader, requireAuth } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ApiError, ok, parseJson, withHandler } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { voidBill } from "@/server/services/bills";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    if (!auth.perms.has("orders") && !auth.perms.has("voids")) {
      throw new ApiError(403, "FORBIDDEN", "Permission \"orders\" or \"voids\" is required");
    }

    const { id } = await ctx.params;
    const input = await parseJson(req, voidBillSchema);
    const approvalToken = getApprovalTokenHeader(req);
    const bill = voidBill(db, { auth, billId: id, input, approvalToken });

    const voidTickets = bill.tickets.filter((t) => t.kind === "void_kot" && t.status === "new");
    let printWarnings: string[] = [];
    if (voidTickets.length > 0) {
      const printOut = await printTicketsForBranch(db, auth.branchId, voidTickets);
      printWarnings = printOut.warnings;
      for (const ticket of voidTickets) {
        publishPosEvent(
          auth.branchId,
          "kitchen.ticket.created",
          {
            ticketId: ticket.id,
            orderId: ticket.orderId,
            ticketNo: ticket.ticketNo,
            kind: ticket.kind,
            station: ticket.station,
          },
          { station: ticket.station },
        );
      }
    }

    publishPosEvent(auth.branchId, "order.cancelled", {
      orderId: bill.id,
      billNo: bill.billNo,
    });
    if (bill.tableId) {
      publishPosEvent(auth.branchId, "table.updated", {
        tableId: bill.tableId,
        tableNo: bill.tableNo,
      });
    }

    return ok({ bill, printWarnings }, { headers: { "Cache-Control": "no-store" } });
  },
);
