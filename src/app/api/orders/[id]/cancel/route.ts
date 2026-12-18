import type { NextRequest } from "next/server";
import { cancelOrderSchema } from "@/lib/validators/orders";
import { getApprovalTokenHeader, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { cancelWholeOrder } from "@/server/services/orders";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const input = await parseJson(req, cancelOrderSchema);
    const data = cancelWholeOrder(db, {
      auth,
      orderId: id,
      input,
      approvalToken: getApprovalTokenHeader(req),
    });

    let printWarnings: string[] = [];
    if (data.voidTickets.length > 0) {
      const printOut = await printTicketsForBranch(db, auth.branchId, data.voidTickets);
      printWarnings = printOut.warnings;

      for (const ticket of data.voidTickets) {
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
      orderId: data.order.id,
      billNo: data.order.billNo,
    });
    if (data.order.tableId) {
      publishPosEvent(auth.branchId, "table.updated", {
        tableId: data.order.tableId,
        tableNo: data.order.tableNo,
      });
    }

    return ok({ ...data, printWarnings }, { headers: { "Cache-Control": "no-store" } });
  },
);
