import type { NextRequest } from "next/server";
import { updateOrderLineSchema } from "@/lib/validators/orders";
import { getApprovalTokenHeader, requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { updateOrderLineQty } from "@/server/services/orders";

export const PATCH = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string; lineId: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id, lineId } = await ctx.params;
    const input = await parseJson(req, updateOrderLineSchema);
    const data = updateOrderLineQty(db, {
      auth,
      orderId: id,
      lineId,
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

    publishPosEvent(auth.branchId, "order.updated", {
      orderId: data.order.id,
      billNo: data.order.billNo,
    });

    return ok({ ...data, printWarnings }, { headers: { "Cache-Control": "no-store" } });
  },
);
