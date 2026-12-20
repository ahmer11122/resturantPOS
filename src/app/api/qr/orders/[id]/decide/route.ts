import type { NextRequest } from "next/server";
import { decideQrOrderSchema } from "@/lib/validators/qr";
import { requireAuth, requirePerm } from "@/server/auth/guard";
import { getDb } from "@/server/db";
import { publishPosEvent } from "@/server/events/bus";
import { ok, parseJson, withHandler } from "@/server/http";
import { printTicketsForBranch } from "@/server/print/escpos";
import { decideQrOrder } from "@/server/services/qr";

export const POST = withHandler(
  async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
    const db = getDb();
    const auth = requireAuth(req, db);
    requirePerm(auth, "orders");
    const { id } = await ctx.params;
    const input = await parseJson(req, decideQrOrderSchema);

    const result = decideQrOrder(db, {
      auth,
      qrOrderId: id,
      input,
    });

    let printWarnings = result.printWarnings;

    if (!result.already) {
      if (result.tickets.length > 0) {
        const printOut = await printTicketsForBranch(db, auth.branchId, result.tickets);
        if (printOut.warnings.length > 0) {
          printWarnings = [...printWarnings, ...printOut.warnings];
        }

        if (result.posOrder) {
          publishPosEvent(
            auth.branchId,
            result.createdNewPosOrder ? "order.created" : "order.updated",
            {
              orderId: result.posOrder.id,
              billNo: result.posOrder.billNo,
              tableId: result.tableId,
              tableNo: result.tableNo,
            },
          );
        }

        for (const ticket of result.tickets) {
          publishPosEvent(
            auth.branchId,
            "kitchen.ticket.created",
            {
              ticketId: ticket.id,
              orderId: ticket.orderId,
              ticketNo: ticket.ticketNo,
              kind: ticket.kind,
              station: ticket.station,
              status: ticket.status,
              tableNo: result.tableNo,
            },
            { station: ticket.station },
          );
        }

        if (result.tableId) {
          publishPosEvent(auth.branchId, "table.updated", {
            tableId: result.tableId,
            tableNo: result.tableNo,
          });
        }
      }

      publishPosEvent(auth.branchId, "qr.order.updated", {
        qrOrderId: result.order.id,
        tableNo: result.tableNo,
        status: result.order.status,
        linkedOrderId: result.order.linkedOrderId ?? null,
      });
    }

    return ok(
      {
        order: result.order,
        already: result.already,
        posOrder: result.posOrder,
        tickets: result.tickets,
        printWarnings,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
